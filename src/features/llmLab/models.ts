export type LabModelId = 'gemma' | 'llama' | 'qwen'

export interface LabModel {
  readonly repo: string
  /**
   * One weight type per model, used on both the GPU and the CPU. It is constrained by the
   * CPU: the onnxruntime-web WebAssembly backend does not implement `GatherBlockQuantized`,
   * which Gemma's q4, q4f16 and q8 builds use, so Gemma runs in full precision.
   */
  readonly dtype: 'fp32' | 'q8'
  readonly displayName: string
  /** Approximate size of the weights and tokenizer, shown before downloading. */
  readonly downloadMb: number
  /** Too big to try on the CPU of a phone or a low-memory device. */
  readonly heavyOnCpu: boolean
}

export const LAB_MODELS: Record<LabModelId, LabModel> = {
  gemma: {
    repo: 'onnx-community/gemma-3-270m-it-ONNX',
    dtype: 'fp32',
    displayName: 'Gemma 3 · 270M',
    downloadMb: 1165,
    heavyOnCpu: true,
  },
  llama: {
    repo: 'onnx-community/Llama-3.2-1B-Instruct-ONNX',
    dtype: 'q8',
    displayName: 'Llama 3.2 · 1B',
    downloadMb: 1248,
    heavyOnCpu: true,
  },
  qwen: {
    repo: 'onnx-community/Qwen2.5-0.5B-Instruct',
    dtype: 'q8',
    displayName: 'Qwen 2.5 · 0.5B',
    downloadMb: 519,
    heavyOnCpu: false,
  },
}

/** The smallest download, and the last resort when anything else fails to load. */
export const FALLBACK_MODEL: LabModelId = 'qwen'

/**
 * Control tokens of the three chat templates. A learner who types one of them would
 * otherwise close the user turn and write into the assistant's, so they are removed
 * from anything she writes before it reaches a template or a tokenizer.
 */
const CONTROL_TOKEN = /<\|[^|<>\s]{1,40}\|>|<(?:\|(?:turn|channel|tool(?:_call|_response)?|image|audio)|(?:turn|channel|tool(?:_call|_response)?|image|audio)\|)>|<\/?(?:bos|eos|pad|s|start_of_turn|end_of_turn)>/giu

export function stripControlTokens(text: string): string {
  return text.replace(CONTROL_TOKEN, '')
}
