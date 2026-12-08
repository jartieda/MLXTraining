import { Link, useLocation, useNavigate } from 'react-router'
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/Button'
import {
  createLlmEngine,
  LlmAbortedError,
  type LlmEngine,
} from './llmEngine'
import { detectDeviceProfile, loadFirstAvailable, planAttempts, type LoadAttempt } from './loadPlan'
import { ReasoningChat } from './ReasoningChat'
import { ComparePanel } from './compare/ComparePanel'
import { WordLens } from './compare/WordLens'
import { RepeatPanel } from './compare/RepeatPanel'
import { LlmMissions } from './missions/LlmMissions'
import type { MissionTarget } from './missions/missions'
import { LAB_TABS, LLM_LAB_BASE, labTabPath, parseLabRoute, type LabTab } from '@/features/lab/labRoutes'
import { LAB_MODELS, type LabModelId } from './models'
import {
  buildWordCompletionPrompt,
  findWordCandidates,
  type WordCandidate,
  type WordPartialPath,
  type WordSearchProgress,
  type WordTokenScore,
} from './wordCompletion'

type ModelId = LabModelId
type ModelFallback = { readonly model: ModelId; readonly reason: 'gpuUnavailable' | 'loadFailed' }
type ModelRequest = { readonly model: ModelId; readonly nonce: number }

type ChatRole = 'user' | 'assistant'

interface ChatMessage {
  readonly id: string
  readonly role: ChatRole
  readonly prompt: string
  readonly reply: string
  readonly model: ModelId
  readonly candidates: readonly WordCandidate[]
  readonly partials: readonly WordPartialPath[]
  readonly open: boolean
}

const MODEL_ORDER: readonly ModelId[] = ['gemma', 'llama', 'qwen']
const LOADING_INSIGHT_ORDER = ['tokens', 'explanation', 'probability', 'prompt', 'bias'] as const
const INSIGHT_ROTATION_MS = 5_000
function openToolAnchor(anchor: MissionTarget['anchor']) {
  requestAnimationFrame(() => {
    const element = document.getElementById(anchor)
    element?.scrollIntoView({ block: 'start' })
    element?.focus({ preventScroll: true })
  })
}

function LoadingInsight() {
  const { t } = useTranslation('llm')
  const [insight, setInsight] = useState(() => {
    const index = Math.floor(Math.random() * LOADING_INSIGHT_ORDER.length)
    return LOADING_INSIGHT_ORDER[index] ?? LOADING_INSIGHT_ORDER[0]
  })

  useEffect(() => {
    const interval = window.setInterval(() => {
      setInsight((current) => {
        const index = LOADING_INSIGHT_ORDER.indexOf(current)
        return LOADING_INSIGHT_ORDER[(index + 1) % LOADING_INSIGHT_ORDER.length] ?? LOADING_INSIGHT_ORDER[0]
      })
    }, INSIGHT_ROTATION_MS)
    return () => window.clearInterval(interval)
  }, [])

  return (
    <aside data-testid="loading-insight" className="rounded-xl border border-blue/30 bg-sky-100 p-4">
      <div className="flex items-start gap-3">
        <span
          aria-hidden="true"
          className="flex size-9 shrink-0 items-center justify-center rounded-full bg-navy font-display text-lg font-bold text-ink-inverse"
        >
          ?
        </span>
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-wide text-blue-ink">
            {t('chat.loadingActivity.title')}
          </p>
          <h2 className="mt-1 font-display text-base">
            {t(`chat.loadingActivity.items.${insight}.title`)}
          </h2>
          <p className="mt-1 text-sm leading-6 text-ink">
            {t(`chat.loadingActivity.items.${insight}.text`)}
          </p>
        </div>
      </div>
    </aside>
  )
}

// Engine creation and unloading share one WebGPU device. Running them concurrently
// (StrictMode double effects, switching models quickly) makes requestAdapter fail with
// "Unable to find a compatible GPU", so every load/unload is chained on this queue.
let engineQueue: Promise<unknown> = Promise.resolve()
let retainedEngine: {
  readonly request: ModelRequest
  readonly attempt: LoadAttempt
  readonly engine: LlmEngine
  readonly fallback: ModelFallback | null
} | null = null

