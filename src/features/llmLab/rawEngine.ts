import { DynamicCache, Tensor } from '@huggingface/transformers'
import type { AutoModelForCausalLM, AutoTokenizer, InterruptableStoppingCriteria } from '@huggingface/transformers'
import type { LlmBackend, RawLlmEngine } from './llmEngine'
import { stripControlTokens } from './models'
import { cleanTurns, REPETITION_PENALTY, TOP_K } from './generation'

const MAX_CACHED_POSITIONS = 64
/** Alternatives kept per position; callers ask for fewer (`TOP_K` by default). */
const STORED_ALTERNATIVES = 10

type Tokenizer = Awaited<ReturnType<typeof AutoTokenizer.from_pretrained>>
type CausalLm = Awaited<ReturnType<typeof AutoModelForCausalLM.from_pretrained>>

/**
 * The engine on top of an already loaded tokenizer and model. It does not depend on the
 * browser, so the worker and Node tests run exactly the same next-token and generation code.
 */
export function createRawEngine(
  backend: LlmBackend,
  tokenizer: Tokenizer,
  causalLm: CausalLm,
  stopping: InterruptableStoppingCriteria,
): RawLlmEngine {
  // One criterion for the engine's lifetime: requests are serialised, so at most one
  // generation reads it at a time, and it is reset before each one.
  const chatTemplateOptions = { add_generation_prompt: true, tokenize: false } as const

  // Every position the model has already seen keeps its key/value cache, keyed by token ids. A
  // longer text reuses the longest cached prefix, and a sibling branch reuses the common parent.
  // Tokens after the prefix go through one at a time, exactly as `generate` does, which is what
  // keeps quantized models accurate: one pass over the whole text degrades them after token 1.
  interface Position {
    readonly cache: DynamicCache
    readonly top: readonly { id: number; logprob: number }[]
  }
  const positions = new Map<string, Position>()
  const key = (ids: readonly number[]) => ids.join(',')

  const tensor = (values: readonly number[]) =>
    new Tensor('int64', BigInt64Array.from(values.map(BigInt)), [1, values.length])

  function topLogprobs(logits: { dims: number[]; data: ArrayLike<number> }) {
    const vocabularySize = logits.dims[2] ?? 0
    const offset = ((logits.dims[1] ?? 1) - 1) * vocabularySize
    const data = logits.data
    let max = -Infinity
    for (let i = 0; i < vocabularySize; i++) {
      const value = data[offset + i] ?? -Infinity
      if (value > max) max = value
    }
    let sum = 0
    const best: { id: number; value: number }[] = []
    for (let i = 0; i < vocabularySize; i++) {
      const value = data[offset + i] ?? -Infinity
      sum += Math.exp(value - max)
      if (best.length < STORED_ALTERNATIVES || value > (best[best.length - 1]?.value ?? -Infinity)) {
        best.push({ id: i, value })
        best.sort((a, b) => b.value - a.value)
        if (best.length > STORED_ALTERNATIVES) best.pop()
      }
    }
    const logSum = Math.log(sum)
    return best.map(({ id, value }) => ({ id, logprob: value - max - logSum }))
  }

  async function run(newIds: readonly number[], length: number, parent?: Position): Promise<Position> {
    const output = (await causalLm.forward({
      input_ids: tensor(newIds),
      attention_mask: tensor(new Array<number>(length).fill(1)),
      ...(parent ? { past_key_values: parent.cache } : {}),
    })) as unknown as { logits: { dims: number[]; data: ArrayLike<number>; dispose(): void } } & Record<string, unknown>
    const entries: Record<string, never> = Object.create(null) as Record<string, never>
    for (const name of Object.keys(output)) {
      if (name.startsWith('present')) entries[name.replace('present', 'past_key_values')] = output[name] as never
    }
    const top = topLogprobs(output.logits)
    output.logits.dispose()
    return { cache: new DynamicCache(entries), top }
  }

  async function advanceTo(ids: readonly number[]): Promise<Position> {
    const exact = positions.get(key(ids))
    if (exact) {
      positions.delete(key(ids))
      positions.set(key(ids), exact)
      return exact
    }
    let start = ids.length - 1
    while (start > 0 && !positions.has(key(ids.slice(0, start)))) start -= 1
    let current = start > 0 ? positions.get(key(ids.slice(0, start))) : undefined
    if (!current) {
      current = await run(ids, ids.length)
      positions.set(key(ids), current)
      await evict()
      return current
    }
    for (let length = start + 1; length <= ids.length; length++) {
      current = await run([ids[length - 1]!], length, current)
      positions.set(key(ids.slice(0, length)), current)
    }
    await evict()
    return current
  }

  function encode(text: string, addSpecialTokens: boolean): number[] {
    const encoded = tokenizer(text, { add_special_tokens: addSpecialTokens }) as {
      input_ids: { tolist(): (number | bigint)[][] }
    }
    return (encoded.input_ids.tolist()[0] ?? []).map(Number)
  }

  async function alternativesFor(ids: readonly number[], limit = TOP_K) {
    const { top } = await advanceTo(ids)
    return top.slice(0, Math.min(limit, STORED_ALTERNATIVES)).map(({ id, logprob }) => ({
      id,
      token: tokenizer.decode([id], { clean_up_tokenization_spaces: false }),
      logprob,
    }))
  }

  async function evict() {
    while (positions.size > MAX_CACHED_POSITIONS) {
      const oldest = positions.keys().next().value as string
      await positions.get(oldest)?.cache.dispose()
      positions.delete(oldest)
    }
  }

  return {
    backend,
    async nextTokenAlternatives(userMessage, assistantPrefix = '') {
      const prompt = tokenizer.apply_chat_template(
        [{ role: 'user', content: stripControlTokens(userMessage) }],
        chatTemplateOptions,
      )
      return alternativesFor(encode(`${prompt}${assistantPrefix}`, false))
    },
    // Special tokens on: Llama and Gemma expect their BOS token at the start; Qwen has none.
    nextTokens(text, continuation, limit) {
      return alternativesFor([...encode(text, true), ...continuation], limit)
    },
    // Without special tokens: the learner sees their own text split up, not the BOS marker.
    tokenize(text) {
      return Promise.resolve(
        encode(text, false).map(id => ({
          id,
          token: tokenizer.decode([id], { clean_up_tokenization_spaces: false }),
        })),
      )
    },
    async generate(messages, maxTokens, options) {
      const temperature = options?.temperature ?? 0
      const prompt = tokenizer.apply_chat_template(
        cleanTurns(messages),
        chatTemplateOptions,
      )
      const inputs = tokenizer(prompt, { add_special_tokens: false }) as {
        input_ids: { dims: number[] }
      }
      const promptLength = inputs.input_ids.dims[1] ?? 0
      stopping.reset()
      const output = (await causalLm.generate({
        ...inputs,
        max_new_tokens: maxTokens,
        do_sample: temperature > 0,
        ...(temperature > 0 ? { temperature } : {}),
        repetition_penalty: REPETITION_PENALTY,
        stopping_criteria: stopping,
      })) as unknown as {
        tolist(): (number | bigint)[][]
      }
      const generated = (output.tolist()[0] ?? []).slice(promptLength).map(Number)
      return tokenizer.decode(generated, { skip_special_tokens: true }).trim()
    },
    interrupt() {
      stopping.interrupt()
    },
    async unload() {
      for (const { cache } of positions.values()) await cache.dispose()
      positions.clear()
      await causalLm.dispose()
    },
  }
}
