import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/Button'
import type { BenchDevice, BenchReply, BenchRequest, BenchResult } from './bench.worker'

/**
 * Hidden page (no link points here) to compare quantizations on a given device: the same
 * prompt is run on every selected model, weight type and backend, each in a fresh worker so
 * a crash or an out-of-memory failure of one test cannot affect the next. Weights come from
 * the Hugging Face Hub and stay in the browser cache, so a second run measures no download.
 */

interface Variant {
  readonly id: string
  readonly model: string
  readonly repo: string
  readonly dtype: string
  readonly mb: number
  readonly preselected: boolean
}

const VARIANTS: readonly Variant[] = [
  v('Gemma 3 270M', 'onnx-community/gemma-3-270m-it-ONNX', 'fp32', 1140, false),
  v('Gemma 3 270M', 'onnx-community/gemma-3-270m-it-ONNX', 'fp16', 570, true),
  v('Gemma 3 270M', 'onnx-community/gemma-3-270m-it-ONNX', 'q8', 545, true),
  v('Gemma 3 270M', 'onnx-community/gemma-3-270m-it-ONNX', 'q4', 323, true),
  v('Gemma 3 270M', 'onnx-community/gemma-3-270m-it-ONNX', 'q4f16', 273, true),
  v('Qwen 2.5 0.5B', 'onnx-community/Qwen2.5-0.5B-Instruct', 'fp32', 1994, false),
  v('Qwen 2.5 0.5B', 'onnx-community/Qwen2.5-0.5B-Instruct', 'fp16', 997, true),
  v('Qwen 2.5 0.5B', 'onnx-community/Qwen2.5-0.5B-Instruct', 'q8', 512, true),
  v('Qwen 2.5 0.5B', 'onnx-community/Qwen2.5-0.5B-Instruct', 'q4', 786, true),
  v('Qwen 2.5 0.5B', 'onnx-community/Qwen2.5-0.5B-Instruct', 'q4f16', 483, true),
  v('Qwen 2.5 0.5B', 'onnx-community/Qwen2.5-0.5B-Instruct', 'bnb4', 764, false),
  v('Llama 3.2 1B', 'onnx-community/Llama-3.2-1B-Instruct-ONNX', 'fp32', 2950, false),
  v('Llama 3.2 1B', 'onnx-community/Llama-3.2-1B-Instruct-ONNX', 'fp16', 2090, false),
  v('Llama 3.2 1B', 'onnx-community/Llama-3.2-1B-Instruct-ONNX', 'q8', 1237, false),
  v('Llama 3.2 1B', 'onnx-community/Llama-3.2-1B-Instruct-ONNX', 'q4', 1693, false),
  v('Llama 3.2 1B', 'onnx-community/Llama-3.2-1B-Instruct-ONNX', 'q4f16', 1090, false),
]

function v(model: string, repo: string, dtype: string, mb: number, preselected: boolean): Variant {
  return { id: `${repo}#${dtype}`, model, repo, dtype, mb, preselected }
}

const DEVICES: readonly { readonly id: BenchDevice; readonly label: string }[] = [
  { id: 'webgpu', label: 'GPU (WebGPU)' },
  { id: 'wasm', label: 'CPU (WASM)' },
]

const PROMPT = 'Explain in two sentences why the sky is blue.'
const MAX_TOKENS = 32
const IDLE_TIMEOUT_MS = 600_000

type Status = 'pending' | 'running' | 'done' | 'error' | 'skipped'

interface Row {
  readonly key: string
  readonly variant: Variant
  readonly device: BenchDevice
  readonly status: Status
  readonly progress: number
  readonly result?: BenchResult
  readonly error?: string
}

interface DeviceInfo {
  readonly [key: string]: string | number | boolean
}

interface GpuAdapter {
  readonly info?: { readonly vendor?: string; readonly architecture?: string; readonly description?: string }
  readonly features?: { has(name: string): boolean }
}

class TimeoutError extends Error {}

function runOnce(
  request: BenchRequest,
  onProgress: (progress: number) => void,
  register: (cancel: () => void) => void,
): Promise<BenchResult> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./bench.worker.ts', import.meta.url), { type: 'module' })
    let timer: ReturnType<typeof setTimeout> | undefined
    const finish = (settle: () => void) => {
      clearTimeout(timer)
      worker.terminate()
      settle()
    }
    const arm = () => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        finish(() => { reject(new TimeoutError('No activity for 10 minutes')) })
      }, IDLE_TIMEOUT_MS)
    }
    register(() => { finish(() => { reject(new Error('Stopped')) }) })
    worker.onmessage = ({ data }: MessageEvent<BenchReply>) => {
      if ('progress' in data) {
        arm()
        onProgress(data.progress)
      } else if ('result' in data) finish(() => { resolve(data.result) })
      else finish(() => { reject(new Error(data.error)) })
    }
    worker.onerror = event => {
      finish(() => { reject(new Error(event.message || 'Worker failed (probably out of memory)')) })
    }
    arm()
    worker.postMessage(request)
  })
}

