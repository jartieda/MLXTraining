import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/Button'
import { LAB_CARD, LAB_HEADING } from '@/features/lab/labStyles'
import { ProgressBar } from '@/components/ProgressBar'
import { useLab } from '@/features/lab/labStore'
import { useOwnerId } from '@/features/auth/session'
import {
  CV_CHALLENGES,
  fetchManifest,
  loadChallenge,
  type ChallengeManifest,
  type CvChallenge,
  type LoadProgress,
} from './challenges'

/**
 * Each challenge sets up a comparison and loads the training photos into a project.
 */
export function CvChallenges({
  onLoaded,
  only,
}: {
  readonly onLoaded: (challenge: CvChallenge) => void
  /** Show a single challenge (its own page) instead of the whole list. */
  readonly only?: string
}) {
  const { t } = useTranslation('cvlab')
  const loadingModel = useLab((state) => state.backboneLoading)
  const modelError = useLab((state) => state.backboneError)
  const [manifests, setManifests] = useState<Record<string, ChallengeManifest | null> | null>(null)

  useEffect(() => {
    let live = true
    void Promise.all(CV_CHALLENGES.map(async (challenge) => [challenge.id, await fetchManifest(challenge.id)] as const)).then(
      (entries) => {
        if (live) setManifests(Object.fromEntries(entries))
      },
    )
    return () => {
      live = false
    }
  }, [])

  return (
    <section aria-labelledby="cv-challenges-title" className={`${LAB_CARD} flex flex-col gap-4`}>
      <header className="flex flex-col gap-1">
        <h2 id="cv-challenges-title" className={LAB_HEADING}>{t('challenges.title')}</h2>
        <p className="max-w-prose text-sm text-ink-muted">{t('challenges.intro')}</p>
      </header>
      {modelError ? <p role="alert" className="text-sm text-magenta">{t('challenges.modelError')}</p> : null}
      {!manifests || loadingModel ? (
        <p role="status" className="text-sm text-ink-muted">
          {t(!manifests ? 'challenges.checking' : 'challenges.waitBackbone')}
        </p>
      ) : null}
      <ul className="grid list-none grid-cols-1 gap-3 p-0 md:grid-cols-2">
        {CV_CHALLENGES.filter((challenge) => !only || challenge.id === only).map((challenge) => (
          <ChallengeCard
            key={challenge.id}
            challenge={challenge}
            manifest={manifests ? (manifests[challenge.id] ?? null) : undefined}
            onLoaded={onLoaded}
          />
        ))}
      </ul>
    </section>
  )
}

function ChallengeCard({
  challenge,
  manifest,
  onLoaded,
}: {
  readonly challenge: CvChallenge
  /** `undefined` while checking, `null` when the photos are not in place. */
  readonly manifest: ChallengeManifest | null | undefined
  readonly onLoaded: (challenge: CvChallenge) => void
}) {
  const { t } = useTranslation('cvlab')
  const ownerId = useOwnerId()
  const backbone = useLab((state) => state.backbone)
  const [progress, setProgress] = useState<LoadProgress | null>(null)
  const [failed, setFailed] = useState(false)
  const base = `challenges.items.${challenge.id}`

  async function handleLoad() {
    if (!manifest || !backbone) return
    setFailed(false)
    setProgress({ done: 0, total: 1 })
    try {
      const classes = Object.fromEntries(challenge.classes.map((id) => [id, t(`${base}.classes.${id}`)]))
      await loadChallenge(challenge, manifest, { project: t(`${base}.projectName`), classes }, backbone, ownerId, setProgress)
      onLoaded(challenge)
    } catch (error) {
      console.warn('Challenge failed to load:', error)
      setFailed(true)
    } finally {
      setProgress(null)
    }
  }

  const photoCount = manifest ? Object.values(manifest.classes).reduce((sum, files) => sum + files.length, 0) : 0

  return (
    <li data-testid={`cv-challenge-${challenge.id}`} className="flex flex-col gap-2 rounded-lg border border-border-subtle bg-surface p-4">
      <h3 className="font-display text-lg">{t(`${base}.title`)}</h3>
      <CvChallengeGuide challengeId={challenge.id} />

      {manifest === null ? (
        <p data-testid="cv-challenge-missing" className="rounded border border-dashed border-border-subtle p-2 text-sm text-ink-muted">
          {t('challenges.missing')}
        </p>
      ) : null}
      {manifest ? (
        <div className="mt-auto flex flex-col gap-2 pt-2">
          <p className="text-sm text-ink-muted">{t('challenges.photos', { count: photoCount })}</p>
          {progress ? (
            <ProgressBar
              label={t('challenges.loadingLabel')}
              value={progress.done / Math.max(progress.total, 1)}
              detail={t('challenges.loading', { done: progress.done, total: progress.total })}
            />
          ) : (
            <div>
              <Button onClick={() => void handleLoad()} disabled={!backbone}>
                {t('challenges.load')}
              </Button>
            </div>
          )}
          {failed ? <p role="alert" className="text-sm text-magenta">{t('challenges.failed')}</p> : null}
        </div>
      ) : null}
    </li>
  )
}

export function CvChallengeGuide({ challengeId }: { readonly challengeId: string }) {
  const { t } = useTranslation('cvlab')
  const base = `challenges.items.${challengeId}`

  return (
    <div className="flex max-w-prose flex-col gap-2 text-sm">
      <p className="text-xs font-semibold uppercase tracking-wide text-ink-muted">{t(`${base}.topic`)}</p>
      <p>{t(`${base}.story`)}</p>
      <div>
        <h4 className="font-semibold">{t('challenges.taskLabel')}</h4>
        <p>{t(`${base}.task`)}</p>
      </div>
      <details>
        <summary className="min-h-touch cursor-pointer py-2 font-medium">{t('challenges.trapLabel')}</summary>
        <p className="text-ink-muted">{t(`${base}.trap`)}</p>
      </details>
    </div>
  )
}
