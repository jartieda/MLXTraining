import { describe, expect, it } from 'vitest'
import { applySampling, drawToken, toPrediction, visibleToken } from '@/features/llmLab/journey/journey'

describe('toPrediction', () => {
  it('turns log-probabilities into probabilities and keeps the unlisted remainder', () => {
    const { options, rest } = toPrediction([
      { id: 1, token: ' Paris', logprob: Math.log(0.6) },
      { id: 2, token: ' Lyon', logprob: Math.log(0.1) },
    ])
    expect(options.map(option => option.token)).toEqual([' Paris', ' Lyon'])
    expect(options[0]?.probability).toBeCloseTo(0.6)
    expect(rest).toBeCloseTo(0.3)
  })

  it('drops alternatives without an id, because they cannot be continued', () => {
    const { options } = toPrediction([{ token: 'x', logprob: Math.log(0.5) }])
    expect(options).toEqual([])
  })

  it('never reports a negative remainder', () => {
    expect(toPrediction([{ id: 1, token: 'a', logprob: 0.0001 }]).rest).toBe(0)
  })
})

describe('visibleToken', () => {
  it('shows spaces and line breaks', () => {
    expect(visibleToken(' de la\n')).toBe('·de·la↵')
  })
})

describe('applySampling', () => {
  const options = [
    { id: 1, token: 'a', probability: 0.4 },
    { id: 2, token: 'b', probability: 0.2 },
    { id: 3, token: 'c', probability: 0.2 },
  ]
  const chances = (temperature: number, topK: number, topP: number) =>
    applySampling(options, { temperature, topK, topP }).map(token => token.chance)

  it('renormalises over the listed options', () => {
    expect(chances(1, 3, 1)).toEqual([0.5, 0.25, 0.25])
  })

  it('sharpens at low temperature and flattens at high temperature', () => {
    expect(chances(0.5, 3, 1)[0]).toBeCloseTo(4 / 6)
    expect(chances(2, 3, 1)[0]).toBeLessThan(0.5)
  })

  it('keeps only the Top-K tokens', () => {
    expect(chances(1, 1, 1)).toEqual([1, 0, 0])
  })

  it('keeps the smallest prefix that reaches Top-P', () => {
    const [a, b, c] = chances(1, 3, 0.6)
    expect(a).toBeCloseTo(2 / 3)
    expect(b).toBeCloseTo(1 / 3)
    expect(c).toBe(0)
  })

  it('draws by cumulative chance and never a discarded token', () => {
    const sampled = applySampling(options, { temperature: 1, topK: 2, topP: 1 })
    expect(drawToken(sampled, 0)?.token).toBe('a')
    expect(drawToken(sampled, 0.9)?.token).toBe('b')
    expect(drawToken(sampled, 1)?.token).toBe('b')
  })
})
