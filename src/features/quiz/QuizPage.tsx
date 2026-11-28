import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router'
import { Button } from '@/components/Button'
import { CopyToClipboard } from '@/components/CopyToClipboard'
import { LearningPath } from '@/components/LearningPath'
import { TextLink } from '@/components/TextLink'
import { getCountryOptions } from './countries'
import { QuizSubmissionError, submitAnonymousQuiz, type QuizSubmissionFailure } from './remoteQuiz'
import {
  attemptFileName, attemptsToCsv, ADVANCED_QUIZ_ITEMS, CHECK_IN_ITEMS,
  downloadText, IDK, LIKERT_ITEMS, LIKERT_SCALE, loadAttempts, MIN_BIRTH_YEAR, normalizeCode, orderedChoices,
  QUIZ_ITEMS, QUIZ_VERSION, saveAttempt, scoreAttempt, toAnonymousQuizSubmission,
  type Choice, type QuizAttempt, type QuizPhase, type QuizType,
} from './quiz'

const PAGE_SIZE = 4

interface QuizDraft {
  participant: string
  group: string
  quizType: QuizType
  startedAt: string
  step: number
  answers: Record<string, Choice | null>
  likert: Record<string, number | null>
  openAnswer: string
}

function draftKey(phase: QuizPhase, quizType?: QuizType) {
  const suffix = phase === 'post' && quizType ? `.${quizType}` : ''
  return `ml4g.quizDraft.${QUIZ_VERSION}.${phase}${suffix}`
}

function readStoredDraft(key: string): QuizDraft | null {
  const saved = localStorage.getItem(key)
  try {
    return saved ? JSON.parse(saved) as QuizDraft : null
  } catch {
    return null
  }
}

function readDraft(phase: QuizPhase, requestedType: QuizType | null): QuizDraft {
  try {
    const initial = phase === 'post'
      ? loadAttempts().filter((attempt) => attempt.phase === 'pre').at(-1)
      : undefined
    const withInitialCode = (draft: QuizDraft): QuizDraft => phase === 'post' && initial
      ? {
          ...draft,
          participant: draft.participant || initial.participant,
          group: draft.group || initial.group,
        }
      : draft
    const legacy = readStoredDraft(draftKey(phase))
    if (phase === 'pre' && legacy) return legacy
    if (phase === 'post') {
      const variants = requestedType ? [requestedType] : ['basic', 'advanced'] as const
      const drafts = variants.map((type) => readStoredDraft(draftKey(phase, type)))
      if (legacy && (!requestedType || legacy.quizType === requestedType)) drafts.push(legacy)
      const latest = drafts.filter((draft) => draft !== null)
        .sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0]
      if (latest) return withInitialCode(latest)
    }
  } catch {
    // A browser with unavailable storage can still run the questionnaire.
  }
  const initial = phase === 'post'
    ? loadAttempts().filter((attempt) => attempt.phase === 'pre').at(-1)
    : undefined
  return {
    participant: initial?.participant ?? '',
    group: initial?.group ?? '',
    quizType: requestedType ?? 'basic',
    startedAt: '',
    step: 0,
    answers: {},
    likert: {},
    openAnswer: '',
  }
}

export function QuizPage() {
  const [params] = useSearchParams()
  const phase = params.get('phase') === 'post' ? 'post' : 'pre'
  const type = params.get('type')
  const requestedType = phase === 'post' && (type === 'basic' || type === 'advanced') ? type : null
  return <QuizFlow key={`${phase}-${requestedType ?? 'default'}`} phase={phase} requestedType={requestedType} />
}

