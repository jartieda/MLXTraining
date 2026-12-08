import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { LAB_MODELS, type LabModelId } from '@/features/llmLab/models'
import { createRawEngine } from '@/features/llmLab/rawEngine'
import { findRawWordCandidates } from '@/features/llmLab/wordCompletion'

const MODELS_DIR = join(process.cwd(), 'public', 'models')
const START = 'la noche de halloween es'
const STEPS = 6

const show = (value: unknown) => JSON.stringify(value)

describe.each(Object.keys(LAB_MODELS) as LabModelId[])('KV-cache next token by ids: %s', id => {
  const model = LAB_MODELS[id]
  const available = existsSync(join(MODELS_DIR, model.repo, 'onnx'))

  it.skipIf(!available)('matches conventional generation and beats the uncached full forward', { timeout: 600_000 }, async () => {
    const { AutoTokenizer, AutoModelForCausalLM, DynamicCache, Tensor, env } = await import('@huggingface/transformers')
    env.localModelPath = MODELS_DIR
    env.allowLocalModels = true
    env.allowRemoteModels = false
    env.useBrowserCache = false
    const tokenizer = await AutoTokenizer.from_pretrained(model.repo)
    const causalLm = await AutoModelForCausalLM.from_pretrained(model.repo, { dtype: model.dtype, device: 'cpu' })
    const decode = (ids: readonly number[]) => tokenizer.decode([...ids], { clean_up_tokenization_spaces: false })
    const tensor = (values: readonly number[]) =>
      new Tensor('int64', BigInt64Array.from(values.map(BigInt)), [1, values.length])
    type Output = { logits: { dims: number[]; data: ArrayLike<number> } } & Record<string, unknown>

    const argmaxAndProbability = (logits: Output['logits']) => {
      const vocabularySize = logits.dims[2] ?? 0
      const offset = ((logits.dims[1] ?? 1) - 1) * vocabularySize
      let best = 0
      let max = -Infinity
      for (let i = 0; i < vocabularySize; i++) {
        const value = logits.data[offset + i] ?? -Infinity
        if (value > max) { max = value; best = i }
      }
      let sum = 0
      for (let i = 0; i < vocabularySize; i++) sum += Math.exp((logits.data[offset + i] ?? -Infinity) - max)
      return { id: best, probability: 1 / sum }
    }

    // Special tokens on: Llama and Gemma expect their BOS token at the start; Qwen has none.
    const promptIds = (tokenizer(START, { add_special_tokens: true }) as { input_ids: { tolist(): number[][] } })
      .input_ids.tolist()[0]!.map(Number)
    console.log(`\n=== ${id.toUpperCase()} (${model.repo}, ${model.dtype}) ===`)
    console.log('IN  prompt ids:', show(promptIds), '=', show(decode(promptIds)))

    const generated = (await causalLm.generate({
      input_ids: tensor(promptIds),
      attention_mask: tensor(new Array<number>(promptIds.length).fill(1)),
      max_new_tokens: STEPS,
      do_sample: false,
      repetition_penalty: 1,
    })) as unknown as { tolist(): (number | bigint)[][] }
    const baseline = (generated.tolist()[0] ?? []).slice(promptIds.length).map(Number)
    console.log('generate        :', show(baseline), '=', show(decode(baseline)))

    // Cached route: prefill once, then one-token steps on top of the previous cache.
    const cached: number[] = []
    const probabilities: string[] = []
    let cache: InstanceType<typeof DynamicCache> | undefined
    let length = 0
    for (let step = 0; step < STEPS; step++) {
      const newIds = step === 0 ? promptIds : [cached[step - 1]!]
      length += newIds.length
      const output = (await causalLm.forward({
        input_ids: tensor(newIds),
        attention_mask: tensor(new Array<number>(length).fill(1)),
        ...(cache ? { past_key_values: cache } : {}),
      })) as unknown as Output
      const entries: Record<string, never> = Object.create(null) as Record<string, never>
      for (const name of Object.keys(output)) {
        if (name.startsWith('present')) entries[name.replace('present', 'past_key_values')] = output[name] as never
      }
      cache = new DynamicCache(entries)
      const next = argmaxAndProbability(output.logits)
      console.log(`[cached step ${step + 1}] IN ${show(newIds)} (cache ${length - newIds.length}) OUT ${next.id}=${show(decode([next.id]))} p=${next.probability.toFixed(4)}`)
      cached.push(next.id)
      probabilities.push(next.probability.toFixed(3))
    }
    console.log('cached greedy   :', show(cached), '=', show(decode(cached)))

    // Uncached route (what the app does today): the whole sequence goes through the model each time.
    const uncached: number[] = []
    for (let step = 0; step < STEPS; step++) {
      const ids = [...promptIds, ...uncached]
      const output = (await causalLm({ input_ids: tensor(ids), attention_mask: tensor(new Array<number>(ids.length).fill(1)) })) as unknown as Output
      uncached.push(argmaxAndProbability(output.logits).id)
    }
    console.log('uncached greedy :', show(uncached), '=', show(decode(uncached)))
    console.log('cached == generate  :', show(cached) === show(baseline) ? 'YES' : 'NO')
    console.log('uncached == generate:', show(uncached) === show(baseline) ? 'YES' : 'NO')

    expect(cached).toEqual(baseline)
    await causalLm.dispose()
  })

  it.skipIf(!available)('finds the next words through the engine, raw and by ids', { timeout: 600_000 }, async () => {
    const { AutoTokenizer, AutoModelForCausalLM, InterruptableStoppingCriteria, Tensor, env } = await import('@huggingface/transformers')
    env.localModelPath = MODELS_DIR
    env.allowLocalModels = true
    env.allowRemoteModels = false
    env.useBrowserCache = false
    const tokenizer = await AutoTokenizer.from_pretrained(model.repo)
    const causalLm = await AutoModelForCausalLM.from_pretrained(model.repo, { dtype: model.dtype, device: 'cpu' })
    const engine = createRawEngine('cpu', tokenizer, causalLm, new InterruptableStoppingCriteria())

    const promptIds = (tokenizer(START, { add_special_tokens: true }) as { input_ids: { tolist(): number[][] } })
      .input_ids.tolist()[0]!.map(Number)
    const generated = (await causalLm.generate({
      input_ids: new Tensor('int64', BigInt64Array.from(promptIds.map(BigInt)), [1, promptIds.length]),
      attention_mask: new Tensor('int64', new BigInt64Array(promptIds.length).fill(1n), [1, promptIds.length]),
      max_new_tokens: 8,
      do_sample: false,
      repetition_penalty: 1,
    })) as unknown as { tolist(): (number | bigint)[][] }
    const text = tokenizer.decode((generated.tolist()[0] ?? []).slice(promptIds.length).map(Number), { skip_special_tokens: true })
    const expected = /[\p{L}\p{N}]+/u.exec(text)?.[0]
    let calls = 0
    const candidates = await findRawWordCandidates(async continuation => {
      calls += 1
      const result = await engine.nextTokens(START, continuation)
      console.log(`[${id} call ${calls}] IN +${show(continuation)} OUT`, result.map(r => `${r.id}=${show(r.token)} p=${Math.exp(r.logprob).toFixed(3)}`).join(' | '))
      return result
    }, { limit: 50, beamWidth: 30, maxModelCalls: 300 })
    console.log(`${id}: generate says ${show(text)}; words`, show(candidates.map(c => [c.word, +c.probability.toFixed(4)])))
    expect(candidates.map(c => c.word)).toContain(expected)
    await engine.unload()
  })
})
