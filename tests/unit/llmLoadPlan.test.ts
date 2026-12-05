import { describe, expect, it } from 'vitest'
import { isConstrainedDevice, loadFirstAvailable, planAttempts, type LoadAttempt } from '@/features/llmLab/loadPlan'

const names = (attempts: readonly LoadAttempt[]) => attempts.map((a) => `${a.model}:${a.backend}`)

describe('device detection', () => {
  const desktop = 'Mozilla/5.0 (X11; Linux x86_64) Chrome/130 Safari/537.36'
  const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Version/18 Safari/605.1.15'

  it.each([
    ['desktop', { userAgent: desktop, deviceMemory: 8 }, false],
    ['Mac', { userAgent: mac, maxTouchPoints: 0 }, false],
    ['iPad in desktop mode', { userAgent: mac, maxTouchPoints: 5 }, true],
    ['iPhone', { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)' }, true],
    ['Android', { userAgent: 'Mozilla/5.0 (Linux; Android 14) Chrome/130' }, true],
    ['low-memory computer', { userAgent: desktop, deviceMemory: 4 }, true],
  ])('%s', (_name, hints, expected) => {
    expect(isConstrainedDevice(hints)).toBe(expected)
  })
})

describe('load plan', () => {
  it('tries the chosen model on the GPU, then on the CPU, then Qwen', () => {
    expect(names(planAttempts('llama', { webGpuProblem: null, constrained: false }))).toEqual([
      'llama:gpu', 'llama:cpu', 'qwen:cpu',
    ])
  })

  it('skips the GPU without WebGPU', () => {
    expect(names(planAttempts('gemma', { webGpuProblem: 'unsupported', constrained: false }))).toEqual([
      'gemma:cpu', 'qwen:cpu',
    ])
  })

  it('does not try a heavy model on the CPU of a constrained device', () => {
    expect(names(planAttempts('gemma', { webGpuProblem: null, constrained: true }))).toEqual([
      'gemma:gpu', 'qwen:cpu',
    ])
    expect(names(planAttempts('qwen', { webGpuProblem: 'noAdapter', constrained: true }))).toEqual(['qwen:cpu'])
  })
})

describe('loading with fallback', () => {
  const plan = planAttempts('llama', { webGpuProblem: null, constrained: false })
  const accept = { isActive: () => true, confirm: () => Promise.resolve(true) }

  it('stops at the first attempt that loads', async () => {
    const loaded = await loadFirstAvailable(plan, {
      ...accept,
      create: (a) => (a.backend === 'gpu' ? Promise.reject(new Error('gpu')) : Promise.resolve('ok')),
    })
    expect(loaded).toEqual({ engine: 'ok', attempt: { model: 'llama', backend: 'cpu' } })
  })

  it('downloads nothing that the learner has not accepted', async () => {
    let created = 0
    const loaded = await loadFirstAvailable(plan, {
      ...accept,
      confirm: () => Promise.resolve(false),
      create: () => Promise.resolve(++created),
    })
    expect(loaded).toBeNull()
    expect(created).toBe(0)
  })

  it('rejects with the last error when everything fails', async () => {
    await expect(
      loadFirstAvailable(plan, { ...accept, create: (a) => Promise.reject(new Error(`${a.model}:${a.backend}`)) }),
    ).rejects.toThrow('qwen:cpu')
  })
})
