import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import es from '@/locales/es/llm.json'
import { TOP_K } from '@/features/llmLab/generation'
import { LAB_MODELS } from '@/features/llmLab/models'
import { createRawEngine } from '@/features/llmLab/rawEngine'
import { buildWordCompletionPrompt, findWordCandidates, type ModelTokenAlternative } from '@/features/llmLab/wordCompletion'

const MODELS_DIR = join(process.cwd(), 'public', 'models')
const QWEN = LAB_MODELS.qwen
const hasModel = existsSync(join(MODELS_DIR, QWEN.repo, 'onnx'))

const START = 'la noche de halloween es'
const RAW_START = START
const BASELINE_MAX_TOKENS = 12

const show = (value: unknown) => JSON.stringify(value)
const firstWord = (text: string) => /[\p{L}\p{N}]+/u.exec(text)?.[0]?.toLowerCase() ?? ''

describe.skipIf(!hasModel)('next word with Qwen: conventional generation vs. the lab functions', () => {
  it('traces every model call and compares both results', { timeout: 180_000 }, async () => {
    const { AutoTokenizer, AutoModelForCausalLM, InterruptableStoppingCriteria, env } = await import(
      '@huggingface/transformers'
    )
    env.localModelPath = MODELS_DIR
    env.allowLocalModels = true
    env.allowRemoteModels = false
    env.useBrowserCache = false

    const tokenizer = await AutoTokenizer.from_pretrained(QWEN.repo)
    const causalLm = await AutoModelForCausalLM.from_pretrained(QWEN.repo, { dtype: QWEN.dtype, device: 'cpu' })
    const engine = createRawEngine('cpu', tokenizer, causalLm, new InterruptableStoppingCriteria())

    // The same user message that the lab sends for a "which word comes next" request.
    const userMessage = buildWordCompletionPrompt(START, es.chat.wordCompletionInstruction)
    const chatPrompt = tokenizer.apply_chat_template(
      [{ role: 'user', content: userMessage }],
      { add_generation_prompt: true, tokenize: false },
    )

    console.log(`\n=== 1. CONVENTIONAL GENERATION (greedy, no sampling, max ${BASELINE_MAX_TOKENS} tokens) ===`)
    console.log('IN  user message :', show(userMessage))
    console.log('IN  text to model:', show(chatPrompt))
    const inputs = tokenizer(chatPrompt, { add_special_tokens: false }) as { input_ids: { dims: number[] } }
    const promptLength = inputs.input_ids.dims[1] ?? 0
    const output = (await causalLm.generate({
      ...inputs,
      max_new_tokens: BASELINE_MAX_TOKENS,
      do_sample: false,
      repetition_penalty: 1,
    })) as unknown as { tolist(): (number | bigint)[][] }
    const generatedIds = (output.tolist()[0] ?? []).slice(promptLength).map(Number)
    const baselineText = tokenizer.decode(generatedIds, { skip_special_tokens: true })
    console.log('OUT token ids    :', show(generatedIds))
    console.log(
      'OUT tokens       :',
      show(generatedIds.map(id => tokenizer.decode([id], { clean_up_tokenization_spaces: false }))),
    )
    console.log('OUT text         :', show(baselineText))

    console.log('\n=== 2. LAB FUNCTIONS (findWordCandidates -> nextTokenAlternatives) ===')
    let calls = 0
    const tracedCall = async (partialWord: string) => {
      const call = ++calls
      const sent = `${chatPrompt}${partialWord}`
      console.log(`[call ${call}] IN  assistantPrefix=${show(partialWord)} | tail of text to model=${show(sent.slice(-60))}`)
      const alternatives = await engine.nextTokenAlternatives(userMessage, partialWord)
      console.log(
        `[call ${call}] OUT`,
        alternatives.map(a => `${show(a.token)} p=${Math.exp(a.logprob).toFixed(4)} (logprob ${a.logprob.toFixed(3)})`).join(' | '),
      )
      return alternatives
    }
    const candidates = await findWordCandidates(tracedCall)
    console.log(`Model calls: ${calls}`)
    for (const candidate of candidates) {
      console.log(
        `  word ${show(candidate.word)} p=${candidate.probability.toFixed(4)} paths:`,
        candidate.paths.map(path => `${path.tokens.map(t => show(t.token)).join('+')} (${path.probability.toFixed(4)})`).join(' ; '),
      )
    }

    console.log('\n=== 3. COMPARISON ===')
    const firstGreedyToken = tokenizer.decode(generatedIds.slice(0, 1), { clean_up_tokenization_spaces: false })
    const [firstAlternative] = await engine.nextTokenAlternatives(userMessage, '')
    const topWord = candidates[0]?.word ?? ''
    console.log('first token, conventional generation :', show(firstGreedyToken))
    console.log('first token, top-1 next-token call   :', show(firstAlternative?.token))
    console.log('first word, conventional generation  :', show(firstWord(baselineText)))
    console.log('first word, top-1 lab candidate      :', show(topWord))
    console.log('lab candidates                       :', show(candidates.map(c => c.word)))
    console.log(
      'first word matches                   :',
      firstWord(topWord) === firstWord(baselineText) ? 'YES' : 'NO (informative: later tokens are not comparable)',
    )

    expect(firstAlternative?.token).toBe(firstGreedyToken)
    expect(candidates.length).toBeGreaterThan(0)

    await engine.unload()
  })
})

