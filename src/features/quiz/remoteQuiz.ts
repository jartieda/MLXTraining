import type { LlmExperiment, LlmMissionProgress } from '../llmLab/compare/experimentStore'
import type { ProjectCardFields } from '../llmLab/missions/missions'
import type { QuizCloudSubmission } from './quiz'

declare global {
  interface Window {
    __MLX_CONFIG__?: { questionnaireApiUrl?: string }
  }
}

export type QuizSubmissionFailure =
  | 'submitNotConfigured'
  | 'submitInvalid'
  | 'submitOrigin'
  | 'submitStorageUnavailable'
  | 'submitNetworkError'
  | 'submitFailed'

export interface ProjectCloudSubmission {
  readonly id: string
  readonly consentGiven: true
  readonly consentVersion: string
  /** Deliberately excludes `personalData`: that new answer stays local by design. */
  readonly projectCard: Omit<ProjectCardFields, 'personalData'>
  readonly missionProgress: Readonly<Record<string, LlmMissionProgress>>
  readonly experiments: readonly ProjectCloudExperiment[]
}

export type ProjectCloudExperiment = Pick<
  LlmExperiment,
  'id' | 'presetId' | 'modelName' | 'bet' | 'band' | 'summary' | 'createdAt'
>

export class QuizSubmissionError extends Error {
  readonly reason: QuizSubmissionFailure

  constructor(reason: QuizSubmissionFailure) {
    super(reason)
    this.name = 'QuizSubmissionError'
    this.reason = reason
  }
}

async function postSubmission(path: string, submission: QuizCloudSubmission | ProjectCloudSubmission): Promise<void> {
  const configuredUrl = window.__MLX_CONFIG__?.questionnaireApiUrl ?? ''
  const baseUrl = configuredUrl.replace(/\/+$/, '')
  if (!baseUrl) {
    throw new QuizSubmissionError('submitNotConfigured')
  }

  let response: Response
  try {
    response = await fetch(`${baseUrl}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(submission),
    })
  } catch {
    throw new QuizSubmissionError('submitNetworkError')
  }

  if (response.ok) return
  if (response.status === 400 || response.status === 413 || response.status === 415) {
    throw new QuizSubmissionError('submitInvalid')
  }
  if (response.status === 403) throw new QuizSubmissionError('submitOrigin')
  if (response.status === 503) throw new QuizSubmissionError('submitStorageUnavailable')
  throw new QuizSubmissionError('submitFailed')
}

export function submitQuizToCloud(submission: QuizCloudSubmission): Promise<void> {
  return postSubmission('/api/quiz-submissions', submission)
}

export function submitProjectToCloud(submission: ProjectCloudSubmission): Promise<void> {
  return postSubmission('/api/project-submissions', submission)
}
