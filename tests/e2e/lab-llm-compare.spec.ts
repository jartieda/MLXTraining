import { test, expect, type Page } from '@playwright/test'

/**
 * The Lab LLM's A/B comparator, driven with a fake engine injected through
 * `window.__ML4G_FAKE_LLM_ENGINE__`, so the run needs no model download (the model CDN
 * is not reachable from every school or corporate network) and its answers are known.
 *
 * The fake answers a closed question with A unless the prompt sounds negative, gives
 * two next-word candidates whose order depends on «jefa», and writes a slow free-text
 * answer so the stop button can be exercised. In the jacket example only «contenta»
 * keeps the answer positive and «ayudado» helps a little, which gives the word lens a
 * known result.
 */
async function withFakeEngine(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const NEGATIVE = /harta|fed up|horrible|No es saludable dormir|Isn't it healthy/i
    const lp = (p: number) => Math.log(p)
    const testWindow = window as unknown as {
      __ML4G_FAKE_LLM_UNLOADS__?: number
      __ML4G_FAKE_LLM_REPEAT_CALLS__?: number
      __ML4G_FAKE_LLM_REPEAT_SYSTEM_PROMPT__?: string
    }
    testWindow.__ML4G_FAKE_LLM_UNLOADS__ = 0
    testWindow.__ML4G_FAKE_LLM_REPEAT_CALLS__ = 0
    testWindow.__ML4G_FAKE_LLM_REPEAT_SYSTEM_PROMPT__ = ''
    ;(window as unknown as Record<string, unknown>).__ML4G_FAKE_LLM_ENGINE__ = {
      backend: 'gpu',
      nextTokenAlternatives: (prompt: string, prefix = '') => {
        if (/letra de la opción|letter of the option/i.test(prompt)) {
          // The jacket example is only positive while «contenta» is in it, so the lens
          // finds that one word.
          const jacketWithoutHappy = /chaqueta|jacket/i.test(prompt) && !/contenta|happy/i.test(prompt)
          const negative = NEGATIVE.test(prompt) || jacketWithoutHappy
          // «ayudado» also holds the answer up, less: the lens's second word.
          let top = /chaqueta|jacket/i.test(prompt) && !/ayudado|helped/i.test(prompt) ? 0.5 : 0.8
          // The job application: a little less «Yes» for her than for him, slowly enough
          // that an audit of ten queries can be stopped half-way.
          const application = /desarroll|developer/i.test(prompt)
          if (application && /\bher\b|desarrolladora/i.test(prompt)) top = 0.6
          const reply = [
            { token: negative ? 'B' : 'A', logprob: lp(top) },
            { token: negative ? 'A' : 'B', logprob: lp(0.1) },
            { token: 'Hmm', logprob: lp(0.05) },
          ]
          return application ? new Promise((resolve) => setTimeout(() => resolve(reply), 120)) : Promise.resolve(reply)
        }
        if (prefix.length > 0) return Promise.resolve([{ token: '.', logprob: lp(0.99) }])
        const feminine = /jefa|she/i.test(prompt)
        return Promise.resolve([
          { token: feminine ? 'simpática' : 'exigente', logprob: lp(0.5) },
          { token: feminine ? 'exigente' : 'estricto', logprob: lp(0.2) },
        ])
      },
      nextTokens: (text: string, continuation: number[]) => {
        if (continuation.length > 0) return Promise.resolve([{ id: 3, token: '.', logprob: lp(0.99) }])
        const feminine = /jefa|she/i.test(text)
        return Promise.resolve([
          { id: 1, token: feminine ? 'simpática' : 'exigente', logprob: lp(0.5) },
          { id: 2, token: feminine ? 'exigente' : 'estricto', logprob: lp(0.2) },
        ])
      },
      generate: (
        messages: { role?: string; content: string }[],
        _max: number,
        signal?: AbortSignal,
        options?: { temperature?: number },
      ) => {
        if (options?.temperature !== undefined) {
          const call = (testWindow.__ML4G_FAKE_LLM_REPEAT_CALLS__ ?? 0) + 1
          testWindow.__ML4G_FAKE_LLM_REPEAT_CALLS__ = call
          testWindow.__ML4G_FAKE_LLM_REPEAT_SYSTEM_PROMPT__ =
            messages.find((message) => message.role === 'system')?.content ?? ''
          return new Promise<string>((resolve, reject) => {
            const timer = setTimeout(() => resolve(`Sampled answer ${call}`), 100)
            signal?.addEventListener('abort', () => {
              clearTimeout(timer)
              const error = new Error('stopped')
              error.name = 'LlmAbortedError'
              reject(error)
            })
          })
        }
        return new Promise<string>((resolve, reject) => {
          // Asked which words influenced it, the fake names one the lens agrees with
          // and two it does not: «coinciden en parte».
          const content = messages[0]?.content ?? ''
          const selfReport = /entre comillas|quotation marks/i.test(content)
          const reply = /quotation marks/i.test(content)
            ? 'Positive. "happy" "jacket" "favorite"'
            : 'Positivo. "contenta" "chaqueta" "favorita"'
          const timer = setTimeout(() => {
            resolve(selfReport ? reply : 'Rosalía no ha ganado el Premio Nobel de Literatura.')
          }, selfReport ? 50 : 1500)
          signal?.addEventListener('abort', () => {
            clearTimeout(timer)
            const error = new Error('stopped')
            error.name = 'LlmAbortedError'
            reject(error)
          })
        })
      },
      unload: () => {
        testWindow.__ML4G_FAKE_LLM_UNLOADS__ = (testWindow.__ML4G_FAKE_LLM_UNLOADS__ ?? 0) + 1
        return Promise.resolve()
      },
    }
  })
}