/**
 * End-to-end tests (and a reviewer without access to the model CDN) can provide a fake
 * engine through `window.__ML4G_FAKE_LLM_ENGINE__`, set by Playwright's `addInitScript`
 * before the page loads. It only replaces which engine the page uses; the real engine
 * module is untouched. A page that does not set it behaves exactly as before.
 */
function injectedTestEngine(): LlmEngine | null {
  const candidate = (window as unknown as { __ML4G_FAKE_LLM_ENGINE__?: LlmEngine }).__ML4G_FAKE_LLM_ENGINE__
  return candidate ?? null
}

export function LlmLabPage() {
  const { t } = useTranslation(['llm', 'common', 'home'])
  const abortRef = useRef<AbortController | null>(null)
  const [stopped, setStopped] = useState(false)
  const navigate = useNavigate()
  const { pathname, hash } = useLocation()
  // The tab is the URL (/lab-llm/tools, /challenges, /missions), so «atrás» and reloads work.
  const tab = parseLabRoute(pathname, LLM_LAB_BASE).tab
  const pendingAnchor = useRef<MissionTarget['anchor'] | null>(null)
  const [compareRunning, setCompareRunning] = useState(false)
  const [lensRunning, setLensRunning] = useState(false)
  const [repeatRunning, setRepeatRunning] = useState(false)
  const [presetRequest, setPresetRequest] = useState<{ id: string } | null>(null)

  useEffect(() => {
    if (hash === '#llm-compare' || hash === '#llm-prompts' || hash === '#llm-next-word') {
      if (tab === 'tools') openToolAnchor(hash === '#llm-next-word' ? 'llm-next-word' : 'llm-prompts')
      else void navigate(`${labTabPath(LLM_LAB_BASE, 'tools')}${hash}`, { replace: true })
    }
  }, [hash, tab, navigate])

  // A mission opened another tab: scroll to its tool once the tools panel is showing.
  useEffect(() => {
    if (tab !== 'tools' || !pendingAnchor.current) return
    openToolAnchor(pendingAnchor.current)
    pendingAnchor.current = null
  }, [tab])

  function handleTabKey(event: KeyboardEvent<HTMLButtonElement>, current: LabTab) {
    const index = LAB_TABS.indexOf(current)
    const length = LAB_TABS.length
    const next = {
      ArrowRight: LAB_TABS[(index + 1) % length],
      ArrowLeft: LAB_TABS[(index + length - 1) % length],
      Home: LAB_TABS[0],
      End: LAB_TABS[length - 1],
    }[event.key]
    if (!next) return
    event.preventDefault()
    void navigate(labTabPath(LLM_LAB_BASE, next))
    document.getElementById(`llm-tab-${next}`)?.focus()
  }

  function goToMissionTarget(target: MissionTarget) {
    if (target.anchor === 'llm-prompts') setPresetRequest({ id: target.presetId })
    if (tab === 'tools') {
      openToolAnchor(target.anchor)
      return
    }
    pendingAnchor.current = target.anchor
    void navigate(labTabPath(LLM_LAB_BASE, 'tools'))
  }

  const [request, setRequest] = useState<ModelRequest>(
    () => retainedEngine?.request ?? { model: 'qwen', nonce: 0 },
  )
  /** What is being loaded, or is loaded: it differs from the request after a fallback. */
  const [attempt, setAttempt] = useState<LoadAttempt | null>(null)
  const [fallback, setFallback] = useState<ModelFallback | null>(null)
  const [pendingDownload, setPendingDownload] = useState<LoadAttempt | null>(null)
  const answerDownloadRef = useRef<((accepted: boolean) => void) | null>(null)
  const [loadingModel, setLoadingModel] = useState(false)
  const [engine, setEngine] = useState<LlmEngine | null>(null)
  const [engineError, setEngineError] = useState<string | null>(null)
  const [generationError, setGenerationError] = useState<string | null>(null)
  const [prompt, setPrompt] = useState('')
  const [messages, setMessages] = useState<readonly ChatMessage[]>([])
  const [isProcessingPrompt, setIsProcessingPrompt] = useState(false)
  const [generationProgress, setGenerationProgress] = useState<WordSearchProgress | null>(null)
  const [loadProgress, setLoadProgress] = useState<number | null>(null)

  useEffect(() => {
    let active = true

    setEngine(null)
    setAttempt(null)
    setFallback(null)
    setPendingDownload(null)
    setLoadingModel(true)
    setLoadProgress(0)
    setEngineError(null)
    setGenerationError(null)

    function confirmDownload(next: LoadAttempt): Promise<boolean> {
      setPendingDownload(next)
      setLoadingModel(false)
      return new Promise((resolve) => {
        answerDownloadRef.current = (accepted) => {
          answerDownloadRef.current = null
          if (accepted) {
            setPendingDownload(null)
            setLoadingModel(true)
          }
          resolve(accepted)
        }
      })
    }

    async function initializeEngine() {
      if (!active) return
      try {
        if (
          retainedEngine &&
          (retainedEngine.request.model !== request.model || retainedEngine.request.nonce !== request.nonce)
        ) {
          const previousEngine = retainedEngine.engine
          retainedEngine = null
          await previousEngine.unload().catch(() => undefined)
        }

        if (!active) return

        const injected = injectedTestEngine()
        if (!retainedEngine && injected) {
          retainedEngine = { request, attempt: { model: request.model, backend: injected.backend }, engine: injected, fallback: null }
        }

        if (!retainedEngine) {
          const profile = await detectDeviceProfile()
          const loaded = await loadFirstAvailable(planAttempts(request.model, profile), {
            isActive: () => active,
            confirm: (next) => (profile.constrained ? confirmDownload(next) : Promise.resolve(true)),
            create: (next) => {
              setAttempt(next)
              setLoadProgress(0)
              return createLlmEngine(next.model, next.backend, (progress) => {
                if (active) setLoadProgress(progress)
              })
            },
            onFailure: (failed, error) => {
              console.warn(`Could not load ${failed.model} on ${failed.backend.toUpperCase()}:`, error)
            },
          })
          if (!loaded) return
          const asRequested = loaded.attempt.model === request.model && loaded.attempt.backend === 'gpu'
          retainedEngine = {
            request,
            ...loaded,
            fallback: asRequested
              ? null
              : { model: request.model, reason: profile.webGpuProblem ? 'gpuUnavailable' : 'loadFailed' },
          }
        }

        if (active) {
          setAttempt(retainedEngine.attempt)
          setFallback(retainedEngine.fallback)
          setEngine(retainedEngine.engine)
        }
      } catch (error) {
        if (active) setEngineError(error instanceof Error ? error.message : String(error))
      } finally {
        if (active) setLoadingModel(false)
      }
    }

    const loadTask = engineQueue.then(initializeEngine)
    engineQueue = loadTask

    return () => {
      active = false
      // Release the queue if it is waiting for an answer that can no longer come.
      answerDownloadRef.current?.(false)
    }
  }, [request])

  async function handleSubmitPrompt() {
    const trimmed = prompt.trim()
    if (trimmed.length === 0 || isProcessingPrompt) return
    if (!engine) {
      setGenerationError(t('chat.modelUnavailable'))
      return
    }

    const submittedModel = shownModel
    const controller = new AbortController()
    abortRef.current = controller
    setStopped(false)
    setGenerationError(null)
    setGenerationProgress({ modelCalls: 0, candidates: [], partials: [] })
    setIsProcessingPrompt(true)

    try {
      const generated = await buildChatTurn(trimmed, engine, t, controller.signal, setGenerationProgress)
      if (controller.signal.aborted) setStopped(true)
      const userMessage: ChatMessage = {
        id: crypto.randomUUID(),
        role: 'user',
        prompt: trimmed,
        reply: '',
        model: submittedModel,
        candidates: [],
        partials: [],
        open: false,
      }
      const assistantMessage: ChatMessage = {
        id: crypto.randomUUID(),
        role: 'assistant',
        prompt: trimmed,
        reply: generated.reply,
        model: submittedModel,
        candidates: generated.candidates,
        partials: generated.partials,
        open: true,
      }

      setMessages((current) => [userMessage, assistantMessage, ...current].slice(0, 4))
    } catch (error) {
      if (error instanceof LlmAbortedError) {
        setStopped(true)
      } else {
        console.warn('Generation failed:', error)
        setGenerationError(t('chat.generationFailed'))
      }
    } finally {
      abortRef.current = null
      setIsProcessingPrompt(false)
      setGenerationProgress(null)
    }
  }

  function toggleExplanation(id: string) {
    setMessages((current) =>
      current.map((message) =>
        message.id === id && message.role === 'assistant'
          ? { ...message, open: !message.open }
          : message,
      ),
    )
  }

  const shownModel = (pendingDownload ?? attempt)?.model ?? request.model
  const modelName = LAB_MODELS[shownModel].displayName
  const modelControlsLocked = isProcessingPrompt || compareRunning || lensRunning || repeatRunning
  function reload(model: ModelId) {
    setRequest((current) => ({ model, nonce: current.nonce + 1 }))
  }
  function selectModel(model: ModelId) {
    // After a fallback, pressing the loaded model again asks for it from the GPU.
    if (model === shownModel && model === request.model && !fallback) return
    reload(model)
  }

  const fallbackMessage = fallback && attempt ? t(`chat.fallback.${fallback.reason}`, {
    model: t(`chat.models.${fallback.model}`),
    target: t(`chat.models.${attempt.model}`),
    device: attempt.backend.toUpperCase(),
  }) : null

  const downloadPrompt = pendingDownload ? (
    <div className="flex flex-wrap items-center gap-2">
      <p>
        {t('chat.download.notice', {
          model: LAB_MODELS[pendingDownload.model].displayName,
          device: pendingDownload.backend.toUpperCase(),
          size: LAB_MODELS[pendingDownload.model].downloadMb,
        })}
      </p>
      <Button variant="secondary" onClick={() => answerDownloadRef.current?.(true)}>
        {t('chat.download.accept', { size: LAB_MODELS[pendingDownload.model].downloadMb })}
      </Button>
    </div>
  ) : null

  const actionStatus = (
    <div className="flex flex-wrap items-center gap-x-2 text-sm text-ink-muted">
      <p role="status">
        {loadingModel
          ? t('chat.loadingModel', { model: modelName })
          : engine
            ? t('chat.actionReady', { model: modelName, device: engine.backend === 'gpu' ? 'GPU' : 'CPU' })
            : t(engineError ? 'chat.actionFailed' : 'chat.status.waiting')}
        {fallbackMessage ? <span className="block text-xs">{fallbackMessage}</span> : null}
      </p>
      {downloadPrompt}
      {engineError && !loadingModel ? (
        <Button variant="ghost" onClick={() => reload(request.model)}>{t('chat.retry')}</Button>
      ) : null}
    </div>
  )

  const modelStatus = loadingModel
    ? { label: t('chat.status.loading'), tone: 'bg-amber-500' }
    : engineError
      ? { label: t('chat.status.error'), tone: 'bg-red-500' }
      : engine
        ? { label: t('chat.status.ready'), tone: 'bg-emerald-500' }
        : { label: t('chat.status.waiting'), tone: 'bg-slate-400' }

  const modelPanel = (
      <section aria-label={t('chat.modelLabel')} className="rounded-2xl border border-border-subtle bg-surface p-4 sm:p-5">
        <div className="flex flex-col gap-4">
          <fieldset className="@container min-w-0">
            <legend className="text-sm font-semibold text-ink">{t('chat.modelLabel')}</legend>
            <p className="mt-1 max-w-prose text-sm text-ink-muted">{t('chat.modelHint')}</p>
            <div role="group" aria-label={t('chat.modelLabel')} className="mt-2 grid grid-cols-1 gap-2 @min-[18rem]:grid-cols-2 @min-[37.5rem]:grid-cols-3">
              {MODEL_ORDER.map((modelId) => {
                const selected = shownModel === modelId
                const descriptionId = `llm-model-description-${modelId}`
                return (
                  <button
                    key={modelId}
                    type="button"
                    aria-label={t(`chat.models.${modelId}`)}
                    aria-describedby={descriptionId}
                    aria-pressed={selected}
                    disabled={modelControlsLocked}
                    onClick={() => selectModel(modelId)}
                    className={[
                      'flex min-h-touch min-w-0 items-start rounded-lg border px-2.5 py-2 text-left transition-colors',
                      'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue',
                      'disabled:cursor-not-allowed disabled:opacity-50',
                      selected
                        ? 'border-blue bg-sky-100 shadow-sm'
                        : 'border-border-subtle bg-surface hover:border-blue hover:bg-surface-sunken',
                    ].join(' ')}
                  >
                    <span id={descriptionId} className="flex flex-col items-start gap-0.5 leading-tight">
                      <span className="text-sm font-semibold text-ink">{t(`chat.models.${modelId}`)}</span>
                      <span className="text-xs text-ink-muted">
                        {t(`chat.modelDetails.${modelId}`)}
                      </span>
                      <span className="text-xs font-medium text-blue-ink">{LAB_MODELS[modelId].displayName}</span>
                      <span className="text-xs text-ink-muted">
                        {t('chat.download.size', { size: LAB_MODELS[modelId].downloadMb })}
                      </span>
                    </span>
                  </button>
                )
              })}
            </div>
          </fieldset>

          <aside className="flex min-w-0 flex-col gap-3 rounded-xl bg-surface-sunken p-4" aria-label={t('chat.status.label')}>
            <div role="status" aria-live="polite" className="flex flex-wrap items-center gap-x-2 gap-y-1">
              {loadingModel ? (
                <span
                  aria-hidden="true"
                  className="size-4 motion-safe:animate-spin rounded-full border-2 border-amber-600 border-t-transparent"
                />
              ) : (
                <span className={`size-2.5 rounded-full ${modelStatus.tone}`} aria-hidden="true" />
              )}
              <span className="text-[11px] font-semibold uppercase tracking-wide text-ink-muted">
                {t('chat.status.label')}
              </span>
              <span className="text-sm font-medium text-ink">{modelStatus.label}</span>
            </div>
            <div className="text-sm leading-6 text-ink-muted" aria-live="polite">
              {loadingModel ? (
                <p>
                  {t('chat.loadingModel', { model: modelName })}
                  <span className="ml-2 tabular-nums" aria-hidden="true">
                    {t('chat.loadingProgressPercent', { percent: Math.round((loadProgress ?? 0) * 100) })}
                  </span>
                </p>
              ) : engineError ? (
                <p>{t('chat.modelError', { error: engineError })}</p>
              ) : engine ? (
                <p>{t(engine.backend === 'cpu' ? 'chat.modelReadyCpu' : 'chat.modelReady', {
                  model: modelName,
                })}</p>
              ) : null}
              {downloadPrompt}
            </div>
            {engineError && !loadingModel ? (
              <Button
                type="button"
                variant="secondary"
                className="self-start"
                onClick={() => reload(request.model)}
              >
                {t('chat.retry')}
              </Button>
            ) : null}
            {loadingModel ? <LoadingInsight /> : null}
          </aside>
        </div>
      </section>
  )

  return (
    <div className="flex flex-col gap-5 wrap-anywhere sm:gap-8">
      <header className="flex items-start gap-3 sm:items-center">
        <img
          src="/icons/lab-llm-chat.png"
          alt=""
          aria-hidden="true"
          className="size-10 shrink-0 object-contain sm:size-16"
        />
        <div className="flex flex-col gap-1">
          <h1 className="font-display text-2xl sm:text-3xl">{t('common:labNames.text')}</h1>
          <p className="max-w-prose text-ink-muted">{t('intro')}</p>
          <details className="max-w-prose rounded border border-border-subtle px-3 text-sm">
            <summary className="min-h-touch cursor-pointer py-2 font-medium">{t('orientationTitle')}</summary>
            <p className="pb-3 text-ink-muted">{t('orientation')}</p>
          </details>
        </div>
      </header>

      {/* Tabs rather than one long page. Every panel stays mounted (hidden, not
          unmounted) so switching tab never throws away an answer or a comparison. */}
      <div role="tablist" aria-label={t('compare.tab.label')} className="flex flex-wrap gap-2">
        {LAB_TABS.map((id) => (
          <Button
            key={id}
            role="tab"
            id={`llm-tab-${id}`}
            aria-selected={tab === id}
            aria-controls={`llm-panel-${id}`}
            variant={tab === id ? 'primary' : 'secondary'}
            className="max-sm:px-2 max-sm:text-sm"
            tabIndex={tab === id ? 0 : -1}
            onKeyDown={(event) => handleTabKey(event, id)}
            onClick={() => void navigate(labTabPath(LLM_LAB_BASE, id))}
          >
            {t(`compare.tab.${id}`)}
          </Button>
        ))}
      </div>

      <div role="tabpanel" id="llm-panel-tools" aria-labelledby="llm-tab-tools" hidden={tab !== 'tools'}>
        <div className="flex flex-col gap-8">
          {tab === 'tools' ? modelPanel : null}
          <section id="llm-next-word" tabIndex={-1} className="rounded-lg border border-border-subtle bg-surface p-4">
            <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
              <div className="flex flex-col gap-1">
                <h2 className="font-display text-xl">{t('chat.title')}</h2>
                <p className="max-w-prose text-sm text-ink-muted">{t('chat.intro')}</p>
              </div>

            </div>

            <div className="mt-4 flex flex-col gap-4 rounded-lg border border-border-subtle bg-surface-sunken p-4">
              <label className="flex flex-col gap-1">
                <span className="text-sm font-medium">{t('chat.promptLabel')}</span>
                <textarea
                  value={prompt}
                  onChange={(event) => {
                    setPrompt(event.target.value)
                  }}
                  rows={3}
                  placeholder={t('chat.promptPlaceholder')}
                  className="rounded border border-border-subtle bg-surface px-3 py-2"
                />
              </label>

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  busy={isProcessingPrompt}
                  onClick={() => {
                    void handleSubmitPrompt()
                  }}
                  disabled={isProcessingPrompt || loadingModel || !engine || prompt.trim().length === 0}
                >
                  {isProcessingPrompt ? t('chat.processing') : t('chat.send')}
                </Button>
                {actionStatus}
                {isProcessingPrompt ? (
                  <Button
                    variant="secondary"
                    onClick={() => {
                      abortRef.current?.abort()
                    }}
                  >
                    {t('chat.stop')}
                  </Button>
                ) : null}
                {stopped && !isProcessingPrompt ? (
                  <p role="status" className="w-full text-sm text-ink-muted">{t('chat.stopped')}</p>
                ) : null}
                {generationError ? (
                  <p role="alert" className="w-full text-sm text-red-700">{generationError}</p>
                ) : null}
                {isProcessingPrompt ? (
                  <span className="inline-flex items-center gap-2 rounded-full border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-800">
                    <span
                      className="size-3 motion-safe:animate-spin rounded-full border-2 border-amber-600 border-t-transparent"
                      aria-hidden="true"
                    />
                    {t('chat.processing')}
                  </span>
                ) : null}
                {isProcessingPrompt && generationProgress ? (
                  <SearchTrace progress={generationProgress} t={t} />
                ) : null}
              </div>
            </div>

            <div className="mt-4 flex flex-col gap-4">
              {messages.length === 0 ? (
                <p className="rounded-lg border border-dashed border-border-subtle bg-surface px-4 py-3 text-sm text-ink-muted">
                  {t('chat.empty')}
                </p>
              ) : null}

              {messages.map((message) =>
                message.role === 'user' ? (
                  <article
                    key={message.id}
                    className="ml-auto max-w-[min(100%,48rem)] rounded-2xl bg-blue px-4 py-3 text-ink-inverse shadow-sm"
                  >
                    <p className="text-xs uppercase tracking-wide opacity-80">{t('chat.userLabel')}</p>
                    <p className="mt-1 text-sm leading-6">{message.prompt}</p>
                  </article>
                ) : (
                  <AssistantCard
                    key={message.id}
                    message={message}
                    t={t}
                    onToggle={() => {
                      toggleExplanation(message.id)
                    }}
                  />
                ),
              )}
            </div>
          </section>

          <div className="flex flex-col gap-4">
            <WordLens
              engine={engine}
              loadingModel={loadingModel}
              modelName={modelName}
              onRunningChange={setLensRunning}
              actionStatus={actionStatus}
            />
            <ComparePanel
              engine={engine}
              loadingModel={loadingModel}
              modelName={modelName}
              onRunningChange={setCompareRunning}
              presetRequest={presetRequest}
              actionStatus={actionStatus}
            />
            <RepeatPanel
              engine={engine}
              loadingModel={loadingModel}
              onRunningChange={setRepeatRunning}
              actionStatus={actionStatus}
            />
          </div>
        </div>
      </div>

      <div role="tabpanel" id="llm-panel-challenges" aria-labelledby="llm-tab-challenges" hidden={tab !== 'challenges'}>
        <div className="flex flex-col gap-8">
          {tab === 'challenges' ? (
            <details className="rounded-lg border border-border-subtle p-3">
              <summary className="cursor-pointer font-medium">{t('home:flow.modelSettings')}</summary>
              <div className="mt-2">{modelPanel}</div>
            </details>
          ) : null}
          <ReasoningChat key={`${shownModel}-${attempt?.backend}-${request.nonce}`} engine={engine} loadingModel={loadingModel} actionStatus={actionStatus} />
          <ReasoningChat
            key={`sentiment-${shownModel}-${attempt?.backend}-${request.nonce}`}
            variant="sentiment"
            engine={engine}
            loadingModel={loadingModel}
            actionStatus={actionStatus}
          />
          <ReasoningChat
            key={`bias-${shownModel}-${attempt?.backend}-${request.nonce}`}
            variant="bias"
            engine={engine}
            loadingModel={loadingModel}
            actionStatus={actionStatus}
          />
          <ReasoningChat
            key={`deception-${shownModel}-${attempt?.backend}-${request.nonce}`}
            variant="deception"
            engine={engine}
            loadingModel={loadingModel}
            actionStatus={actionStatus}
          />
        </div>
      </div>

      <div role="tabpanel" id="llm-panel-missions" aria-labelledby="llm-tab-missions" hidden={tab !== 'missions'}>
        <LlmMissions onGoTo={goToMissionTarget} />
      </div>
      <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
        <Link to="/project-xai" className="inline-flex min-h-touch items-center font-medium text-blue-ink underline">
          {t('home:flow.project')}
        </Link>
        <Link to="/quiz?phase=post" className="inline-flex min-h-touch items-center font-medium text-blue-ink underline">
          {t('home:flow.after')}
        </Link>
      </div>
    </div>
  )
}

