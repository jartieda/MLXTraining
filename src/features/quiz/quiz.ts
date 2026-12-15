/**
 * The initial quiz saves self-assessment ratings; the final quiz repeats them
 * and gives feedback on the lesson questions.
 * The optional cloud submission includes the full attempt only after explicit consent.
 *
 * Bump QUIZ_VERSION whenever an item, an option or the correct answer changes, so attempts
 * from different versions are never pooled by mistake.
 */

export const QUIZ_VERSION = '2026-12-v7'
export const MIN_BIRTH_YEAR = 1900
export const CONSENT_VERSION = 'questionnaire-consent-v1'

export const OPTION_IDS = ['a', 'b', 'c', 'd'] as const
export type OptionId = (typeof OPTION_IDS)[number]
/** «No lo sé» is offered on every item so a guess is not counted as knowledge. */
export const IDK = 'idk'
export type Choice = OptionId | typeof IDK
export type QuizType = 'basic' | 'advanced'
export type ConfidenceRating = 1 | 2 | 3

export interface QuizItem {
  readonly id: string
  readonly correct: OptionId
  /** What the item measures, for the analysis. */
  readonly topic: 'xai' | 'cv' | 'bias' | 'llm'
}

const LEGACY_QUIZ_ITEMS: readonly QuizItem[] = [
  { id: 'q1', correct: 'b', topic: 'xai' },
  { id: 'q2', correct: 'b', topic: 'cv' },
  { id: 'q3', correct: 'a', topic: 'cv' },
  { id: 'q4', correct: 'b', topic: 'bias' },
  { id: 'q5', correct: 'b', topic: 'bias' },
  { id: 'q6', correct: 'b', topic: 'bias' },
  { id: 'q7', correct: 'a', topic: 'cv' },
  { id: 'q8', correct: 'b', topic: 'llm' },
  { id: 'q9', correct: 'b', topic: 'llm' },
  { id: 'q10', correct: 'b', topic: 'llm' },
  { id: 'q11', correct: 'b', topic: 'bias' },
  { id: 'q12', correct: 'b', topic: 'xai' },
]

export const QUIZ_ITEMS: readonly QuizItem[] = LEGACY_QUIZ_ITEMS.slice(0, 10).map((item) =>
  item.id === 'q4' ? { ...item, topic: 'cv' } : item,
)

/** Balance the visible position of correct answers without changing stored answer IDs. */
export function orderedChoices(item: QuizItem, index: number): readonly Choice[] {
  const shift = (OPTION_IDS.indexOf(item.correct) - index + OPTION_IDS.length * 3) % OPTION_IDS.length
  return [...OPTION_IDS.slice(shift), ...OPTION_IDS.slice(0, shift), IDK]
}

const LEGACY_ADVANCED_QUIZ_ITEMS: readonly QuizItem[] = [
  { id: 'q1', correct: 'c', topic: 'xai' },
  { id: 'q2', correct: 'a', topic: 'cv' },
  { id: 'q3', correct: 'd', topic: 'cv' },
  { id: 'q4', correct: 'b', topic: 'xai' },
  { id: 'q5', correct: 'a', topic: 'xai' },
  { id: 'q6', correct: 'c', topic: 'cv' },
  { id: 'q7', correct: 'd', topic: 'bias' },
  { id: 'q8', correct: 'b', topic: 'bias' },
  { id: 'q9', correct: 'c', topic: 'llm' },
  { id: 'q10', correct: 'a', topic: 'llm' },
  { id: 'q11', correct: 'd', topic: 'llm' },
  { id: 'q12', correct: 'b', topic: 'xai' },
]

/** Scenario-based test using the same stable item IDs. */
export const ADVANCED_QUIZ_ITEMS: readonly QuizItem[] = LEGACY_ADVANCED_QUIZ_ITEMS.slice(0, 10)

type AdvancedOpenQuestion = 'xai' | 'bias'

