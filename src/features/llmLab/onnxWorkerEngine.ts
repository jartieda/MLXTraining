import type { LlmBackend, RawLlmEngine } from './llmEngine'
import type { LabModelId } from './models'

export type OnnxRequest =
  | { type: 'load'; model: LabModelId; backend: LlmBackend; bypassCache: boolean }
  | { type: 'generate'; args: Parameters<RawLlmEngine['generate']> }
  | { type: 'tokens'; args: Parameters<RawLlmEngine['nextTokenAlternatives']> }
  | { type: 'rawTokens'; args: Parameters<RawLlmEngine['nextTokens']> }
  | { type: 'tokenize'; args: Parameters<RawLlmEngine['tokenize']> }
  | { type: 'interrupt' }

type OnnxReply = { progress: number } | { result: unknown } | { error: string; retryable?: boolean }

const LOAD_IDLE_TIMEOUT_MS = 90_000

class OnnxLoadError extends Error {
  readonly retryable: boolean

  constructor(message: string, retryable: boolean) {
    super(message)
    this.retryable = retryable
  }
}

export async function createOnnxWorkerEngine(
  model: LabModelId,
  backend: LlmBackend,
  onProgress: (progress: number) => void,
): Promise<RawLlmEngine> {
  try {
    return await loadWorker(model, backend, onProgress, false)
  } catch (error) {
    if (!(error instanceof OnnxLoadError && error.retryable)) throw error
    console.warn('Retrying model download without the browser cache:', error.message)
    onProgress(0)
    return loadWorker(model, backend, onProgress, true)
  }
}

async function loadWorker(
  model: LabModelId,
  backend: LlmBackend,
  onProgress: (progress: number) => void,
  bypassCache: boolean,
): Promise<RawLlmEngine> {
  const worker = new Worker(new URL('./onnx.worker.ts', import.meta.url), { type: 'module' })
  // serialize() allows one outstanding inference. Interrupt messages have no reply.
  let pending: { resolve(value: unknown): void; reject(error: Error): void } | undefined
  let closed: Error | undefined
  let loadTimer: ReturnType<typeof setTimeout> | undefined
  let loading = true

  function close(error: Error) {
    closed = error
    pending?.reject(error)
    pending = undefined
    worker.terminate()
  }

  function resetLoadTimer() {
    clearTimeout(loadTimer)
    loadTimer = setTimeout(() => close(new OnnxLoadError('The model stopped loading', true)), LOAD_IDLE_TIMEOUT_MS)
  }

  worker.onerror = event => close(new Error(event.message || 'ONNX worker failed'))
  worker.onmessageerror = () => close(new Error('Invalid ONNX worker message'))
  worker.onmessage = ({ data }: MessageEvent<OnnxReply>) => {
    if ('progress' in data) {
      if (loading) resetLoadTimer()
      onProgress(data.progress)
      return
    }
    if ('error' in data) pending?.reject(new OnnxLoadError(data.error, data.retryable === true))
    else pending?.resolve(data.result)
    pending = undefined
  }

  function request<T>(message: OnnxRequest): Promise<T> {
    if (closed) return Promise.reject(closed)
    return new Promise((resolve, reject) => {
      pending = { resolve: value => resolve(value as T), reject }
      worker.postMessage(message)
    })
  }

  try {
    resetLoadTimer()
    await request({ type: 'load', model, backend, bypassCache })
  } catch (error) {
    worker.terminate()
    throw error
  } finally {
    loading = false
    clearTimeout(loadTimer)
  }
  return {
    backend,
    generate: (...args) => request({ type: 'generate', args }),
    nextTokenAlternatives: (...args) => request({ type: 'tokens', args }),
    nextTokens: (...args) => request({ type: 'rawTokens', args }),
    tokenize: (...args) => request({ type: 'tokenize', args }),
    interrupt: () => worker.postMessage({ type: 'interrupt' }),
    unload() {
      close(new Error('ONNX model unloaded'))
      return Promise.resolve()
    },
  }
}
