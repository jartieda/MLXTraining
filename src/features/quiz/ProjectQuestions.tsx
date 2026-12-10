import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/Button'
import { TextLink } from '@/components/TextLink'
import { LAB_ACTION, LAB_CARD, LAB_HEADING } from '@/features/lab/labStyles'
import { listAllExperiments, listExperiments } from '../llmLab/compare/experimentStore'
import {
  buildProjectCardMarkdown, EMPTY_PROJECT_CARD, isCardComplete, loadMissionProgress,
  loadProjectCard, MISSIONS, PROJECT_CARD_FIELDS, PROJECT_CARD_MISSION, saveMissionProgress,
  saveProjectCard, type ProjectCardFields,
} from '../llmLab/missions/missions'
import { CONSENT_VERSION, downloadText } from './quiz'
import { QuizSubmissionError, submitProjectToCloud, type QuizSubmissionFailure } from './remoteQuiz'

type LegacyAnswers = Partial<Record<'decides' | 'affects' | 'whatIsXai' | 'whatIsBias' | 'technology', string>>

function legacyAnswers(): LegacyAnswers {
  try {
    return (JSON.parse(localStorage.getItem('ml4g.projectQuestions') ?? '{}') ?? {}) as LegacyAnswers
  } catch {
    return {}
  }
}

