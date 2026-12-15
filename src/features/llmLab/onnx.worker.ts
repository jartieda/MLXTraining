import type { LlmBackend, RawLlmEngine } from './llmEngine'
import type { OnnxRequest } from './onnxWorkerEngine'
import { LAB_MODELS, type LabModelId } from './models'
import { createRawEngine } from './rawEngine'

let engine: RawLlmEngine | undefined
self.onmessage = async ({ data }: MessageEvent<OnnxRequest>) => {
  let loadingLocal = false
  try {
    if (data.type === 'interrupt') {
      engine?.interrupt()
      return
    }
    if (data.type === 'load') {
      engine = await createOnnxEngine(
        data.model,
        data.backend,
        data.bypassCache,
        progress => self.postMessage({ progress }),
        local => { loadingLocal = local },
      )
      self.postMessage({ result: undefined })
      return
    }
    if (!engine) throw new Error('ONNX model unavailable')
    const result = data.type === 'generate'
      ? await engine.generate(...data.args)
      : data.type === 'rawTokens'
        ? await engine.nextTokens(...data.args)
        : data.type === 'tokenize'
          ? await engine.tokenize(...data.args)
          : await engine.nextTokenAlternatives(...data.args)
    self.postMessage({ result })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    const retryable = data.type === 'load' && (loadingLocal || /fetch|network|cache|HTTP status|quota/i.test(message))
    self.postMessage({ error: message, retryable })
  }
}

async function createOnnxEngine(
  model: LabModelId,
  backend: LlmBackend,
  bypassCache: boolean,
  onProgress: (progress: number) => void,
  onSource: (local: boolean) => void,
): Promise<RawLlmEngine> {
  const { AutoTokenizer, AutoModelForCausalLM, InterruptableStoppingCriteria, env } = await import(
    '@huggingface/transformers'
  )

  // The ONNX Runtime WebAssembly files are served from this origin. The default is a CDN,
  // which the Content-Security-Policy (`script-src 'self'`) would block.
  const { repo: modelId, dtype } = LAB_MODELS[model]
  const gpu = backend === 'gpu'
  const modelPath = new URL(`${import.meta.env.BASE_URL}models/`, self.location.origin).pathname
  const mirror = (import.meta.env.VITE_LLM_MODEL_BASE_URL as string | undefined)?.trim()
  const modelBase = mirror ? `${mirror.replace(/\/+$/, '')}/` : modelPath
  const marker = bypassCache ? null : await fetch(`${modelBase}${modelId}/ready.json`, {
    cache: 'no-cache',
    signal: AbortSignal.timeout?.(5_000),
  }).catch(() => null)
  // Static SPA hosts may serve index.html with status 200 for missing files.
  const local = marker?.ok === true && marker.headers.get('content-type')?.includes('application/json') === true
  onSource(local)
  env.localModelPath = modelPath
  env.allowLocalModels = local && !mirror
  env.allowRemoteModels = !env.allowLocalModels
  if (local && mirror) {
    env.remoteHost = modelBase
    env.remotePathTemplate = '{model}/'
  }
  if (local || bypassCache) env.useBrowserCache = false
  if (bypassCache) {
    // Bypass cached Hub redirects as well as the model cache. A cached redirect
    // may point to an expired signed URL for a weights file.
    const attempt = String(Date.now())
    env.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : input, self.location.href)
      if (url.hostname === 'huggingface.co' && url.pathname.includes('/resolve/')) {
        url.searchParams.set('download', 'true')
        url.searchParams.set('_retry', attempt)
        return fetch(url, { ...init, cache: 'reload' })
      }
      return fetch(input, init)
    }
  }
  env.useWasmCache = false
  const onnx = env.backends.onnx as { wasm?: { wasmPaths?: unknown; numThreads?: number } }
  if (onnx.wasm) {
    // This worker already keeps inference off the UI thread. A single WASM thread
    // also works on hosts without cross-origin isolation.
    if (!gpu && !self.crossOriginIsolated) onnx.wasm.numThreads = 1
    onnx.wasm.wasmPaths = gpu ? {
      mjs: new URL('../../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.mjs', import.meta.url).href,
      wasm: new URL('../../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.wasm', import.meta.url).href,
    } : {
      mjs: new URL(
        '../../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.mjs',
        import.meta.url,
      ).href,
      wasm: new URL(
        '../../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm',
        import.meta.url,
      ).href,
    }
  }

  const files = new Map<string, { loaded: number; total: number }>()
  const progressCallback = (info: { status?: string; file?: string; loaded?: number; total?: number }) => {
    if (info.status !== 'progress' || !info.file || !info.total) return
    files.set(info.file, { loaded: info.loaded ?? 0, total: info.total })
    let loaded = 0
    let total = 0
    for (const file of files.values()) {
      loaded += file.loaded
      total += file.total
    }
    onProgress(total > 0 ? loaded / total : 0)
  }

  const tokenizer = await AutoTokenizer.from_pretrained(modelId, { progress_callback: progressCallback })
  const causalLm = await AutoModelForCausalLM.from_pretrained(modelId, {
    dtype,
    device: gpu ? 'webgpu' : 'wasm',
    progress_callback: progressCallback,
  })
  onProgress(1)

  return createRawEngine(backend, tokenizer, causalLm, new InterruptableStoppingCriteria())
}