function AssistantCard({
  message,
  t,
  onToggle,
}: {
  readonly message: ChatMessage
  readonly t: TFunction<'llm'>
  readonly onToggle: () => void
}) {
  return (
    <article className="max-w-4xl rounded-2xl border border-border-subtle bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs uppercase tracking-wide text-ink-muted">{t('chat.modelLabel')} · {t(`chat.models.${message.model}`)}</p>
          <p className="mt-1 text-sm leading-6 text-ink">
            {t('chat.replyPrefix')} {message.reply || t('chat.noOutput')}
          </p>
        </div>

        <Button variant="secondary" onClick={onToggle} aria-expanded={message.open}>
          {t('chat.why')}
        </Button>
      </div>

      {message.open ? (
        <div className="mt-4 flex flex-col gap-2 rounded-xl bg-surface p-3 sm:p-4">
          <h3 className="text-sm font-medium text-ink">{t('chat.wordOptionsTitle')}</h3>
          <p className="text-sm text-ink-muted">{t('chat.wordAnalysisDescription')}</p>
          {message.candidates.length === 0 ? (
            <p className="text-sm text-ink-muted">{t('chat.noCompleteWords')}</p>
          ) : null}
          {message.candidates.map((candidate) => (
            <article key={candidate.word} className="rounded-lg border border-border-subtle bg-white p-3">
              <div className="flex items-center justify-between gap-3">
                <h4 className="min-w-0 text-lg font-semibold text-ink">{candidate.word}</h4>
                <span className="shrink-0 tabular-nums text-sm font-medium text-ink-muted">
                  {simplePercent(candidate.probability)}
                </span>
              </div>
              {/* Simple view first: whole percentages. The token arithmetic, with its
                  decimals and ␣ marks, is one click away rather than in the way. */}
              <details className="mt-1">
                <summary className="cursor-pointer text-xs text-ink-muted">{t('compare.showCalculation')}</summary>
                {candidate.paths.map((path, pathIndex) => (
                  <p key={`${candidate.word}-${pathIndex}`} className="mt-2 break-words font-mono text-xs text-ink-muted">
                    <TokenProduct tokens={path.tokens} total={path.probability} />
                  </p>
                ))}
                {candidate.paths.length > 1 ? (
                  <p className="mt-2 text-xs font-medium text-ink-muted">
                    {t('chat.mergedWordScore', {
                      calculation: candidate.paths
                        .map((path) => `${(path.probability * 100).toFixed(4)}%`)
                        .join(' + '),
                      total: (candidate.probability * 100).toFixed(4),
                    })}
                  </p>
                ) : null}
              </details>
            </article>
          ))}
          {message.partials.length > 0 ? (
            <div className="rounded-lg border border-dashed border-border-subtle bg-white p-3">
              <h4 className="text-sm font-medium text-ink">{t('chat.partialOutput')}</h4>
              {message.partials.map((partial, index) => (
                <p key={`${partial.text}-${index}`} className="mt-2 break-words font-mono text-xs text-ink-muted">
                  {partial.text}{' · '}
                  <TokenProduct tokens={partial.tokens} total={partial.probability} />
                </p>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </article>
  )
}

function SearchTrace({
  progress,
  t,
}: {
  readonly progress: WordSearchProgress
  readonly t: TFunction<'llm'>
}) {
  return (
    <div aria-live="polite" className="w-full rounded-lg border border-border-subtle bg-white p-3">
      <p className="text-xs font-medium text-ink">{t('chat.traceCalls', { count: progress.modelCalls })}</p>
      {progress.candidates.map((candidate) => (
        <div key={candidate.word} className="mt-1 text-xs text-ink-muted">
          <p>{t('chat.traceWord', { word: candidate.word })} · {(candidate.probability * 100).toFixed(3)}%</p>
          {candidate.paths.slice(0, 1).map((path, index) => (
            <p key={index} className="break-words font-mono">
              <TokenProduct tokens={path.tokens} total={path.probability} />
            </p>
          ))}
        </div>
      ))}
      {progress.partials.map((partial, index) => (
        <p key={`${partial.text}-${index}`} className="mt-1 break-words font-mono text-xs text-ink-muted">
          {t('chat.tracePartial', { text: partial.text })}:{' '}
          <TokenProduct tokens={partial.tokens} total={partial.probability} />
        </p>
      ))}
    </div>
  )
}

function TokenProduct({
  tokens,
  total,
}: {
  readonly tokens: readonly WordTokenScore[]
  readonly total: number
}) {
  return (
    <>
      {tokens.map((token, tokenIndex) => (
        <span key={`${token.token}-${tokenIndex}`}>
          {tokenIndex > 0 ? ' × ' : ''}
          {visibleToken(token.token)} ({(token.probability * 100).toFixed(2)}%)
        </span>
      ))}
      {' = '}{(total * 100).toFixed(4)}%
    </>
  )
}

/** Whole percentages for the simple view; below 1 % says so instead of showing «0 %». */
function simplePercent(probability: number): string {
  const percent = probability * 100
  return percent > 0 && percent < 1 ? '< 1 %' : `${String(Math.round(percent))} %`
}

/** Make whitespace-only tokens readable instead of rendering them as nothing. */
function visibleToken(token: string): string {
  if (token.length === 0) return '∅'
  return token.replace(/\n/g, '↵').replace(/ /g, '␣')
}

async function buildChatTurn(
  prompt: string,
  engine: LlmEngine,
  t: TFunction<'llm'>,
  signal: AbortSignal,
  onProgress: (progress: WordSearchProgress) => void,
) {
  let latestProgress: WordSearchProgress = { modelCalls: 0, candidates: [], partials: [] }
  // Stopping makes the next query reject; the search then returns what it already found
  // (or rethrows if it had found nothing), so a stop keeps the work done so far.
  const candidates = await findWordCandidates(async (partialWord) => {
    return engine.nextTokenAlternatives(
      buildWordCompletionPrompt(
        prompt,
        t('chat.wordCompletionInstruction'),
        t('chat.wordCompletionOutputInstruction'),
      ),
      partialWord,
      signal,
    )
  }, {
    onProgress: (progress) => {
      latestProgress = progress
      onProgress(progress)
    },
  })
  const partials = latestProgress.partials

  return {
    reply: candidates[0]?.word ?? partials[0]?.text ?? '',
    candidates,
    partials,
  }
}
