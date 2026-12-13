export type BenchDevice = 'webgpu' | 'wasm'

export interface BenchRequest {
  readonly repo: string
  readonly dtype: string
  readonly device: BenchDevice
  readonly prompt: string
  readonly maxTokens: number
  /** Read the weights from this server's `/models/` instead of the Hugging Face Hub. */
  readonly local: boolean
}

export interface BenchResult {
  readonly loadMs: number
  /** Time to the first token of the warm-up run: includes shader/graph compilation. */
  readonly warmupMs: number
  /** Time to the first token of the measured run: the prompt is processed. */
  readonly firstTokenMs: number
  readonly promptTokens: number
  readonly newTokens: number
  readonly tokensPerSecond: number
  readonly threads: number | null
  readonly sample: string
}

export type BenchReply =
  | { readonly progress: number }
  | { readonly result: BenchResult }
  | { readonly error: string }

const post = (reply: BenchReply) => self.postMessage(reply)

self.onmessage = async ({ data }: MessageEvent<BenchRequest>) => {
  try {
    post({ result: await run(data) })
  } catch (error) {
    post({ error: error instanceof Error ? error.message : String(error) })
  }
}

async function run({ repo, dtype, device, prompt, maxTokens, local }: BenchRequest): Promise<BenchResult> {
  const { AutoTokenizer, AutoModelForCausalLM, TextStreamer, env } = await import('@huggingface/transformers')
  env.localModelPath = new URL(`${import.meta.env.BASE_URL}models/`, self.location.origin).pathname
  env.allowLocalModels = local
  env.allowRemoteModels = !local
  env.useBrowserCache = true
  env.useWasmCache = false

  const gpu = device === 'webgpu'
  const onnx = env.backends.onnx as { wasm?: { wasmPaths?: unknown; numThreads?: number } }
  let threads: number | null = null
  if (onnx.wasm) {
    if (!gpu && !self.crossOriginIsolated) onnx.wasm.numThreads = 1
    threads = onnx.wasm.numThreads ?? null
    onnx.wasm.wasmPaths = gpu
      ? {
          mjs: new URL('../../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.mjs', import.meta.url).href,
          wasm: new URL('../../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.wasm', import.meta.url).href,
        }
      : {
          mjs: new URL('../../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.mjs', import.meta.url).href,
          wasm: new URL('../../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm', import.meta.url).href,
        }
  }

  const files = new Map<string, { loaded: number; total: number }>()
  const progress_callback = (info: { status?: string; file?: string; loaded?: number; total?: number }) => {
    if (info.status !== 'progress' || !info.file || !info.total) return
    files.set(info.file, { loaded: info.loaded ?? 0, total: info.total })
    let loaded = 0
    let total = 0
    for (const file of files.values()) {
      loaded += file.loaded
      total += file.total
    }
    post({ progress: total > 0 ? loaded / total : 0 })
  }

  const loadStart = performance.now()
  const tokenizer = await AutoTokenizer.from_pretrained(repo, { progress_callback })
  const model = await AutoModelForCausalLM.from_pretrained(repo, {
    dtype: dtype as 'fp32',
    device,
    progress_callback,
  })
  const loadMs = performance.now() - loadStart

  try {
    const text = tokenizer.apply_chat_template([{ role: 'user', content: prompt }], {
      add_generation_prompt: true,
      tokenize: false,
    })
    const inputs = tokenizer(text, { add_special_tokens: false }) as { input_ids: { dims: number[] } }
    const promptTokens = inputs.input_ids.dims[1] ?? 0

    const generate = async (tokens: number) => {
      const start = performance.now()
      let first = 0
      let count = 0
      const streamer = new TextStreamer(tokenizer, {
        skip_prompt: true,
        skip_special_tokens: true,
        callback_function: () => undefined,
        token_callback_function: () => {
          count += 1
          if (count === 1) first = performance.now()
        },
      })
      const output = (await model.generate({
        ...inputs,
        max_new_tokens: tokens,
        do_sample: false,
        streamer,
      })) as unknown as { tolist(): (number | bigint)[][] }
      const end = performance.now()
      const generated = (output.tolist()[0] ?? []).slice(promptTokens).map(Number)
      return { start, first: first || end, end, count, generated }
    }

    const warmup = await generate(2)
    const run = await generate(maxTokens)
    const decodeMs = run.end - run.first
    return {
      loadMs,
      warmupMs: warmup.first - warmup.start,
      firstTokenMs: run.first - run.start,
      promptTokens,
      newTokens: run.count,
      tokensPerSecond: run.count > 1 && decodeMs > 0 ? ((run.count - 1) / decodeMs) * 1000 : 0,
      threads,
      sample: tokenizer.decode(run.generated, { skip_special_tokens: true }).trim().slice(0, 120),
    }
  } finally {
    await (model as unknown as { dispose(): Promise<void> }).dispose().catch(() => undefined)
  }
}
