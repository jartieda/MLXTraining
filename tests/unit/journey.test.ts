import { describe, expect, it } from 'vitest'
import { toPrediction, visibleToken } from '@/features/llmLab/journey/journey'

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
