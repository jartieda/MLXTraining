import { Link } from 'react-router'
import { useTranslation } from 'react-i18next'
import { useEffect, useState } from 'react'
import { LearningPath } from '@/components/LearningPath'
import { Meter } from '@/components/Meter'
import type * as dbTypes from '@/lib/db'

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${String(bytes)} B`
  const units = ['KB', 'MB', 'GB']
  let value = bytes / 1024
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit++
  }
  return `${value.toFixed(value < 10 ? 1 : 0)} ${units[unit] ?? 'GB'}`
}

const LABS = [
  { id: 'cv', to: '/lab', icon: 'lab-cv-search.png' },
  { id: 'llm', to: '/lab-llm', icon: 'lab-llm-chat.png' },
] as const
const START_LINK = 'inline-flex min-h-touch w-fit items-center rounded bg-blue px-4 py-2 text-sm font-medium text-ink-inverse no-underline'
const THEORY = ['whatIsAi', 'whatIsXai', 'whatIsBias', 'howToExplain', 'limits'] as const

/**
 * T034 — the landing page.
 *
 * It also explains how the site works (the two labs share three tabs: tools,
 * challenges, missions), holds the XAI theory, and links to the labs and questionnaires.
 *
 * Its most important job is to send a visitor straight into the lab. FR-023 gives
 * an unauthenticated visitor the complete local experience, so a landing page
 * that led with "sign in" would put a wall in front of the one path that needs
 * none — and there is no sign-up to offer her either (FR-024), so a prominent
 * account prompt would be an invitation to look for a door that does not exist.
 */
export function Landing() {
  const { t } = useTranslation(['common', 'projects', 'home'])
  const [deviceStorage, setDeviceStorage] = useState<dbTypes.StorageEstimate | null>(null)

  useEffect(() => {
    let active = true
    void import('@/lib/db').then(({ estimateStorage }) =>
      estimateStorage().then((estimate) => {
        if (active) setDeviceStorage(estimate)
      }),
    )
    return () => {
      active = false
    }
  }, [])

  return (
    <div className="flex flex-col gap-8">
      <section className="flex flex-col gap-3">
        <h1 className="font-display text-3xl leading-tight md:text-4xl">{t('home:hero.title')}</h1>
        <p className="max-w-prose text-lg text-ink-muted">{t('home:hero.body')}</p>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
          <Link to="/quiz?phase=pre" className={START_LINK}>{t('home:flow.start')}</Link>
          <a href="#xai-tracks" className="inline-flex min-h-touch items-center font-medium text-blue-ink underline">
            {t('home:flow.labs')}
          </a>
        </div>
      </section>

      <LearningPath />

      <section aria-labelledby="xai-tracks" className="flex flex-col gap-3">
        <h2 id="xai-tracks" className="font-display text-xl">{t('home:flow.labs')}</h2>
        <div className="grid gap-3 md:grid-cols-2">
          {LABS.map((lab) => (
            <article key={lab.id} className="flex flex-col gap-3 rounded-xl border border-border-subtle bg-surface p-4 sm:p-5">
              <div className="flex items-center gap-3">
                <img src={`/icons/${lab.icon}`} alt="" aria-hidden="true" className="size-12 shrink-0 rounded-lg bg-sky-100 p-1.5 object-contain" />
                <div className="min-w-0">
                  <h3 className="font-display text-lg">{t(`home:labs.${lab.id}.title`)}</h3>
                  <p className="text-sm font-semibold text-blue-ink">{t(`home:labs.${lab.id}.subtitle`)}</p>
                </div>
              </div>
              <p className="max-w-prose text-sm text-ink-muted">{t(`home:labs.${lab.id}.description`)}</p>
              <Link to={lab.to} className={`${START_LINK} mt-auto`}>{t(`home:labs.${lab.id}.action`)}</Link>
            </article>
          ))}
        </div>
      </section>

      <section aria-labelledby="xai-theory" className="flex flex-col gap-3">
        <header className="flex flex-col gap-1">
          <h2 id="xai-theory" className="font-display text-xl">{t('home:theory.title')}</h2>
          <p className="text-sm text-ink-muted">{t('home:theory.intro')}</p>
        </header>
        {THEORY.map((topic) => (
          <details key={topic} className="rounded-lg border border-border-subtle bg-surface px-4">
            <summary className="min-h-touch cursor-pointer py-3 font-semibold">
              {t(`home:theory.${topic}.title`)}
            </summary>
            <p className="max-w-prose pb-4 text-sm leading-6 text-ink-muted">{t(`home:theory.${topic}.answer`)}</p>
          </details>
        ))}
      </section>

      <section aria-labelledby="on-device" className="grid gap-4 rounded-xl border border-border-subtle bg-surface-sunken p-4 sm:p-5 md:grid-cols-2 md:items-center">
        <div className="flex flex-col gap-1">
          <h2 id="on-device" className="font-display text-lg">{t('privacy.shortOnDevice')}</h2>
          <p className="max-w-prose text-sm text-ink-muted">{t('privacy.onDevice')}</p>
        </div>
        <div className="min-w-0 rounded-lg bg-surface p-3">
          {deviceStorage?.known && deviceStorage.ratio !== null ? (
            <div className="flex flex-col gap-2">
              <Meter
                label={t('storage.label')}
                stackLabel
                value={deviceStorage.ratio}
                tone={deviceStorage.shouldRefuse || deviceStorage.shouldWarn ? 'warn' : 'neutral'}
                valueText={t('storage.used', {
                  used: formatBytes(deviceStorage.usage ?? 0),
                  total: formatBytes(deviceStorage.quota ?? 0),
                })}
              />
              {deviceStorage.shouldRefuse ? (
                <p role="alert" className="text-sm text-magenta">{t('storage.refuse')}</p>
              ) : deviceStorage.shouldWarn ? (
                <p role="alert" className="text-sm text-orange">
                  {t('storage.warn', { percent: Math.round(deviceStorage.ratio * 100) })}
                </p>
              ) : null}
            </div>
          ) : (
            <div className="flex flex-col gap-1 text-sm">
              <p className="font-medium">{t('storage.label')}</p>
              <p className="text-ink-muted">{t(deviceStorage ? 'storage.unknown' : 'action.loading')}</p>
            </div>
          )}
        </div>
      </section>
    </div>
  )
}
