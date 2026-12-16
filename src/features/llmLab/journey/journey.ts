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

export interface SamplingSettings {
  readonly temperature: number
  readonly topK: number
  readonly topP: number
}

export type SampledToken = ScoredToken & {
  /** Chance of being drawn after the filters; 0 when a filter discards the token. */
  readonly chance: number
}

/**
 * Temperature, then Top-K, then Top-P, over the listed options only (most likely first).
 * `probability ** (1 / T)`, renormalised, equals a softmax of the logits divided by T.
 * The tokens outside the list are left out, so this is an approximation of what the model
 * would do over its whole vocabulary; the interface says so.
 */
export function applySampling(options: readonly ScoredToken[], settings: SamplingSettings): readonly SampledToken[] {
  const sorted = [...options].sort((a, b) => b.probability - a.probability)
  const best = sorted[0]?.probability ?? 0
  // Divided by the best one first, so a low temperature cannot underflow everything to 0.
  const weights = sorted.map(option => (best > 0 ? (option.probability / best) ** (1 / settings.temperature) : 0))
  const total = weights.reduce((sum, weight) => sum + weight, 0)
  let cumulative = 0
  const kept = weights.map((weight, position) => {
    const keep = position < settings.topK && cumulative < settings.topP
    cumulative += total > 0 ? weight / total : 0
    return keep ? weight : 0
  })
  const keptTotal = kept.reduce((sum, weight) => sum + weight, 0)
  return sorted.map((option, position) => ({
    ...option,
    chance: keptTotal > 0 ? (kept[position] ?? 0) / keptTotal : 0,
  }))
}

/** The token a random number in [0, 1) lands on. */
export function drawToken(sampled: readonly SampledToken[], random: number): SampledToken | undefined {
  let cumulative = 0
  for (const token of sampled) {
    cumulative += token.chance
    if (token.chance > 0 && random < cumulative) return token
  }
  // Rounding can leave the sum a hair under 1.
  return [...sampled].reverse().find(token => token.chance > 0)
}
