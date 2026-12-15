import { createOnnxWorkerEngine } from './onnxWorkerEngine'
import type { LabModelId } from './models'
import type { ModelTokenAlternative } from './wordCompletion'

export type LlmBackend = 'gpu' | 'cpu'

/** One token of a text: its vocabulary id and the text it stands for. */
export interface TokenPiece {
  readonly id: number
  readonly token: string
}

export interface ChatTurn {
  readonly role: 'system' | 'user' | 'assistant'
  readonly content: string
}

export interface LlmGenerationOptions {
  readonly temperature?: number
}

/** What the lab needs from a model: next-token alternatives and free-text chat replies. */
export interface LlmEngine {
  readonly backend: LlmBackend
  /**
   * Next-token alternatives after `assistantPrefix`, which is the start of the assistant's reply.
   * Rejects with `LlmAbortedError` if `signal` is aborted before the request starts.
   */
  nextTokenAlternatives(
    userMessage: string,
    assistantPrefix?: string,
    signal?: AbortSignal,
  ): Promise<readonly ModelTokenAlternative[]>
  /**
   * Next-token alternatives for raw text: no chat template, the text is continued exactly as
   * written, after the token ids in `continuation` (which previous calls returned).
   */
  nextTokens(
    text: string,
    continuation: readonly number[],
    signal?: AbortSignal,
    limit?: number,
  ): Promise<readonly ModelTokenAlternative[]>
  /** The tokens the model's tokenizer splits `text` into, without special tokens. */
  tokenize(text: string, signal?: AbortSignal): Promise<readonly TokenPiece[]>
  /**
   * Generate a reply (greedy, at most `maxTokens` new tokens) for a conversation. Aborting
   * `signal` drops the request if it is still queued, or stops it mid-generation and
   * rejects with `LlmAbortedError`.
   */
  generate(
    messages: readonly ChatTurn[],
    maxTokens: number,
    signal?: AbortSignal,
    options?: LlmGenerationOptions,
  ): Promise<string>
  unload(): Promise<void>
}

/** The learner stopped a request. Not a failure: the interface says "stopped", not "error". */
export class LlmAbortedError extends Error {
  constructor() {
    super('The request was stopped')
    this.name = 'LlmAbortedError'
  }
}

/** An engine before serialisation: it can stop whatever it is generating right now. */
export interface RawLlmEngine {
  readonly backend: LlmBackend
  nextTokenAlternatives(userMessage: string, assistantPrefix?: string): Promise<readonly ModelTokenAlternative[]>
  nextTokens(text: string, continuation: readonly number[], limit?: number): Promise<readonly ModelTokenAlternative[]>
  tokenize(text: string): Promise<readonly TokenPiece[]>
  generate(messages: readonly ChatTurn[], maxTokens: number, options?: LlmGenerationOptions): Promise<string>
  /** Stop the generation in progress, if any; it then resolves early with partial text. */
  interrupt(): void
  unload(): Promise<void>
}

interface GpuNavigator {
  readonly gpu?: {
    requestAdapter(options?: { powerPreference?: 'low-power' | 'high-performance' }): Promise<unknown>
  }
}

export type WebGpuProblem = 'insecure' | 'unsupported' | 'noAdapter'

/** Returns why WebGPU cannot be used, or `null` when an adapter is available. */
export async function findWebGpuProblem(): Promise<WebGpuProblem | null> {
  const gpu = (navigator as unknown as GpuNavigator).gpu
  if (!gpu) return window.isSecureContext ? 'unsupported' : 'insecure'
  // Chrome can hide the discrete GPU from a default request when the integrated one is
  // the active display adapter, so ask explicitly for the high-performance adapter too.
  for (const options of [{ powerPreference: 'high-performance' as const }, undefined]) {
    try {
      if ((await gpu.requestAdapter(options)) != null) return null
    } catch {
      // try the next option
    }
  }
  return 'noAdapter'
}

/** The browser exposes no usable WebGPU adapter. */
export class WebGpuUnavailableError extends Error {
  readonly reason: WebGpuProblem

  constructor(reason: WebGpuProblem) {
    super(`No usable WebGPU adapter (${reason})`)
    this.name = 'WebGpuUnavailableError'
    this.reason = reason
  }
}

/** Create the engine for one load attempt. Fallbacks are decided by `loadPlan.ts`. */
export async function createLlmEngine(
  model: LabModelId,
  backend: LlmBackend,
  onProgress: (progress: number) => void,
): Promise<LlmEngine> {
  if (backend === 'gpu') {
    const problem = await findWebGpuProblem()
    if (problem) throw new WebGpuUnavailableError(problem)
  }
  return serialize(await createOnnxWorkerEngine(model, backend, onProgress))
}

/**
 * One model, one request at a time: the lab's sections share a single engine.
 *
 * A request carries its own abort signal. Aborting a queued request drops it before it
 * starts; aborting the running one interrupts the engine. The interrupt is only wired
 * while that request is the one running, because the engine's interrupt stops *whatever*
 * is generating, and one section's "Stop" must never cut off another section's answer.
 */
export function serialize(engine: RawLlmEngine): LlmEngine {
  let tail: Promise<unknown> = Promise.resolve()
  const enqueue = <T>(task: () => Promise<T>, signal?: AbortSignal): Promise<T> => {
    const guarded = async (): Promise<T> => {
      if (signal?.aborted) throw new LlmAbortedError()
      const onAbort = () => {
        engine.interrupt()
      }
      signal?.addEventListener('abort', onAbort)
      try {
        const result = await task()
        if (signal?.aborted) throw new LlmAbortedError()
        return result
      } finally {
        signal?.removeEventListener('abort', onAbort)
      }
    }
    const run = tail.then(guarded, guarded)
    tail = run.catch(() => undefined)
    return run
  }
  return {
    backend: engine.backend,
    nextTokenAlternatives: (userMessage, assistantPrefix, signal) =>
      enqueue(() => engine.nextTokenAlternatives(userMessage, assistantPrefix), signal),
    nextTokens: (text, continuation, signal, limit) =>
      enqueue(() => engine.nextTokens(text, continuation, limit), signal),
    tokenize: (text, signal) => enqueue(() => engine.tokenize(text), signal),
    generate: (messages, maxTokens, signal, options) =>
      enqueue(() => engine.generate(messages, maxTokens, options), signal),
    unload: () => engine.unload(),
  }
}