describe.skipIf(!hasModel)('next word with Qwen: raw text, no chat template', () => {
  it('continues the bare text and compares generation with the next-token search', { timeout: 180_000 }, async () => {
    const { AutoTokenizer, AutoModelForCausalLM, env } = await import('@huggingface/transformers')
    env.localModelPath = MODELS_DIR
    env.allowLocalModels = true
    env.allowRemoteModels = false
    env.useBrowserCache = false
    const tokenizer = await AutoTokenizer.from_pretrained(QWEN.repo)
    const causalLm = await AutoModelForCausalLM.from_pretrained(QWEN.repo, { dtype: QWEN.dtype, device: 'cpu' })
    const decode = (ids: number[]) => tokenizer.decode(ids, { clean_up_tokenization_spaces: false })

    console.log(`\n=== RAW 1. CONVENTIONAL GENERATION (greedy, max ${BASELINE_MAX_TOKENS} tokens) ===`)
    console.log('IN  text to model:', show(RAW_START))
    const inputs = tokenizer(RAW_START, { add_special_tokens: false }) as { input_ids: { dims: number[]; tolist(): number[][] } }
    console.log('IN  token ids    :', show(inputs.input_ids.tolist()[0]?.map(Number)))
    const promptLength = inputs.input_ids.dims[1] ?? 0
    const output = (await causalLm.generate({
      ...inputs,
      max_new_tokens: BASELINE_MAX_TOKENS,
      do_sample: false,
      repetition_penalty: 1,
    })) as unknown as { tolist(): (number | bigint)[][] }
    const generatedIds = (output.tolist()[0] ?? []).slice(promptLength).map(Number)
    console.log('OUT token ids    :', show(generatedIds))
    console.log('OUT tokens       :', show(generatedIds.map(id => decode([id]))))
    console.log('OUT text         :', show(decode(generatedIds)))

    console.log('\n=== RAW 2. NEXT-TOKEN SEARCH (findWordCandidates on the bare text) ===')
    let calls = 0
    const rawNextToken = async (partialWord: string, k = TOP_K): Promise<readonly ModelTokenAlternative[]> => {
      const call = ++calls
      const text = `${RAW_START}${partialWord}`
      console.log(`[call ${call}] IN  text to model=${show(text)}`)
      const ids = tokenizer(text, { add_special_tokens: false })
      const { logits } = (await causalLm(ids)) as { logits: { dims: number[]; data: ArrayLike<number>; dispose(): void } }
      const vocabularySize = logits.dims[2] ?? 0
      const offset = ((logits.dims[1] ?? 1) - 1) * vocabularySize
      const row = Array.from({ length: vocabularySize }, (_, i) => logits.data[offset + i] ?? -Infinity)
      const max = row.reduce((a, b) => Math.max(a, b), -Infinity)
      const logSum = Math.log(row.reduce((sum, value) => sum + Math.exp(value - max), 0))
      const best = row
        .map((value, id) => ({ id, value }))
        .sort((a, b) => b.value - a.value)
        .slice(0, k)
        .map(({ id, value }) => ({ token: decode([id]), logprob: value - max - logSum }))
      logits.dispose()
      console.log(
        `[call ${call}] OUT`,
        best.map(a => `${show(a.token)} p=${Math.exp(a.logprob).toFixed(4)}`).join(' | '),
      )
      return best
    }
    console.log('--- top 10 for the very first token (what a person would see after the text) ---')
    await rawNextToken('', 10)
    const candidates = await findWordCandidates(partial => rawNextToken(partial))
    console.log(`Model calls: ${calls}`)
    for (const candidate of candidates) {
      console.log(
        `  word ${show(candidate.word)} p=${candidate.probability.toFixed(4)} paths:`,
        candidate.paths.map(path => `${path.tokens.map(t => show(t.token)).join('+')} (${path.probability.toFixed(4)})`).join(' ; '),
      )
    }

    console.log('\n=== RAW 3. COMPARISON ===')
    const generatedWord = firstWord(decode(generatedIds))
    console.log('first word, conventional generation :', show(generatedWord))
    console.log('lab candidates                      :', show(candidates.map(c => c.word)))
    console.log('first word matches top candidate    :', firstWord(candidates[0]?.word ?? '') === generatedWord ? 'YES' : 'NO')

    expect(candidates.length).toBeGreaterThan(0)
    await causalLm.dispose()
  })
})

