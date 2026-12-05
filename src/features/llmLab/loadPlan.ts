import { findWebGpuProblem, type LlmBackend, type WebGpuProblem } from './llmEngine'
import { FALLBACK_MODEL, LAB_MODELS, type LabModelId } from './models'

export interface DeviceProfile {
  readonly webGpuProblem: WebGpuProblem | null
  /** A phone, a tablet or a low-memory device: ask before downloading, skip heavy CPU loads. */
  readonly constrained: boolean
}

export interface LoadAttempt {
  readonly model: LabModelId
  readonly backend: LlmBackend
}

export interface DeviceHints {
  readonly userAgent: string
  readonly maxTouchPoints?: number
  /** Gigabytes, rounded and capped by the browser. Only Chromium reports it. */
  readonly deviceMemory?: number
  readonly userAgentData?: { readonly mobile?: boolean }
}

const LOW_MEMORY_GB = 4

export function isConstrainedDevice(hints: DeviceHints): boolean {
  return (
    hints.userAgentData?.mobile === true ||
    /Android|iPhone|iPad|iPod|Mobile/i.test(hints.userAgent) ||
    // An iPad asking for the desktop site calls itself a Mac, but it has a touch screen.
    (/Macintosh/.test(hints.userAgent) && (hints.maxTouchPoints ?? 0) > 1) ||
    (hints.deviceMemory !== undefined && hints.deviceMemory <= LOW_MEMORY_GB)
  )
}

export async function detectDeviceProfile(): Promise<DeviceProfile> {
  return {
    webGpuProblem: await findWebGpuProblem(),
    constrained: isConstrainedDevice(navigator),
  }
}

/** The loads to try, in order: chosen model on the GPU, the same on the CPU, the smallest. */
export function planAttempts(model: LabModelId, profile: DeviceProfile): readonly LoadAttempt[] {
  const attempts: LoadAttempt[] = []
  if (!profile.webGpuProblem) attempts.push({ model, backend: 'gpu' })
  if (!(profile.constrained && LAB_MODELS[model].heavyOnCpu)) attempts.push({ model, backend: 'cpu' })
  if (model !== FALLBACK_MODEL) attempts.push({ model: FALLBACK_MODEL, backend: 'cpu' })
  return attempts
}

export interface LoadSteps<T> {
  /** Resolves `false` if the learner does not (or can no longer) accept the download. */
  confirm(attempt: LoadAttempt): Promise<boolean>
  create(attempt: LoadAttempt): Promise<T>
  isActive(): boolean
  onFailure?(attempt: LoadAttempt, error: unknown): void
}

/**
 * Try each attempt until one loads. Returns `null` when the request was abandoned, and
 * rejects with the last error when nothing could be loaded.
 */
export async function loadFirstAvailable<T>(
  attempts: readonly LoadAttempt[],
  steps: LoadSteps<T>,
): Promise<{ readonly engine: T; readonly attempt: LoadAttempt } | null> {
  let lastError: unknown = new Error('No way to load this model on this device')
  for (const attempt of attempts) {
    if (!steps.isActive() || !(await steps.confirm(attempt)) || !steps.isActive()) return null
    try {
      return { engine: await steps.create(attempt), attempt }
    } catch (error) {
      lastError = error
      steps.onFailure?.(attempt, error)
    }
  }
  throw lastError
}