export function ProjectQuestions() {
  const { t } = useTranslation(['home', 'llm'])
  const [legacy] = useState(legacyAnswers)
  const [card, setCard] = useState<ProjectCardFields | null>(null)
  const [downloaded, setDownloaded] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(false)
  const [consent, setConsent] = useState(false)
  const [submissionStatus, setSubmissionStatus] = useState<'idle' | 'sending' | 'sent' | QuizSubmissionFailure>('idle')
  const submissionId = useRef<string | null>(null)
  const answered = card ? PROJECT_CARD_FIELDS.filter((field) => (card[field] ?? '').trim()).length : 0

  useEffect(() => {
    let active = true
    const initial = {
      ...EMPTY_PROJECT_CARD,
      technology: legacy.technology ?? '',
      decides: legacy.decides ?? '',
      affects: legacy.affects ?? '',
    }
    void loadProjectCard(initial).then(
      (value) => { if (active) setCard(value) },
      () => { if (active) { setCard(initial); setError(true) } },
    )
    return () => { active = false }
  }, [legacy])

  function update(field: keyof ProjectCardFields, value: string) {
    if (!card) return
    const next = { ...card, [field]: value }
    setCard(next)
    setDownloaded(false)
    if (submissionStatus === 'sent') setSubmissionStatus('idle')
    submissionId.current = null
    void saveProjectCard(next).catch(() => setError(true))
  }

  async function download() {
    if (!card || saving) return
    setSaving(true)
    setError(false)
    // The download still works if browser storage is unavailable.
    const [progress, experiments] = await Promise.all([
      loadMissionProgress().catch((): Awaited<ReturnType<typeof loadMissionProgress>> => ({})),
      listExperiments().catch(() => []),
    ])
    const markdown = buildProjectCardMarkdown({
      title: t('project.fileTitle'),
      date: new Date().toLocaleDateString(),
      fields: PROJECT_CARD_FIELDS.map((field) => ({ label: t(`project.fields.${field}`), value: card[field] ?? '' })),
      reflectionsHeading: t('llm:missions.card.reflectionsHeading'),
      reflections: MISSIONS.filter((mission) => mission.id !== PROJECT_CARD_MISSION).map(({ id }) => ({
        mission: t(`llm:missions.items.${id}.title`),
        question: t(`llm:missions.items.${id}.question`),
        answer: progress[id]?.reflection ?? '',
      })),
      experimentsHeading: t('llm:missions.card.experimentsHeading'),
      experiments,
      experimentLine: (experiment) => `${experiment.modelName} · ${experiment.summary}`,
      empty: t('project.empty'),
      footer: t('llm:missions.card.footer'),
    })
    downloadText(markdown, t('project.fileName'), 'text/markdown;charset=utf-8')
    setDownloaded(true)
    try {
      await saveProjectCard(card)
      if (isCardComplete(card)) await saveMissionProgress(PROJECT_CARD_MISSION, { done: true })
    } catch {
      setError(true)
    } finally {
      setSaving(false)
    }
  }

  async function sendProject() {
    if (!card || !consent || saving || submissionStatus === 'sending' || submissionStatus === 'sent') return
    setSaving(true)
    setSubmissionStatus('sending')
    try {
      const [missionProgress, experiments] = await Promise.all([
        loadMissionProgress(),
        listAllExperiments(),
      ])
      submissionId.current ??= crypto.randomUUID()
      const shareableCard = {
        technology: card.technology,
        decides: card.decides,
        affects: card.affects,
        biasTested: card.biasTested,
        explanation: card.explanation,
      }
      await submitProjectToCloud({
        id: submissionId.current,
        consentGiven: true,
        consentVersion: CONSENT_VERSION,
        projectCard: shareableCard,
        missionProgress,
        experiments: experiments.map(({ id, presetId, modelName, bet, band, summary, createdAt }) => ({
          id, presetId, modelName, bet, band, summary, createdAt,
        })),
      })
      setSubmissionStatus('sent')
    } catch (submitError) {
      setSubmissionStatus(submitError instanceof QuizSubmissionError ? submitError.reason : 'submitFailed')
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="mx-auto flex max-w-3xl flex-col gap-4 wrap-anywhere" aria-labelledby="project-questions">
      <header className="flex flex-col gap-1">
        <h1 id="project-questions" className="font-display text-2xl sm:text-3xl">{t('project.title')}</h1>
        <p className="text-ink-muted">{t('project.intro')}</p>
      </header>
      <div className={`${LAB_CARD} flex flex-col gap-4`}>
        {card ? (
          <div className="flex flex-col gap-4">
            {PROJECT_CARD_FIELDS.map((field) => (
              <label key={field} className="flex min-w-0 flex-col gap-1 text-sm">
                <span className="font-medium">{t(`project.fields.${field}`)}</span>
                <span className="text-ink-muted">{t(`project.hints.${field}`)}</span>
                <textarea
                  rows={3}
                  value={card[field] ?? ''}
                  disabled={saving}
                  onChange={(event) => update(field, event.target.value)}
                  className="rounded border border-border-subtle bg-surface p-2"
                />
              </label>
            ))}
          </div>
        ) : <p role="status">{t('project.loading')}</p>}
        <div className="flex flex-col items-stretch gap-3 sm:flex-row sm:items-center">
          <Button className={LAB_ACTION} disabled={!card || saving} onClick={() => void download()}>{t('project.download')}</Button>
          <p className="text-sm text-ink-muted" aria-live="polite">
            {downloaded ? t('project.downloaded') : t('project.progress', { done: answered, total: PROJECT_CARD_FIELDS.length })}
          </p>
        </div>
      </div>
      <form className={`${LAB_CARD} flex flex-col gap-3 text-sm`} onSubmit={(event) => {
        event.preventDefault()
        void sendProject()
      }}>
        <h2 className={LAB_HEADING}>{t('project.cloud.title')}</h2>
        <p className="text-ink-muted">{t('project.cloud.intro')}</p>
        {submissionStatus === 'sent' ? (
          <p role="status">{t('project.cloud.sent')}</p>
        ) : (
          <>
            <label className="flex min-h-touch items-start gap-2">
              <input
                type="checkbox"
                required
                disabled={!card || saving}
                checked={consent}
                onChange={(event) => setConsent(event.target.checked)}
                className="mt-1"
              />
              {t('project.cloud.consent')}
            </label>
            {submissionStatus !== 'idle' && submissionStatus !== 'sending'
              ? <p role="alert">{t(`quiz.${submissionStatus}`)}</p>
              : null}
            <Button
              variant="secondary"
              type="submit"
              busy={submissionStatus === 'sending'}
              disabled={!card || !consent || saving}
              className="self-start"
            >
              {t(submissionStatus === 'sending' ? 'project.cloud.sending' : 'project.cloud.send')}
            </Button>
          </>
        )}
      </form>
      {error ? <p role="alert" className="text-sm">{t('project.saveFailed')}</p> : null}
      <TextLink to="/quiz?phase=post" className="self-start">{t('flow.after')}</TextLink>
    </section>
  )
}
