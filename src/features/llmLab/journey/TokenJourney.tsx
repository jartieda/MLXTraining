import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/Button'
import { LAB_CARD, LAB_HEADING } from '@/features/lab/labStyles'
import { LlmAbortedError, type LlmEngine, type TokenPiece } from '../llmEngine'
import {
  applySampling,
  drawToken,
  toPrediction,
  visibleToken,
  type SamplingSettings,
  type ScoredToken,
  type TokenPrediction,
} from './journey'

/**
 * A guided walk through what a language model does with a text: it splits it into tokens,
 * scores every possible next token and draws one of them. Every number comes from the model loaded in the
 * lab; nothing here is scripted. Picking a token appends it and asks the model again, which
 * is the loop behind every answer.
 */

const STEPS = ['tokens', 'predict', 'sample'] as const
type Step = (typeof STEPS)[number]
const OPTIONS_SHOWN = 8

const SLIDERS = [
  { key: 'temperature', min: 0.1, max: 2, step: 0.1 },
  { key: 'topK', min: 1, max: OPTIONS_SHOWN, step: 1 },
  { key: 'topP', min: 0.05, max: 1, step: 0.05 },
] as const
const DEFAULT_SAMPLING: SamplingSettings = { temperature: 1, topK: OPTIONS_SHOWN, topP: 1 }

const percent = (value: number) => (value >= 0.1 ? `${Math.round(value * 100)} %` : `${(value * 100).toFixed(1)} %`)

