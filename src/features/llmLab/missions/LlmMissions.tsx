import { useEffect, useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/Button'
import { LAB_CARD, LAB_HEADING } from '@/features/lab/labStyles'
import { ProgressBar } from '@/components/ProgressBar'
import { TextLink } from '@/components/TextLink'
import type { LlmMissionProgress } from '../compare/experimentStore'
import { loadMissionProgress, MISSIONS, PROJECT_CARD_MISSION, saveMissionProgress, type Mission, type MissionTarget } from './missions'

/**
 * The «Misiones» tab: missions that walk through the Lab LLM's tools, each with a
 * challenge and a question for thinking, and a last one that turns the learner's
 * experiments into an XAI card for their own project. Progress and answers stay in this
 * browser; the card is downloaded as a file, never sent anywhere.
 */
export function LlmMissions({ onGoTo }: { readonly onGoTo: (target: MissionTarget) => void }) {
  const { t } = useTranslation(['llm', 'home'])
  const headingId = useId()
  const [progress, setProgress] = useState<Record<string, LlmMissionProgress>>({})

  useEffect(() => {
    void loadMissionProgress().then(setProgress)
  }, [])

  const doneCount = MISSIONS.filter((mission) => progress[mission.id]?.done).length

  async function update(id: string, change: Partial<Pick<LlmMissionProgress, 'done' | 'reflection'>>) {
    // Shown at once, so a tick never lags behind the click; the stored copy follows.
    setProgress((current) => {
      const previous = current[id]
      return {
        ...current,
        [id]: {
          id,
          done: change.done ?? previous?.done ?? false,
          reflection: change.reflection ?? previous?.reflection ?? '',
          updatedAt: new Date().toISOString(),
        },
      }
    })
    await saveMissionProgress(id, change)
  }

  return (
    <section aria-labelledby={headingId} className={`${LAB_CARD} flex flex-col gap-4`}>
      <header className="flex flex-col gap-2">
        <h2 id={headingId} className={LAB_HEADING}>{t('missions.title')}</h2>
        <p className="max-w-prose text-sm text-ink-muted">{t('missions.intro')}</p>
        <ProgressBar
          label={t('missions.progressLabel')}
          value={doneCount / MISSIONS.length}
          detail={t('missions.progress', { done: doneCount, total: MISSIONS.length })}
        />
      </header>

      <ol className="flex list-none flex-col gap-3 p-0">
        {MISSIONS.map((mission, index) => (
          <li key={mission.id}>
            <MissionCard
              mission={mission}
              number={index + 1}
              progress={progress[mission.id]}
              onGoTo={onGoTo}
              onChange={(change) => {
                void update(mission.id, change)
              }}
            >
              {mission.id === PROJECT_CARD_MISSION ? (
                <TextLink variant="button" to="/project-xai" className="self-start">
                  {t('home:flow.project')}
                </TextLink>
              ) : null}
            </MissionCard>
          </li>
        ))}
      </ol>
    </section>
  )
}

function MissionCard({
  mission,
  number,
  progress,
  onGoTo,
  onChange,
  children,
}: {
  readonly mission: Mission
  readonly number: number
  readonly progress: LlmMissionProgress | undefined
  readonly onGoTo: (target: MissionTarget) => void
  readonly onChange: (change: Partial<Pick<LlmMissionProgress, 'done' | 'reflection'>>) => void
  readonly children?: ReactNode
}) {
  const { t } = useTranslation('llm')
  const done = progress?.done ?? false
  // Typed text is kept locally and saved when the field loses focus, not on every key.
  const [reflection, setReflection] = useState(progress?.reflection ?? '')
  const savedReflection = progress?.reflection ?? ''
  useEffect(() => {
    setReflection(savedReflection)
  }, [savedReflection])
  const { target } = mission
  const isCard = mission.id === PROJECT_CARD_MISSION

  return (
    <article
      data-testid={`mission-${mission.id}`}
      className={['flex flex-col gap-3 rounded-lg border bg-white p-3', done ? 'border-green' : 'border-border-subtle'].join(' ')}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-semibold">{t('missions.numbered', { number, title: t(`missions.items.${mission.id}.title`) })}</h3>
        <span className="text-sm text-ink-muted" data-testid={`mission-${mission.id}-status`}>
          {done ? t('missions.statusDone') : t('missions.statusPending')}
        </span>
      </div>
      {isCard ? null : <dl className="flex flex-col gap-2 text-sm">
        <div>
          <dt className="font-medium">{t('missions.what')}</dt>
          <dd>{t(`missions.items.${mission.id}.what`)}</dd>
        </div>
        <div>
          <dt className="font-medium">{t('missions.challenge')}</dt>
          <dd>{t(`missions.items.${mission.id}.challenge`)}</dd>
        </div>
      </dl>}

      {target ? (
        <div>
          <Button variant="secondary" onClick={() => onGoTo(target)}>
            {t(`missions.goTo.${target.anchor}`)}
          </Button>
        </div>
      ) : null}

      {children}

      {isCard ? null : (
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">{t(`missions.items.${mission.id}.question`)}</span>
          <textarea
            value={reflection}
            rows={2}
            onChange={(event) => {
              setReflection(event.target.value)
            }}
            onBlur={() => {
              if (reflection !== savedReflection) onChange({ reflection })
            }}
            className="rounded border border-border-subtle bg-surface px-3 py-2"
          />
        </label>
      )}

      {isCard ? null : (
        <label className="flex min-h-touch items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={done}
            onChange={(event) => {
              onChange({ done: event.target.checked, reflection })
            }}
            className="size-5"
          />
          {t('missions.markDone')}
        </label>
      )}
    </article>
  )
}