describe.skipIf(!hasModel)('next word with Qwen: raw text, working with token ids', () => {
  it('explains why the word search drops "\\n\\n" and explores the next tokens by id, with a KV cache', { timeout: 180_000 }, async () => {
    // 1. The word search discards a whitespace-only first token (LEADING_NOISE), so "\n\n" can never start a word.
    const stub = [{ token: '\n\n', logprob: Math.log(0.5) }, { token: 'h', logprob: Math.log(0.1) }]
    const stubbed = await findWordCandidates(prefix => Promise.resolve(prefix === '' ? stub : [{ token: '\n\n', logprob: 0 }]))
    console.log('\n=== IDS 0. findWordCandidates with first tokens "\\n\\n"(0.5) and "h"(0.1) ===')
    console.log('words found (the "\\n\\n" branch is dropped before anything is queried):', show(stubbed.map(c => c.word)))

    const { AutoTokenizer, AutoModelForCausalLM, DynamicCache, Tensor, env } = await import('@huggingface/transformers')
    env.localModelPath = MODELS_DIR
    env.allowLocalModels = true
    env.allowRemoteModels = false
    env.useBrowserCache = false
    const tokenizer = await AutoTokenizer.from_pretrained(QWEN.repo)
    const causalLm = await AutoModelForCausalLM.from_pretrained(QWEN.repo, { dtype: QWEN.dtype, device: 'cpu' })
    const decode = (ids: readonly number[]) => tokenizer.decode([...ids], { clean_up_tokenization_spaces: false })

    const promptIds = (tokenizer(START, { add_special_tokens: false }) as { input_ids: { tolist(): number[][] } })
      .input_ids.tolist()[0]!.map(Number)
    console.log('\n=== IDS 1. CONVENTIONAL GENERATION ===')
    console.log('IN  token ids:', show(promptIds), '=', show(decode(promptIds)))
    const generated = (await causalLm.generate({
      input_ids: new Tensor('int64', BigInt64Array.from(promptIds.map(BigInt)), [1, promptIds.length]),
      attention_mask: new Tensor('int64', new BigInt64Array(promptIds.length).fill(1n), [1, promptIds.length]),
      max_new_tokens: 6,
      do_sample: false,
      repetition_penalty: 1,
    })) as unknown as { tolist(): (number | bigint)[][] }
    const baselineIds = (generated.tolist()[0] ?? []).slice(promptIds.length).map(Number)
    console.log('OUT token ids:', show(baselineIds), '=', show(decode(baselineIds)))

    // Next-token distribution after a sequence of token ids, computed like `generate` does:
    // the prompt is processed once and every new token is a one-token step on top of its parent's
    // key/value cache. Branches share their parent's cache, and no text is decoded and re-encoded.
    interface Step {
      readonly cache: InstanceType<typeof DynamicCache>
      readonly length: number
      readonly top: readonly { id: number; logprob: number }[]
    }
    let calls = 0
    const steps = new Map<string, Step>()
    const tensor = (values: readonly number[]) =>
      new Tensor('int64', BigInt64Array.from(values.map(BigInt)), [1, values.length])
    const topLogprobs = (logits: { dims: number[]; data: ArrayLike<number> }, k: number) => {
      const vocabularySize = logits.dims[2] ?? 0
      const offset = ((logits.dims[1] ?? 1) - 1) * vocabularySize
      let max = -Infinity
      for (let i = 0; i < vocabularySize; i++) max = Math.max(max, logits.data[offset + i] ?? -Infinity)
      let sum = 0
      const top: { id: number; value: number }[] = []
      for (let i = 0; i < vocabularySize; i++) {
        const value = logits.data[offset + i] ?? -Infinity
        sum += Math.exp(value - max)
        top.push({ id: i, value })
        top.sort((x, y) => y.value - x.value)
        if (top.length > k) top.pop()
      }
      return top.map(({ id, value }) => ({ id, logprob: value - max - Math.log(sum) }))
    }
    const nextTokens = async (continuation: readonly number[], k = 3): Promise<Step['top']> => {
      const key = continuation.join(',')
      const known = steps.get(key)
      if (known) return known.top
      const parent = continuation.length > 0 ? steps.get(continuation.slice(0, -1).join(',')) : undefined
      if (continuation.length > 0 && !parent) throw new Error('Expand the parent path before its children')
      const newIds = parent ? continuation.slice(-1) : promptIds
      const length = (parent?.length ?? 0) + newIds.length
      const call = ++calls
      console.log(
        `[call ${call}] IN  new ids=${show(newIds)} ${show(newIds.map(id => decode([id])))} ` +
        `| cache holds ${parent?.length ?? 0} tokens | full sequence=${show(decode([...promptIds, ...continuation]))}`,
      )
      const output = (await causalLm.forward({
        input_ids: tensor(newIds),
        attention_mask: tensor(new Array<number>(length).fill(1)),
        ...(parent ? { past_key_values: parent.cache } : {}),
      })) as unknown as { logits: { dims: number[]; data: ArrayLike<number> } } & Record<string, unknown>
      const entries: Record<string, never> = Object.create(null) as Record<string, never>
      for (const name of Object.keys(output)) {
        if (name.startsWith('present')) entries[name.replace('present', 'past_key_values')] = output[name] as never
      }
      const top = topLogprobs(output.logits, k)
      console.log(
        `[call ${call}] OUT`,
        top.map(r => `${r.id}=${show(decode([r.id]))} p=${Math.exp(r.logprob).toFixed(4)}`).join(' | '),
      )
      steps.set(key, { cache: new DynamicCache(entries), length, top })
      return top
    }

    console.log('\n=== IDS 2. GREEDY CHAIN BY IDS (follow the top-1 token each time) ===')
    const greedy: number[] = []
    for (let step = 0; step < baselineIds.length; step++) {
      greedy.push((await nextTokens(greedy))[0]!.id)
    }
    console.log('greedy ids   :', show(greedy), '=', show(decode(greedy)))
    console.log('baseline ids :', show(baselineIds), '=', show(decode(baselineIds)))
    const agreeing = greedy.findIndex((id, i) => id !== baselineIds[i])
    console.log('same as conventional generation:', agreeing === -1 ? 'YES, all tokens' : `NO, first difference at token ${agreeing + 1}`)

    console.log('\n=== IDS 3. BEAM OF 3 PATHS, 4 TOKENS DEEP (branches reuse the parent cache; text composed from ids at the end) ===')
    let beams: { ids: number[]; probability: number }[] = [{ ids: [], probability: 1 }]
    for (let depth = 0; depth < 4; depth++) {
      const children: typeof beams = []
      for (const beam of beams) {
        for (const next of await nextTokens(beam.ids)) {
          children.push({ ids: [...beam.ids, next.id], probability: beam.probability * Math.exp(next.logprob) })
        }
      }
      beams = children.sort((a, b) => b.probability - a.probability).slice(0, 3)
    }
    for (const beam of beams) {
      console.log(`  p=${beam.probability.toFixed(4)} ids=${show(beam.ids)} text=${show(decode(beam.ids))}`)
    }
    console.log(`Model calls: ${calls}`)

    expect(stubbed.map(c => c.word)).not.toContain('\n\n')
    expect(greedy).toEqual(baselineIds)
    await causalLm.dispose()
  })
})