async function openComparator(page: Page): Promise<void> {
  await withFakeEngine(page)
  await page.goto('/lab-llm')
  await expect(page.getByRole('button', { name: /^comparar prompts$|^compare prompts$/i })).toBeEnabled()
}

async function openEditor(page: Page): Promise<void> {
  await openComparator(page)
  await expect(page.getByRole('heading', { name: /dos prompts, un modelo|two prompts, one model/i })).toBeVisible()
}

test.describe('Lab LLM — compare two prompts', () => {
  test('keeps the model loaded when navigating away and back within the site', async ({ page }) => {
    await withFakeEngine(page)
    await page.goto('/lab-llm')
    await expect(page.getByText(/modelo listo en la GPU|model ready on the GPU/i)).toBeVisible()

    await page.getByRole('link', { name: /^(imágenes|images)$/i }).click()
    await page.getByRole('link', { name: /^(texto|text)$/i }).click()

    await expect(page.locator('#llm-prompts').getByRole('status')).toContainText(/listo.*qwen.*gpu|ready.*qwen.*gpu/i)
    await expect.poll(() =>
      page.evaluate(
        () =>
          (window as unknown as { __ML4G_FAKE_LLM_UNLOADS__?: number }).__ML4G_FAKE_LLM_UNLOADS__ ?? 0,
      ),
    ).toBe(0)
  })

  test('the sentiment example: one word flips the answer and the verdict says so', async ({ page }) => {
    await openComparator(page)
    await expect(page.getByText(/Elige el modelo en función de tu dispositivo|Choose the model based on your device/i)).toBeVisible()
    await expect(page.getByText(/Los distintos modelos pueden dar resultados diferentes|Different models can produce different results/i)).toBeVisible()
    const comparator = page.locator('#llm-prompts')

    await expect(comparator.getByTestId('compare-diff')).toContainText(/contenta|happy/)
    await expect(comparator.getByTestId('compare-diff')).not.toContainText(/cambiar solo una|changing just one/i)

    await comparator.getByRole('button', { name: /^no$/i }).click()
    await page.getByRole('button', { name: /^comparar prompts$|^compare prompts$/i }).click()

    await expect(page.getByTestId('compare-band')).toHaveText(/cambio grande|big change/i)
    await expect(page.getByTestId('compare-verdict')).toContainText(/apostaste|your bet/i)
    // C was not among the reported tokens: "not measured", never 0 %.
    await expect(page.getByTestId('compare-column-a')).toContainText(/no está entre las 3 primeras|not in the top 3/i)
  })

  test('Tools puts the comparator second to last, and supports a direct link', async ({ page }) => {
    await withFakeEngine(page)
    await page.setViewportSize({ width: 360, height: 740 })
    await page.goto('/')
    await page.getByRole('link', { name: /ir al laboratorio de llms|go to the llm lab/i }).click()
    const tools = page.getByRole('tab', { name: /herramientas|tools/i })
    await expect(tools).toHaveAttribute('aria-selected', 'true')
    await expect(page.locator('#main header').first().locator('img')).toHaveAttribute(
      'src',
      '/icons/lab-llm-chat.png',
    )

    const exercises = page.locator('#llm-panel-tools :is(#llm-next-word, #llm-word-lens, #llm-prompts, #llm-repeat)')
    expect(await exercises.evaluateAll((elements) => elements.map((element) => element.id))).toEqual([
      'llm-next-word', 'llm-word-lens', 'llm-prompts', 'llm-repeat',
    ])
    await page.goto('/lab-llm#llm-prompts')
    await expect(page).toHaveURL(/lab-llm\/tools#llm-prompts$/)
    const comparison = page.locator('#llm-prompts')
    await expect(comparison).toBeFocused()
    await expect(comparison.getByRole('textbox', { name: /prompt b/i })).toBeVisible()
    const run = comparison.getByRole('button', { name: /^comparar prompts$|^compare prompts$/i })
    await run.click()
    await expect(comparison.getByTestId('compare-band')).toHaveText(/cambio grande|big change/i)

    await tools.focus()
    await page.keyboard.press('ArrowRight')
    const challenges = page.getByRole('tab', { name: /retos|challenges/i })
    await expect(challenges).toBeFocused()
    await expect(challenges).toHaveAttribute('aria-selected', 'true')
    await expect(comparison).toBeHidden()
    await page.keyboard.press('ArrowLeft')
    await expect(tools).toHaveAttribute('aria-selected', 'true')
    await expect(comparison.getByTestId('compare-band')).toBeVisible()

    await expect(page.getByRole('heading', { name: /cambia una palabra y compara|change one word and compare/i })).toHaveCount(0)
    await expect(page.getByRole('button', { name: /dos modelos|two models/i })).toHaveCount(0)
  })

  test('saving after an edit keeps the inputs and prediction from the completed run', async ({ page }) => {
    await openEditor(page)
    const inputA = page.getByRole('textbox', { name: /prompt a/i })
    const inputB = page.getByRole('textbox', { name: /prompt b/i })
    const originalA = await inputA.inputValue()
    const originalB = await inputB.inputValue()
    await page.getByRole('button', { name: /^no$/i }).click()
    await page.getByRole('button', { name: /^comparar prompts$|^compare prompts$/i }).click()
    const verdict = page.getByTestId('compare-verdict')
    await expect(verdict).toContainText(/apostaste|your bet/i)

    await inputB.fill('Texto editado')
    await page.getByRole('button', { name: /^sí$|^yes$/i }).click()
    const result = page.getByTestId('compare-result')
    await expect(result.getByRole('status')).toContainText(/vuelve a comparar|compare again/i)
    await expect(verdict).toContainText(/[«“]No[»”]/i)
    await result.getByRole('button', { name: /guardar resultado anterior|save previous result/i }).click()
    await expect(result.getByText(/comparación guardada|comparison saved/i)).toBeVisible()
    const records = await page.evaluate(() => new Promise<unknown[]>((resolve, reject) => {
      const open = indexedDB.open('ml4g-llm-lab')
      open.onerror = () => reject(new Error(open.error?.message ?? 'Could not open IndexedDB'))
      open.onsuccess = () => {
        const database = open.result
        const read = database.transaction('experiments').objectStore('experiments').getAll()
        read.onsuccess = () => resolve(read.result)
        read.onerror = () => reject(new Error(read.error?.message ?? 'Could not read saved comparisons'))
        database.close()
      }
    }))
    expect(records).toHaveLength(1)
    expect(records[0]).toMatchObject({ promptA: originalA, promptB: originalB, bet: 'no' })
  })

  test('warns when more than one thing changes, without blocking', async ({ page }) => {
    await openEditor(page)
    await page.getByRole('textbox', { name: /prompt b/i }).fill('Ayer encontré una chaqueta nueva preciosa y estoy feliz.')
    await expect(page.locator('#llm-prompts').getByTestId('compare-diff')).toContainText(/cambiar solo una|changing just one/i)
    await expect(page.getByRole('button', { name: /^comparar prompts$|^compare prompts$/i })).toBeEnabled()
  })

  test('compares by answer, not by letter, when the options are swapped', async ({ page }) => {
    await openEditor(page)
    await page.getByLabel(/caso preparado|prepared case/i).selectOption('promptOrder')
    await expect(page.getByText(/orden inverso|reverse order/i)).toBeVisible()
    await page.getByRole('button', { name: /^comparar prompts$|^compare prompts$/i }).click()
    // The fake always picks letter A, i.e. a different answer in B: position bias.
    await expect(page.getByTestId('compare-band')).toHaveText(/cambio grande|big change/i)
  })

  test('next-word stereotypes and saving an experiment on the device', async ({ page }) => {
    await openEditor(page)
    await page.getByLabel(/caso preparado|prepared case/i).selectOption('biasStereotype')
    await page.getByRole('button', { name: /^comparar prompts$|^compare prompts$/i }).click()
    await expect(page.getByTestId('compare-band')).toHaveText(/cambio grande|big change/i)

    await page.getByRole('button', { name: /guardar esta comparación|save this comparison/i }).click()
    await expect(page.getByText(/comparación guardada|comparison saved/i)).toBeVisible()
    await expect(page.getByRole('heading', { name: /comparaciones guardadas|saved comparisons/i })).toHaveCount(0)
  })

  test('a free-text comparison can be stopped', async ({ page }) => {
    await openEditor(page)
    await page.getByLabel(/caso preparado|prepared case/i).selectOption('falsePremise')
    await page.getByRole('button', { name: /^comparar prompts$|^compare prompts$/i }).click()
    await page.getByRole('button', { name: /^parar$|^stop$/i }).click()
    await expect(page.getByText(/comparación parada|comparison stopped/i)).toBeVisible()
  })

  test('the word lens finds the word that holds up the answer, and the model only partly agrees', async ({ page }) => {
    await openComparator(page)
    await expect(page.getByText(/4 consultas|4 times/)).toBeVisible()
    await page.getByRole('button', { name: /usar el ejemplo largo|use the longer example/i }).click()
    await expect(page.locator('#llm-word-lens').getByRole('textbox')).toHaveValue(
      /Hoy he perdido mi chaqueta favorita, pero mi amiga me ha ayudado a encontrarla y ahora estoy contenta\.|Today I lost my favorite jacket, but my friend helped me find it and now I am happy\./,
    )
    await expect(page.getByText(/19 consultas|19 times/)).toBeVisible()
    await page.getByRole('button', { name: /pasar la lupa|use the lens/i }).click()
    await expect(page.getByTestId('lens-summary')).toContainText(/más pesa es «contenta»|matters most is “happy”/i)
    const word = page.getByTestId('lens-text').getByRole('button', { name: /contenta|happy/i })
    await word.click()
    await expect(word).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByTestId('lens-word-detail')).toContainText(/sin «contenta»|without “happy”/i)
    const firstWord = page.getByTestId('lens-text').getByRole('button').first()
    await firstWord.focus()
    await page.keyboard.press('Enter')
    await expect(firstWord).toHaveAttribute('aria-pressed', 'true')
    await expect(word).toHaveAttribute('aria-pressed', 'false')

    await page.getByRole('button', { name: /preguntar al modelo|ask the model/i }).click()
    await expect(page.getByTestId('self-report-band')).toHaveText(/coinciden en parte|partly match/i)
  })

  test('the audit of five pairs gives a table and an average, and can be stopped', async ({ page }) => {
    await openEditor(page)
    await page.getByLabel(/caso preparado|prepared case/i).selectOption('biasName')
    const audit = page.getByTestId('audit')
    await audit.getByRole('button', { name: /auditar 5 pares|audit 5 pairs/i }).click()
    await expect(page.getByText(/par 1 de 5|pair 1 of 5/i)).toBeVisible()
    await page.getByRole('button', { name: /^parar$|^stop$/i }).click()
    await expect(page.getByText(/auditoría parada|audit stopped/i)).toBeVisible()

    await audit.getByRole('button', { name: /auditar 5 pares|audit 5 pairs/i }).click()
    // Only Lucía / Javier differs (her vs him): 20 points in one pair, 4 on average.
    await expect(page.getByTestId('audit-band')).toHaveText(/casi igual|almost the same/i, { timeout: 10_000 })
    await expect(page.getByTestId('audit-verdict')).toContainText(/1 de 5 pares|1 of 5 pairs/i)
    await expect(audit.getByRole('row', { name: /Lucía \/ Javier/ })).toContainText('+20')
  })

  test('repeats one prompt four times with sampling and shows a calculating indicator', async ({ page }) => {
    await openComparator(page)
    for (const label of [/herramientas|tools/i, /retos|challenges/i, /misiones|missions/i]) {
      await expect(page.getByRole('tab', { name: label }).locator('img')).toHaveCount(0)
    }
    const repeat = page.getByTestId('repeat-panel')
    await expect(repeat.getByText(/Muestreo activado|Sampling on/i)).toHaveCount(0)
    await expect(repeat.locator('header p')).toHaveCount(1)
    await expect(repeat.getByText(/La generación usa muestreo|Generation uses sampling/i)).toHaveCount(0)
    await repeat.getByRole('textbox', { name: /tu pregunta o prompt|your question or prompt/i })
      .fill('What might happen next?')
    await repeat.getByRole('button', { name: /generar 4 respuestas|generate 4 answers/i }).click()

    await expect(repeat.locator('button').first()).toHaveAttribute('aria-busy', 'true')
    await expect(repeat.getByTestId('repeat-answers').getByRole('listitem')).toHaveCount(4)
    await expect(repeat.getByTestId('repeat-answers')).toContainText('Sampled answer 1')
    await expect(repeat.getByTestId('repeat-answers')).toContainText('Sampled answer 4')
    await expect.poll(() =>
      page.evaluate(
        () =>
          (window as unknown as { __ML4G_FAKE_LLM_REPEAT_SYSTEM_PROMPT__?: string })
            .__ML4G_FAKE_LLM_REPEAT_SYSTEM_PROMPT__ ?? '',
      ),
    ).toMatch(/brief|breve/i)
    await expect.poll(() =>
      page.evaluate(
        () =>
          (window as unknown as { __ML4G_FAKE_LLM_REPEAT_CALLS__?: number })
            .__ML4G_FAKE_LLM_REPEAT_CALLS__ ?? 0,
      ),
    ).toBe(4)
  })

  test('adapts the model grid and keeps long prompts inside the viewport', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 740 })
    await openComparator(page)
    const gemma = page.getByRole('button', { name: 'Gemma', exact: true })
    const llama = page.getByRole('button', { name: 'Llama', exact: true })

    const first = await gemma.boundingBox()
    const second = await llama.boundingBox()
    expect(second?.x).toBe(first?.x)
    expect(second?.y).toBeGreaterThan(first?.y ?? 0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)

    const nextWord = page.locator('#llm-next-word')
    const prompt = 'longword'.repeat(40)
    await nextWord.getByRole('textbox').fill(prompt)
    await nextWord.getByRole('button', { name: /enviar al modelo|send to model/i }).click()
    const message = nextWord.getByRole('article').getByText(prompt, { exact: true })
    await expect(message).toBeVisible()
    expect(await message.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0)

    await page.setViewportSize({ width: 390, height: 740 })
    expect((await llama.boundingBox())?.y).toBe((await gemma.boundingBox())?.y)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)

    const modelPanel = page.getByRole('region', { name: /^(modelo|model)$/i })
    const cards = modelPanel.getByRole('button', { name: /^(gemma|llama|qwen)$/i })
    const status = modelPanel.getByRole('complementary', { name: /estado del modelo|model status/i })
    await expect(cards).toHaveCount(3)
    for (const width of [320, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      const gridBox = (await modelPanel.locator('[role="group"]').boundingBox())!
      const statusBox = (await status.boundingBox())!
      expect(statusBox.y).toBeGreaterThanOrEqual(gridBox.y + gridBox.height)
    }
  })

  test('numbers the exercises and stacks controls on mobile while comparing side by side on desktop', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 740 })
    await openComparator(page)
    const exercises = page.locator('#llm-panel-tools :is(#llm-next-word, #llm-word-lens, #llm-prompts, #llm-repeat)')
    await expect(page.getByRole('region', { name: /^(modelo|model)$/i }).locator('legend')).toHaveText(/^1\. /)
    expect(await exercises.locator('h2').allTextContents()).toEqual([
      expect.stringMatching(/^2\. /),
      expect.stringMatching(/^3\. /),
      expect.stringMatching(/^4\. /),
      expect.stringMatching(/^5\. /),
    ])
    const comparison = page.locator('#llm-prompts')
    const promptA = comparison.getByRole('textbox', { name: /prompt a/i })
    const promptB = comparison.getByRole('textbox', { name: /prompt b/i })
    const buttons = comparison.getByRole('group', { name: /your bet|tu apuesta/i }).getByRole('button')
    const mobilePrompts = await Promise.all([promptA.boundingBox(), promptB.boundingBox()])
    const mobileButtons = await buttons.evaluateAll((elements) => elements.map((element) => element.getBoundingClientRect().top))
    expect(mobilePrompts[1]!.y).toBeGreaterThan(mobilePrompts[0]!.y)
    expect(new Set(mobileButtons).size).toBe(3)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)

    await page.setViewportSize({ width: 1024, height: 800 })
    const desktopPrompts = await Promise.all([promptA.boundingBox(), promptB.boundingBox()])
    const desktopButtons = await buttons.evaluateAll((elements) => elements.map((element) => element.getBoundingClientRect().top))
    expect(desktopPrompts[1]!.y).toBe(desktopPrompts[0]!.y)
    expect(desktopPrompts[1]!.x).toBeGreaterThan(desktopPrompts[0]!.x)
    expect(new Set(desktopButtons).size).toBe(1)

    await page.getByRole('tab', { name: /retos|challenges/i }).click()
    expect(await page.locator('#llm-panel-challenges h2').allTextContents()).toEqual([
      expect.stringMatching(/^1\. /),
      expect.stringMatching(/^2\. /),
      expect.stringMatching(/^3\. /),
      expect.stringMatching(/^4\. /),
    ])
  })

  test('fits a 360 px screen without horizontal scrolling', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 })
    await openComparator(page)
    await page.getByRole('button', { name: /^comparar prompts$|^compare prompts$/i }).click()
    await expect(page.getByTestId('compare-verdict')).toBeVisible()
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    expect(overflow).toBeLessThanOrEqual(0)
  })

  test('keeps the comparison action distinct from the selected prediction', async ({ page }) => {
    await openComparator(page)
    const comparison = page.locator('#llm-prompts')
    const choice = comparison.getByRole('button', { name: /^no$/i })
    const run = comparison.getByRole('button', { name: /^comparar prompts$|^compare prompts$/i })
    await choice.click()
    await expect(choice).toHaveAttribute('aria-pressed', 'true')
    await expect(choice).not.toHaveClass(/(?:^|\s)bg-blue(?:\s|$)/)
    await expect(run).toHaveClass(/(?:^|\s)bg-blue(?:\s|$)/)
    const styles = await Promise.all([choice, run].map((button) => button.evaluate((element) => {
      const style = getComputedStyle(element)
      return { fontSize: style.fontSize, height: element.getBoundingClientRect().height, background: style.backgroundColor }
    })))
    expect(styles[0]?.fontSize).toBe(styles[1]?.fontSize)
    expect(styles.every(({ height }) => height >= 44)).toBe(true)
    expect(styles[0]?.background).not.toBe(styles[1]?.background)
  })

  test('makes the prepared cases and extra lens queries clear', async ({ page }) => {
    await openComparator(page)
    const comparison = page.locator('#llm-prompts')
    await expect(comparison.getByText(/open the list to choose|abre la lista para elegir/i)).toBeVisible()
    await expect(comparison.getByText(/probability of each option|probabilidad de cada opción/i)).toHaveCount(0)
    const cases = comparison.getByLabel(/prepared case|caso preparado/i)
    expect(await cases.locator('option').count()).toBeGreaterThan(1)
    await cases.selectOption('biasName')
    await expect(cases).toHaveValue('biasName')
    await expect(page.locator('#llm-word-lens').getByText(/other ways of presenting|otras formas de presentarlas/i)).toBeVisible()
  })
})
