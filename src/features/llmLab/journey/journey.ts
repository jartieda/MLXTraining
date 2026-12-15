import type { ModelTokenAlternative } from '../wordCompletion'

export interface ScoredToken {
  readonly id: number
  readonly token: string
  readonly probability: number
}

export interface TokenPrediction {
  readonly options: readonly ScoredToken[]
  /** Probability left for every token that is not listed. */
  readonly rest: number
}

/**
 * The engine's log-probabilities are over the whole vocabulary, so the listed options add up
 * to less than 1; the remainder is real mass the model gives to all the other tokens.
 */
export function toPrediction(alternatives: readonly ModelTokenAlternative[]): TokenPrediction {
  const options = alternatives
    .filter((alternative): alternative is ModelTokenAlternative & { id: number } => alternative.id !== undefined)
    .map(({ id, token, logprob }) => ({ id, token, probability: Math.exp(logprob) }))
  const listed = options.reduce((sum, option) => sum + option.probability, 0)
  return { options, rest: Math.max(0, 1 - listed) }
}

/** Makes spaces and line breaks visible, so " Paris" and "Paris" do not look the same. */
export function visibleToken(token: string): string {
  return token.replaceAll(' ', '·').replaceAll('\n', '↵').replaceAll('\t', '→')
}