function QuizFlow({ phase, requestedType }: { readonly phase: QuizPhase; readonly requestedType: QuizType | null }) {
  const { t, i18n } = useTranslation('home')
  const [draft, setDraft] = useState(() => readDraft(phase, requestedType))
  const [finished, setFinished] = useState<QuizAttempt | null>(null)
  const [selectingFinal, setSelectingFinal] = useState(phase === 'post')
  const [storageError, setStorageError] = useState(false)
  const headingRef = useRef<HTMLHeadingElement>(null)

  const post = phase === 'post'
  const showSetup = selectingFinal || !draft.startedAt
  const items = post ? draft.quizType === 'advanced' ? ADVANCED_QUIZ_ITEMS : QUIZ_ITEMS : CHECK_IN_ITEMS
  const answeredCount = items.filter(({ id }) => draft.answers[id] != null).length
  const questionSteps = Math.ceil(items.length / PAGE_SIZE)
  const isReflection = draft.step === questionSteps
  const indexOffset = draft.step * PAGE_SIZE

  useEffect(() => {
    if (showSetup || finished) return
    try {
      localStorage.setItem(draftKey(phase, draft.quizType), JSON.stringify(draft))
      if (phase === 'post') {
        const legacy = readStoredDraft(draftKey(phase))
        if (legacy?.quizType === draft.quizType && legacy.startedAt === draft.startedAt) {
          localStorage.removeItem(draftKey(phase))
        }
      }
    } catch {
      setStorageError(true)
    }
  }, [draft, finished, phase, showSetup])

  useEffect(() => {
    headingRef.current?.focus()
  }, [draft.startedAt, draft.step, finished, showSetup])

  function update(change: Partial<QuizDraft>) {
    setDraft((current) => ({ ...current, ...change }))
  }

  function selectType(type: QuizType) {
    if (draft.quizType === type) return
    const selected = readDraft('post', type)
    setDraft(
      selected.startedAt || draft.startedAt
        ? selected
        : { ...selected, participant: draft.participant, group: draft.group },
    )
  }

  function startQuiz() {
    if (!draft.startedAt) {
      const participant = draft.participant || crypto.randomUUID().slice(0, 8).toUpperCase()
      update({
        startedAt: new Date().toISOString(),
        participant,
      })
    }
    setSelectingFinal(false)
  }

  function finish() {
    const choices = Object.fromEntries(items.map(({ id }) => [id, draft.answers[id] ?? null]))
    const attempt: QuizAttempt = {
      id: crypto.randomUUID(),
      version: QUIZ_VERSION,
      participant: draft.participant,
      group: draft.group,
      phase,
      quizType: draft.quizType,
      language: i18n.resolvedLanguage ?? i18n.language,
      startedAt: draft.startedAt,
      finishedAt: new Date().toISOString(),
      answers: post ? choices : {},
      ...(!post ? { checkIn: choices } : {}),
      likert: Object.fromEntries(LIKERT_ITEMS.map(({ id }) => [id, draft.likert[id] ?? null])),
      openAnswer: draft.openAnswer.trim(),
    }
    try {
      saveAttempt(attempt)
      localStorage.removeItem(draftKey(phase, draft.quizType))
    } catch {
      setStorageError(true)
    }
    setFinished(attempt)
    window.scrollTo(0, 0)
  }

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-5 wrap-anywhere">
      <header className="flex flex-col gap-1">
        <TextLink to="/questionnaires" className="self-start">{t('quiz.back')}</TextLink>
        <h1 className="font-display text-3xl">{t(`quiz.title.${phase}`)}</h1>
        {showSetup ? <p className="text-ink-muted">{t(`quiz.intro.${phase}`)}</p> : null}
      </header>

      {showSetup ? <LearningPath current={post ? 'after' : 'before'} /> : null}

      {storageError ? <p role="alert" className="text-sm text-ink-muted">{t(finished ? 'quiz.resultUnsaved' : 'quiz.draftUnsaved')}</p> : null}

      {showSetup ? (
        <form className="flex max-w-xl flex-col gap-4" onSubmit={(event) => {
          event.preventDefault()
          startQuiz()
        }}>
          {post ? (
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-2 font-medium">{t('quiz.testTypeLabel')}</legend>
              {(['basic', 'advanced'] as const).map((value) => (
                <label key={value} className="flex min-h-touch cursor-pointer items-start gap-3 rounded-lg border border-border-subtle px-3 py-2 text-sm has-checked:border-blue has-checked:bg-sky-100">
                  <input type="radio" name="quizType" className="mt-1" checked={draft.quizType === value} onChange={() => selectType(value)} />
                  <span className="flex flex-col">
                    <strong>{t(`quiz.testType.${value}`)}</strong>
                    <span className="text-ink-muted">{t(`quiz.testTypeHint.${value}`)}</span>
                  </span>
                </label>
              ))}
            </fieldset>
          ) : null}
          {!draft.startedAt ? (
            <>
              <div className="flex flex-col gap-1">
                <label htmlFor="quiz-participant-code" className="font-medium">{t('quiz.participantLabel')}</label>
                <p id="quiz-code-hint" className="text-sm text-ink-muted">
                  {t(post ? 'quiz.finalCodeHint' : 'quiz.initialCodeHint')}
                </p>
                <input
                  id="quiz-participant-code"
                  aria-describedby="quiz-code-hint"
                  value={draft.participant}
                  onChange={(event) => update({ participant: normalizeCode(event.target.value) })}
                  className="min-h-touch rounded border border-border-subtle bg-surface px-2"
                  autoComplete="off"
                />
                {post && !draft.participant ? (
                  <Button
                    type="button"
                    variant="secondary"
                    className="self-start"
                    onClick={() => update({ participant: crypto.randomUUID().slice(0, 8).toUpperCase() })}
                  >
                    {t('quiz.generateCode')}
                  </Button>
                ) : null}
              </div>
              <details>
                <summary className="cursor-pointer text-sm text-blue-ink">{t('quiz.groupLabel')}</summary>
                <input aria-label={t('quiz.groupLabel')} value={draft.group}
                  onChange={(event) => update({ group: normalizeCode(event.target.value) })}
                  className="mt-2 min-h-touch rounded border border-border-subtle bg-surface px-2"
                  autoComplete="off"
                />
              </details>
            </>
          ) : null}
          <Button type="submit" className="self-start">{t(draft.startedAt ? 'quiz.resume' : 'quiz.start')}</Button>
        </form>
      ) : !finished ? (
        <form className="flex flex-col gap-4" onSubmit={(event) => {
          event.preventDefault()
          if (isReflection) finish()
          else update({ step: draft.step + 1 })
        }}>
          <div className="flex flex-wrap justify-between gap-2 text-sm text-ink-muted">
            <span>{t('quiz.code', { participant: draft.participant })}</span>
            <span role="status">{t('quiz.progress', { done: answeredCount, total: items.length })}</span>
          </div>
          <progress aria-label={t('quiz.progress', { done: answeredCount, total: items.length })}
            className="h-2 w-full accent-blue" max={items.length} value={answeredCount}
          />
          <h2 ref={headingRef} tabIndex={-1} className="font-display text-xl">
            {isReflection
              ? t('quiz.reflection')
              : questionSteps > 1
                ? t('quiz.step', { step: draft.step + 1, total: questionSteps })
                : t('quiz.questions')}
          </h2>

          {isReflection ? (
            <>
              <label className="flex flex-col gap-2">
                <span className="font-medium">{t('quiz.openQuestion')}</span>
                <textarea rows={4} value={draft.openAnswer}
                  onChange={(event) => update({ openAnswer: event.target.value })}
                  className="rounded border border-border-subtle bg-surface p-2"
                />
              </label>
              {!post ? (
                <details className="rounded border border-border-subtle p-3">
                  <summary className="cursor-pointer font-medium">{t('quiz.likertTitle')}</summary>
                  <div className="mt-2 flex flex-col gap-3">
                    <p className="text-sm text-ink-muted">{t('quiz.likertIntro')}</p>
                    {LIKERT_ITEMS.map(({ id }) => (
                      <fieldset key={id} data-testid={`quiz-${id}`}>
                        <legend className="text-sm font-medium">{t(`quiz.likert.${id}`)}</legend>
                        <div className="flex flex-wrap gap-x-3">
                          {LIKERT_SCALE.map((value) => (
                            <label key={value} className="flex min-h-touch items-center gap-1 text-sm">
                              <input type="radio" name={id} checked={draft.likert[id] === value}
                                onChange={() => update({ likert: { ...draft.likert, [id]: value } })}
                              />
                              {value} {t(`quiz.scale.${value}`)}
                            </label>
                          ))}
                        </div>
                      </fieldset>
                    ))}
                  </div>
                </details>
              ) : null}
            </>
          ) : items.slice(indexOffset, indexOffset + PAGE_SIZE).map((item, index) => {
            const number = indexOffset + index
            const bank = post && draft.quizType === 'advanced' ? 'advancedItems' : 'items'
            return (
              <fieldset key={item.id} className="min-w-0 rounded-lg border border-border-subtle p-3" data-testid={`quiz-${item.id}`}>
                <legend className="px-1 font-medium">{number + 1}. {t(`quiz.${bank}.${item.id}.question`)}</legend>
                {orderedChoices(item, number).map((choice) => (
                  <label key={choice} className="flex min-h-touch items-start gap-2 py-2 text-sm">
                    <input type="radio" name={item.id} value={choice} className="mt-1"
                      checked={draft.answers[item.id] === choice}
                      onChange={() => update({ answers: { ...draft.answers, [item.id]: choice } })}
                    />
                    <span>{choice === IDK ? t('quiz.idk') : t(`quiz.${bank}.${item.id}.${choice}`)}</span>
                  </label>
                ))}
              </fieldset>
            )
          })}

          <div className="flex flex-wrap gap-2">
            {draft.step > 0 ? <Button variant="secondary" onClick={() => update({ step: draft.step - 1 })}>{t('quiz.previous')}</Button> : null}
            <Button type="submit">{t(isReflection ? 'quiz.finish' : 'quiz.next')}</Button>
          </div>
        </form>
      ) : (
        <div>
          <h2 ref={headingRef} tabIndex={-1} className="font-display text-xl">{t(post ? 'quiz.doneTitle' : 'quiz.initialComplete')}</h2>
          <QuizDone attempt={finished} />
        </div>
      )}

    </div>
  )
}