/** 1–5 agreement items. `reversed` items are scored 6 − answer in the analysis. */
export const LIKERT_ITEMS: readonly { readonly id: string; readonly reversed: boolean }[] = [
  { id: 'l1', reversed: false },
  { id: 'l2', reversed: false },
  { id: 'l3', reversed: true },
  { id: 'l4', reversed: false },
]

export const LIKERT_SCALE = [1, 2, 3, 4, 5] as const

export type QuizPhase = 'pre' | 'post'

export interface QuizAttempt {
  readonly id: string
  readonly version: string
  readonly participant: string
  readonly group: string
  readonly phase: QuizPhase
  readonly quizType: QuizType
  readonly language: string
  readonly startedAt: string
  readonly finishedAt: string
  readonly answers: Readonly<Record<string, Choice | null>>
  /** Retained only to export attempts from the preceding questionnaire version. */
  readonly confidence?: Readonly<Record<string, ConfidenceRating | null>>
  readonly likert: Readonly<Record<string, number | null>>
  readonly openAnswer: string
  readonly checkIn?: Readonly<Record<string, Choice | null>>
  /** Retained only to export advanced open responses from the preceding version. */
  readonly openAnswers?: Readonly<Record<AdvancedOpenQuestion, string>>
}

export interface QuizCloudSubmission extends QuizAttempt {
  readonly language: 'en' | 'es'
  readonly countryCode: string
  readonly birthYear: number
  readonly consentGiven: true
  readonly consentVersion: string
}

export function toQuizCloudSubmission(
  attempt: QuizAttempt,
  countryCode: string,
  consentGiven: boolean,
  birthYear: number,
): QuizCloudSubmission {
  if (!consentGiven || !/^[A-Z]{2}$/.test(countryCode)) {
    throw new Error('A country and explicit consent are required to submit the quiz.')
  }

  if (!Number.isInteger(birthYear) || birthYear < MIN_BIRTH_YEAR || birthYear > new Date().getUTCFullYear()) {
    throw new Error('A valid birth year is required.')
  }

  return {
    ...attempt,
    language: attempt.language.toLowerCase().startsWith('es') ? 'es' : 'en',
    countryCode,
    birthYear,
    consentGiven: true,
    consentVersion: CONSENT_VERSION,
  }
}

export interface QuizScore {
  readonly correct: number
  readonly idk: number
  readonly blank: number
  readonly total: number
}

export function scoreAttempt(
  answers: QuizAttempt['answers'],
  quizType: QuizType = 'basic',
  version: string = QUIZ_VERSION,
): QuizScore {
  let correct = 0
  let idk = 0
  let blank = 0
  const items = version === QUIZ_VERSION || version === '2026-12-v6'
    ? quizType === 'advanced' ? ADVANCED_QUIZ_ITEMS : QUIZ_ITEMS
    : quizType === 'advanced' ? LEGACY_ADVANCED_QUIZ_ITEMS : LEGACY_QUIZ_ITEMS
  for (const item of items) {
    const answer = answers[item.id] ?? null
    if (answer === null) blank++
    else if (answer === IDK) idk++
    else if (answer === item.correct) correct++
  }
  return { correct, idk, blank, total: items.length }
}

/** A participant code: letters, digits and dashes only, so no name slips in by accident. */
export function normalizeCode(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, '')
    .slice(0, 20)
}

// ── Storage on this device ─────────────────────────────────────────────────

const KEY = 'ml4g.quizAttempts'

export function loadAttempts(): QuizAttempt[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) ?? '[]') as unknown
    return Array.isArray(parsed) ? (parsed as QuizAttempt[]) : []
  } catch {
    return []
  }
}

export function saveAttempt(attempt: QuizAttempt): void {
  localStorage.setItem(KEY, JSON.stringify([...loadAttempts(), attempt]))
}

export function downloadText(content: string, fileName: string, type: string): void {
  // A BOM so spreadsheet programs open accents correctly.
  const blob = new Blob([type.startsWith('text/csv') ? '﻿' + content : content], { type })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  link.click()
  URL.revokeObjectURL(url)
}