async function describeDevice(): Promise<DeviceInfo> {
  const nav = navigator as unknown as {
    readonly deviceMemory?: number
    readonly gpu?: { requestAdapter(): Promise<GpuAdapter | null> }
  }
  const info: Record<string, string | number | boolean> = {
    userAgent: navigator.userAgent,
    cores: navigator.hardwareConcurrency,
    memoryGb: nav.deviceMemory ?? 'n/a',
    secureContext: window.isSecureContext,
    crossOriginIsolated: window.crossOriginIsolated,
    webgpu: Boolean(nav.gpu),
  }
  if (nav.gpu) {
    const adapter = await nav.gpu.requestAdapter().catch(() => null)
    info.gpuAdapter = adapter !== null
    if (adapter) {
      info.gpuVendor = adapter.info?.vendor ?? 'n/a'
      info.gpuArchitecture = adapter.info?.architecture ?? 'n/a'
      info.gpuDescription = adapter.info?.description ?? 'n/a'
      info.shaderF16 = adapter.features?.has('shader-f16') ?? false
    }
  }
  return info
}

const seconds = (ms: number) => (ms / 1000).toFixed(1)

export function LlmBenchPage() {
  const [selected, setSelected] = useState<ReadonlySet<string>>(
    () => new Set(VARIANTS.filter(item => item.preselected).map(item => item.id)),
  )
  const [devices, setDevices] = useState<ReadonlySet<BenchDevice>>(() => new Set(['webgpu', 'wasm']))
  const [local, setLocal] = useState(false)
  const [rows, setRows] = useState<readonly Row[]>([])
  const [running, setRunning] = useState(false)
  const [device, setDevice] = useState<DeviceInfo | null>(null)
  const cancelRef = useRef<(() => void) | null>(null)
  const stopRef = useRef(false)

  useEffect(() => {
    const meta = document.createElement('meta')
    meta.name = 'robots'
    meta.content = 'noindex, nofollow'
    document.head.append(meta)
    void describeDevice().then(setDevice)
    return () => {
      meta.remove()
      stopRef.current = true
      cancelRef.current?.()
    }
  }, [])

  const toggle = <T,>(set: ReadonlySet<T>, value: T): Set<T> => {
    const next = new Set(set)
    if (next.has(value)) next.delete(value)
    else next.add(value)
    return next
  }

  const plan = VARIANTS.filter(item => selected.has(item.id)).flatMap(item =>
    DEVICES.filter(entry => devices.has(entry.id)).map(entry => ({ variant: item, device: entry.id })),
  )
  const totalMb = VARIANTS.filter(item => selected.has(item.id)).reduce((sum, item) => sum + item.mb, 0)

  const update = (key: string, patch: Partial<Row>) => {
    setRows(current => current.map(row => (row.key === key ? { ...row, ...patch } : row)))
  }

  async function start() {
    stopRef.current = false
    const initial: Row[] = plan.map(({ variant, device: target }) => ({
      key: `${variant.id}@${target}`,
      variant,
      device: target,
      status: 'pending',
      progress: 0,
    }))
    setRows(initial)
    setRunning(true)
    const gpuAvailable = device?.gpuAdapter === true
    for (const row of initial) {
      if (stopRef.current) break
      if (row.device === 'webgpu' && !gpuAvailable) {
        update(row.key, { status: 'skipped', error: 'WebGPU is not available' })
        continue
      }
      update(row.key, { status: 'running' })
      try {
        const result = await runOnce(
          {
            repo: row.variant.repo,
            dtype: row.variant.dtype,
            device: row.device,
            prompt: PROMPT,
            maxTokens: MAX_TOKENS,
            local,
          },
          progress => { update(row.key, { progress }) },
          cancel => { cancelRef.current = cancel },
        )
        update(row.key, { status: 'done', progress: 1, result })
      } catch (error) {
        update(row.key, { status: 'error', error: error instanceof Error ? error.message : String(error) })
      }
    }
    cancelRef.current = null
    setRunning(false)
  }

  function stop() {
    stopRef.current = true
    cancelRef.current?.()
  }

  const report = () => ({
    date: new Date().toISOString(),
    device,
    prompt: PROMPT,
    maxTokens: MAX_TOKENS,
    results: rows.map(row => ({
      model: row.variant.model,
      dtype: row.variant.dtype,
      backend: row.device,
      status: row.status,
      error: row.error,
      ...row.result,
    })),
  })

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4 p-4">
      <h1 className="font-display text-2xl">LLM quantization benchmark</h1>
      <p className="text-sm text-ink-muted">
        Runs the same prompt on every selected model, weight type and backend, one at a time, and measures load time,
        time to first token and tokens per second. Weights are downloaded from Hugging Face the first time; use
        Wi-Fi on a phone. Close other tabs for a fair result.
      </p>

      <section className="rounded-lg border border-border-subtle bg-surface p-4">
        <h2 className="font-medium">Device</h2>
        {device ? (
          <dl className="mt-2 grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[max-content_1fr]">
            {Object.entries(device).map(([name, value]) => (
              <div key={name} className="contents">
                <dt className="text-ink-muted">{name}</dt>
                <dd className="break-words">{String(value)}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="text-sm text-ink-muted">Detecting…</p>
        )}
      </section>

      <section className="rounded-lg border border-border-subtle bg-surface p-4">
        <h2 className="font-medium">Tests</h2>
        <div className="mt-2 flex flex-wrap gap-4">
          {DEVICES.map(entry => (
            <label key={entry.id} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                disabled={running}
                checked={devices.has(entry.id)}
                onChange={() => { setDevices(current => toggle(current, entry.id)) }}
              />
              {entry.label}
            </label>
          ))}
        </div>
        <div className="mt-3 grid gap-1 sm:grid-cols-2">
          {VARIANTS.map(item => (
            <label key={item.id} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                disabled={running}
                checked={selected.has(item.id)}
                onChange={() => { setSelected(current => toggle(current, item.id)) }}
              />
              {item.model} · {item.dtype} <span className="text-ink-muted">({item.mb} MB)</span>
            </label>
          ))}
        </div>
        <label className="mt-3 flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-1"
            disabled={running}
            checked={local}
            onChange={() => { setLocal(current => !current) }}
          />
          <span>
            Load from this server (<code>/models/</code>) instead of Hugging Face. Only the weight types hosted
            there will work.
          </span>
        </label>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <Button busy={running} disabled={running || plan.length === 0} onClick={() => { void start() }}>
            Run {plan.length} tests
          </Button>
          {running ? <Button variant="secondary" onClick={stop}>Stop</Button> : null}
          <span className="text-sm text-ink-muted">Download if not cached: up to {totalMb} MB</span>
        </div>
      </section>

      {rows.length > 0 ? (
        <section className="rounded-lg border border-border-subtle bg-surface p-4">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-medium">Results</h2>
            <Button
              variant="secondary"
              onClick={() => { void navigator.clipboard.writeText(JSON.stringify(report(), null, 2)) }}
            >
              Copy JSON
            </Button>
          </div>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full min-w-[40rem] text-left text-sm">
              <thead>
                <tr className="border-b border-border-subtle">
                  <th className="py-1 pr-2">Model</th>
                  <th className="pr-2">Type</th>
                  <th className="pr-2">Backend</th>
                  <th className="pr-2">Load (s)</th>
                  <th className="pr-2">Warm-up (s)</th>
                  <th className="pr-2">First token (s)</th>
                  <th className="pr-2">Tokens/s</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(row => (
                  <tr key={row.key} className="border-b border-border-subtle align-top">
                    <td className="py-1 pr-2">{row.variant.model}</td>
                    <td className="pr-2">{row.variant.dtype}</td>
                    <td className="pr-2">{row.device === 'webgpu' ? 'GPU' : 'CPU'}</td>
                    <td className="pr-2">{row.result ? seconds(row.result.loadMs) : ''}</td>
                    <td className="pr-2">{row.result ? seconds(row.result.warmupMs) : ''}</td>
                    <td className="pr-2">{row.result ? seconds(row.result.firstTokenMs) : ''}</td>
                    <td className="pr-2 font-medium">{row.result ? row.result.tokensPerSecond.toFixed(1) : ''}</td>
                    <td>
                      {row.status === 'running' ? `Running ${String(Math.round(row.progress * 100))} %` : null}
                      {row.status === 'pending' ? 'Waiting' : null}
                      {row.status === 'done' ? 'OK' : null}
                      {row.status === 'skipped' || row.status === 'error' ? (
                        <span className="text-red-700">{row.error}</span>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-xs text-ink-muted">
            Load includes the download the first time. Warm-up is the first generation (graph and shader compilation).
            Tokens/s is decode speed over {MAX_TOKENS} tokens, after the first one.
          </p>
        </section>
      ) : null}
    </div>
  )
}