function QuizDone({ attempt }: { readonly attempt: QuizAttempt }) {
  const { t } = useTranslation('home')
  const post = attempt.phase === 'post'
  const advanced = attempt.quizType === 'advanced'
  const items = advanced ? ADVANCED_QUIZ_ITEMS : QUIZ_ITEMS
  const bank = advanced ? 'advancedItems' : 'items'
  const score = scoreAttempt(attempt.answers, attempt.quizType)
  const initial = post ? loadAttempts().reverse().find((entry) =>
    entry.phase === 'pre' && entry.participant === attempt.participant && entry.group === attempt.group,
  ) : undefined
  const checkIn = initial?.version === attempt.version ? initial.checkIn : undefined

  return (
    <section className="mt-2 flex flex-col gap-4" data-testid="quiz-done">
      {post ? (
        <p className="text-sm text-ink-muted">{t('quiz.code', { participant: attempt.participant })}</p>
      ) : (
        <section aria-labelledby="quiz-result-code" className="flex flex-col gap-2 rounded-lg border border-border-subtle bg-surface p-3">
          <h3 id="quiz-result-code" className="font-semibold">{t('quiz.codeLabel')}</h3>
          <p className="text-sm text-ink-muted">{t('quiz.keepCode')}</p>
          <CopyToClipboard value={attempt.participant} label={t('quiz.copyCode')} />
          {attempt.group ? <p className="text-sm text-ink-muted">{t('quiz.groupCodeValue', { group: attempt.group })}</p> : null}
        </section>
      )}
      {post ? (
        <>
          <p className="font-semibold" data-testid="quiz-score">{t('quiz.score', { correct: score.correct, total: score.total })}</p>
          {!advanced && checkIn && CHECK_IN_ITEMS.every(({ id }) => checkIn[id] != null && attempt.answers[id] != null) ? (
            <p className="text-sm">{t('quiz.checkInResult', {
              before: CHECK_IN_ITEMS.filter(({ id, correct }) => checkIn[id] === correct).length,
              after: CHECK_IN_ITEMS.filter(({ id, correct }) => attempt.answers[id] === correct).length,
              total: CHECK_IN_ITEMS.length,
            })}</p>
          ) : null}
          <div className="grid gap-2 sm:grid-cols-2">
            <div className="rounded-lg border border-border-subtle p-3">
              <h3 className="font-semibold">{t('quiz.beforeAnswer')}</h3>
              <p className="mt-1 whitespace-pre-wrap text-sm">{initial ? initial.openAnswer || t('quiz.blank') : t('quiz.noInitial')}</p>
            </div>
            <div className="rounded-lg border border-border-subtle p-3">
              <h3 className="font-semibold">{t('quiz.afterAnswer')}</h3>
              <p className="mt-1 whitespace-pre-wrap text-sm">{attempt.openAnswer || t('quiz.blank')}</p>
            </div>
          </div>
          <details className="rounded border border-border-subtle p-3 text-sm">
            <summary className="cursor-pointer font-medium">{t('quiz.rubricTitle')}</summary>
            <p className="mt-2">{t('quiz.openQuestionRubric')}</p>
          </details>
          <details className="rounded border border-border-subtle p-3">
            <summary className="cursor-pointer font-medium">{t('quiz.reviewTitle')}</summary>
            <ol className="mt-2 flex list-decimal flex-col gap-3 pl-5 text-sm">
              {items.map((item) => {
                const answer = attempt.answers[item.id]
                const choice = answer === IDK ? t('quiz.idk') : answer ? t(`quiz.${bank}.${item.id}.${answer}`) : t('quiz.blank')
                return (
                  <li key={item.id} className="border-b border-border-subtle pb-3">
                    <p className="font-medium">{t(`quiz.${bank}.${item.id}.question`)}</p>
                    <p>{t('quiz.yourAnswer', { answer: choice })}</p>
                    <p>{t(answer === item.correct ? 'quiz.right' : 'quiz.wrong')} {t(`quiz.${bank}.${item.id}.${item.correct}`)}</p>
                    <p className="text-ink-muted">{t(`quiz.${bank}.${item.id}.why`)}</p>
                  </li>
                )
              })}
            </ol>
          </details>
        </>
      ) : null}
      {post ? (
        <div className="flex flex-wrap gap-2">
          <TextLink variant="button" to="/project-xai">{t('flow.project')}</TextLink>
          <TextLink variant="button" to="/lab-llm#llm-next-word">{t('quiz.nextWordLink')}</TextLink>
        </div>
      ) : (
        <section className="flex flex-col gap-2">
          <h3 className="font-display text-lg">{t('quiz.nextStepTitle')}</h3>
          <p className="text-sm text-ink-muted">{t('quiz.nextStepBody')}</p>
          <div className="flex flex-wrap gap-2">
            <TextLink variant="button" to="/lab">{t('labs.cv.action')}</TextLink>
            <TextLink variant="button" to="/lab-llm">{t('labs.llm.action')}</TextLink>
          </div>
        </section>
      )}
      <details className="rounded border border-border-subtle p-3 text-sm">
        <summary className="cursor-pointer font-medium">{t('quiz.downloads')}</summary>
        <div className="mt-2 flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => {
            downloadText(attemptsToCsv([attempt]), attemptFileName([attempt], 'csv'), 'text/csv;charset=utf-8')
          }}>{t('quiz.downloadCsv')}</Button>
          <Button variant="secondary" onClick={() => {
            downloadText(JSON.stringify(attempt, null, 2), attemptFileName([attempt], 'json'), 'application/json')
          }}>{t('quiz.downloadJson')}</Button>
        </div>
      </details>
      <ResearchSubmission attempt={attempt} canSend={!post || score.blank === 0} />
    </section>
  )
}