export function TokenJourney({
  engine,
  loadingModel,
  modelName,
  onRunningChange,
  actionStatus,
}: {
  readonly engine: LlmEngine | null
  readonly loadingModel: boolean
  readonly modelName: string
  readonly onRunningChange?: (running: boolean) => void
  readonly actionStatus: ReactNode
}) {
  const { t } = useTranslation('llm')
  const headingId = useId()
  const [draft, setDraft] = useState<string | null>(null)
  const text = draft ?? t('journey.example')
  const [step, setStep] = useState<Step>('tokens')
  const [tokens, setTokens] = useState<{ pieces: readonly TokenPiece[]; text: string; modelName: string } | null>(null)
  const [chosen, setChosen] = useState<readonly ScoredToken[]>([])
  const [prediction, setPrediction] = useState<(TokenPrediction & { modelName: string }) | null>(null)
  const [running, setRunning] = useState(false)
  const [sampling, setSampling] = useState(DEFAULT_SAMPLING)
  const [status, setStatus] = useState<'stopped' | 'failed' | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const stale = (tokens !== null && tokens.text !== text) || (tokens !== null && tokens.modelName !== modelName)
  const continuation = chosen.map(piece => piece.token).join('')

  useEffect(() => {
    onRunningChange?.(running)
  }, [running, onRunningChange])

  useEffect(
    () => () => {
      abortRef.current?.abort()
    },
    [],
  )

  async function run(task: (signal: AbortSignal) => Promise<void>) {
    if (!engine || running) return
    const controller = new AbortController()
    abortRef.current = controller
    setStatus(null)
    setRunning(true)
    try {
      await task(controller.signal)
    } catch (error) {
      if (error instanceof LlmAbortedError || controller.signal.aborted) setStatus('stopped')
      else {
        console.warn('Token journey failed:', error)
        setStatus('failed')
      }
    } finally {
      abortRef.current = null
      setRunning(false)
    }
  }

  function handleTokenize() {
    void run(async signal => {
      const pieces = await engine!.tokenize(text, signal)
      setTokens({ pieces, text, modelName })
    })
  }

  function predictAfter(next: readonly ScoredToken[]) {
    void run(async signal => {
      const alternatives = await engine!.nextTokens(text, next.map(piece => piece.id), signal, OPTIONS_SHOWN)
      setPrediction({ ...toPrediction(alternatives), modelName })
      setChosen(next)
    })
  }

  function reset() {
    setChosen([])
    setPrediction(null)
    setStatus(null)
  }

  const disabled = running || loadingModel || !engine || text.trim().length === 0
  const index = STEPS.indexOf(step)
  const predictionStale = prediction !== null && prediction.modelName !== modelName
  const sampled = prediction && step === 'sample' ? applySampling(prediction.options, sampling) : []

  function handleDraw() {
    const drawn = drawToken(sampled, Math.random())
    if (drawn) predictAfter([...chosen, drawn])
  }

  return (
    <section aria-labelledby={headingId} data-testid="token-journey" className={`${LAB_CARD} flex flex-col gap-4`}>
      <header>
        <h2 id={headingId} className={LAB_HEADING}>{t('journey.title')}</h2>
        <p className="mt-1 text-sm text-ink-muted">{t('journey.intro')}</p>
      </header>

      <ol className="m-0 flex list-none flex-wrap gap-2 p-0" aria-label={t('journey.stepsLabel')}>
        {STEPS.map((id, position) => (
          <li key={id}>
            <Button
              variant={id === step ? 'primary' : 'secondary'}
              aria-current={id === step ? 'step' : undefined}
              onClick={() => { setStep(id) }}
            >
              {position + 1}. {t(`journey.steps.${id}.name`)}
            </Button>
          </li>
        ))}
      </ol>

      <label className="flex flex-col gap-1 text-sm font-medium">
        {t('journey.textLabel')}
        <textarea
          value={text}
          rows={2}
          onChange={event => { setDraft(event.target.value) }}
          className="rounded-lg border border-border-subtle bg-surface p-3 text-base font-normal"
        />
      </label>

      <p className="rounded-lg bg-sky-100 px-3 py-2 text-sm" data-testid="journey-real-badge">
        <strong>{t('journey.realBadge')}</strong> {t('journey.realNote', { model: modelName })}
      </p>

      <div aria-live="polite" className="flex flex-col gap-3">
        <p className="text-sm leading-6">{t(`journey.steps.${step}.what`)}</p>

        {step === 'tokens' ? (
          <>
            <div className="flex flex-wrap items-center gap-3">
              <Button disabled={disabled} onClick={handleTokenize}>{t('journey.tokenize')}</Button>
              {running ? <Button variant="secondary" onClick={() => abortRef.current?.abort()}>{t('chat.stop')}</Button> : null}
              {actionStatus}
            </div>
            {tokens ? (
              <div className="flex flex-col gap-2">
                {stale ? <p role="status" className="text-sm text-ink-muted">{t('journey.stale')}</p> : null}
                <ul
                  aria-label={t('journey.tokensLabel', { count: tokens.pieces.length })}
                  data-testid="journey-tokens"
                  className="m-0 flex list-none flex-wrap gap-2 p-0"
                >
                  {tokens.pieces.map((piece, position) => (
                    <li key={position} className="rounded-lg border border-border-subtle bg-surface-sunken px-2 py-1 text-center">
                      <span className="block whitespace-pre font-mono text-base">{visibleToken(piece.token)}</span>
                      <span className="block text-xs text-ink-muted">{piece.id}</span>
                    </li>
                  ))}
                </ul>
                <p className="text-sm text-ink-muted">{t('journey.tokenCount', { count: tokens.pieces.length, chars: tokens.text.length })}</p>
              </div>
            ) : null}
          </>
        ) : (
          <>
            <p className="text-base" data-testid="journey-context">
              <span>{text}</span>
              <mark className="whitespace-pre bg-magenta/15 text-ink">{continuation}</mark>
              <span aria-hidden="true" className="text-ink-muted">▁</span>
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <Button disabled={disabled} onClick={() => { predictAfter(chosen) }}>
                {prediction ? t('journey.predictAgain') : t('journey.predict')}
              </Button>
              {chosen.length > 0 ? <Button variant="secondary" disabled={running} onClick={reset}>{t('journey.reset')}</Button> : null}
              {running ? <Button variant="secondary" onClick={() => abortRef.current?.abort()}>{t('chat.stop')}</Button> : null}
              {actionStatus}
            </div>
            {prediction && step === 'sample' ? (
              <div className="flex flex-col gap-3">
                {predictionStale ? <p role="status" className="text-sm text-ink-muted">{t('journey.stale')}</p> : null}
                <div className="grid gap-3 sm:grid-cols-3">
                  {SLIDERS.map(({ key, min, max, step: increment }) => (
                    <label key={key} className="flex flex-col gap-1 text-sm">
                      <span className="flex justify-between font-medium">
                        {t(`journey.sliders.${key}.name`)}
                        <output className="tabular-nums">{sampling[key]}</output>
                      </span>
                      <input
                        type="range"
                        min={min}
                        max={max}
                        step={increment}
                        value={sampling[key]}
                        onChange={event => { setSampling({ ...sampling, [key]: Number(event.target.value) }) }}
                        className="min-h-touch w-full accent-blue"
                      />
                      <span className="text-xs text-ink-muted">{t(`journey.sliders.${key}.hint`)}</span>
                    </label>
                  ))}
                </div>
                <ul data-testid="journey-sampling" className="m-0 flex list-none flex-col gap-2 p-0">
                  {sampled.map(option => (
                    <li
                      key={option.id}
                      className={`relative flex items-center justify-between gap-3 overflow-hidden rounded-lg border border-border-subtle px-3 py-2 ${option.chance === 0 ? 'text-ink-muted' : 'bg-surface'}`}
                    >
                      <span aria-hidden="true" className="absolute inset-y-0 left-0 bg-blue/20" style={{ width: `${option.chance * 100}%` }} />
                      <span className="relative whitespace-pre font-mono">
                        {visibleToken(option.token)}
                      </span>
                      <span className="relative text-sm tabular-nums">
                        {option.chance === 0 ? t('journey.discarded') : percent(option.chance)}
                      </span>
                    </li>
                  ))}
                </ul>
                <Button disabled={running || predictionStale || sampled.length === 0} onClick={handleDraw}>
                  {t('journey.draw')}
                </Button>
                <p className="text-sm text-ink-muted">{t('journey.approximation', { count: prediction.options.length })}</p>
              </div>
            ) : prediction ? (
              <div className="flex flex-col gap-2">
                {predictionStale ? <p role="status" className="text-sm text-ink-muted">{t('journey.stale')}</p> : null}
                <p className="text-sm font-medium">{t('journey.pickHint')}</p>
                <ul data-testid="journey-options" className="m-0 flex list-none flex-col gap-2 p-0">
                  {prediction.options.map(option => (
                    <li key={option.id}>
                      <button
                        type="button"
                        disabled={running}
                        aria-label={t('journey.pick', { token: visibleToken(option.token), percent: percent(option.probability) })}
                        onClick={() => { predictAfter([...chosen, option]) }}
                        className="relative flex min-h-touch w-full items-center justify-between gap-3 overflow-hidden rounded-lg border border-border-subtle bg-surface px-3 py-2 text-left hover:bg-surface-sunken disabled:opacity-60"
                      >
                        <span
                          aria-hidden="true"
                          className="absolute inset-y-0 left-0 bg-blue/20"
                          style={{ width: `${Math.max(1, option.probability * 100)}%` }}
                        />
                        <span className="relative whitespace-pre font-mono">{visibleToken(option.token)}</span>
                        <span className="relative text-sm tabular-nums">{percent(option.probability)}</span>
                      </button>
                    </li>
                  ))}
                  <li className="flex items-center justify-between rounded-lg border border-dashed border-border-subtle px-3 py-2 text-sm text-ink-muted">
                    <span>{t('journey.rest')}</span>
                    <span className="tabular-nums">{percent(prediction.rest)}</span>
                  </li>
                </ul>
                <p className="text-sm text-ink-muted">{t('journey.truth')}</p>
              </div>
            ) : null}
          </>
        )}
      </div>

      {status === 'stopped' ? <p role="status" className="text-sm text-ink-muted">{t('journey.stopped')}</p> : null}
      {status === 'failed' ? <p role="alert" className="text-sm text-red-700">{t('journey.failed')}</p> : null}

      <div className="flex gap-2">
        <Button variant="ghost" disabled={index === 0} onClick={() => { setStep(STEPS[index - 1] ?? STEPS[0]) }}>
          {t('journey.back')}
        </Button>
        <Button variant="ghost" disabled={index === STEPS.length - 1} onClick={() => { setStep(STEPS[index + 1] ?? STEPS[index]!) }}>
          {t('journey.next')}
        </Button>
      </div>
    </section>
  )
}