function ResearchSubmission({ attempt, canSend }: { readonly attempt: QuizAttempt; readonly canSend: boolean }) {
  const { t, i18n } = useTranslation('home')
  const [country, setCountry] = useState('')
  const [birthYear, setBirthYear] = useState('')
  const [consent, setConsent] = useState(false)
  const [status, setStatus] = useState<'idle' | 'sending' | 'sent' | QuizSubmissionFailure>('idle')
  const submissionId = useRef<string | null>(null)

  async function send() {
    if (!canSend || !country || !consent || status === 'sending' || status === 'sent') return
    setStatus('sending')
    try {
      submissionId.current ??= crypto.randomUUID()
      const year = birthYear === '' ? null : Number(birthYear)
      await submitAnonymousQuiz(toAnonymousQuizSubmission(attempt, submissionId.current, country, consent, year))
      setStatus('sent')
    } catch (error) {
      setStatus(error instanceof QuizSubmissionError ? error.reason : error instanceof TypeError ? 'submitNetworkError' : 'submitFailed')
    }
  }

  return (
    <details className="rounded border border-border-subtle p-3 text-sm">
      <summary className="cursor-pointer font-medium">{t('quiz.researchTitle')}</summary>
      <div className="mt-2 flex flex-col gap-2">
        <p className="text-ink-muted">{t(attempt.phase === 'pre' ? 'quiz.researchInitial' : 'quiz.research')}</p>
        {!canSend ? <p>{t('quiz.researchIncomplete')}</p> : status === 'sent' ? (
          <p role="status">{t('quiz.submitted')}</p>
        ) : (
          <form className="flex flex-col gap-3" onSubmit={(event) => { event.preventDefault(); void send() }}>
            <label className="flex max-w-xs flex-col gap-1">
              {t('quiz.country.label')}
              <select required disabled={status === 'sending'} value={country} onChange={(event) => setCountry(event.target.value)}
                className="min-h-touch rounded border border-border-subtle bg-surface px-2"
              >
                <option value="">{t('quiz.country.choose')}</option>
                {getCountryOptions(i18n.resolvedLanguage ?? i18n.language).map(({ code, name }) => (
                  <option key={code} value={code}>{name}</option>
                ))}
              </select>
            </label>
            <label className="flex max-w-xs flex-col gap-1">
              {t('quiz.birthYear')}
              <input
                type="number"
                inputMode="numeric"
                min={MIN_BIRTH_YEAR}
                max={new Date().getUTCFullYear()}
                step={1}
                value={birthYear}
                disabled={status === 'sending'}
                onChange={(event) => setBirthYear(event.target.value)}
                className="min-h-touch rounded border border-border-subtle bg-surface px-2"
              />
            </label>
            <label className="flex min-h-touch items-start gap-2">
              <input type="checkbox" required disabled={status === 'sending'} checked={consent} onChange={(event) => setConsent(event.target.checked)} className="mt-1" />
              {t('quiz.country.consent')}
            </label>
            {status !== 'idle' && status !== 'sending' ? <p role="alert">{t(`quiz.${status}`)}</p> : null}
            <Button variant="secondary" type="submit" busy={status === 'sending'} disabled={!country || !consent || status === 'sending'} className="self-start">
              {t(status === 'sending' ? 'quiz.submitting' : 'quiz.sendResearch')}
            </Button>
          </form>
        )}
      </div>
    </details>
  )
}
