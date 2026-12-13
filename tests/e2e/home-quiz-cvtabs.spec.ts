import { test, expect, type Page } from '@playwright/test'
import { QUIZ_VERSION } from '../../src/features/quiz/quiz'

const nextQuestionBlock = (page: Page) => page.getByRole('button', { name: /^(siguiente|next)$/i })
const resultButton = (page: Page) => page.getByRole('button', { name: /ver mi resultado|see my result/i })

test.describe('home page', () => {
  for (const language of ['es', 'en'] as const) {
    test(`orders the home sections and opens the labs from the initial quiz (${language})`, async ({ page }) => {
      await page.goto('/')
      await page.getByRole('combobox', { name: /idioma|language/i }).selectOption(language)
      const path = page.getByRole('region', { name: /tu recorrido|your learning path/i })
      const labs = page.locator('#xai-tracks')
      const theory = page.locator('#xai-theory')
      const device = page.locator('#on-device')
      const positions = await Promise.all([path, labs, theory, device].map(async (element) => (await element.boundingBox())?.y))
      expect(positions.every((position) => position !== undefined)).toBe(true)
      expect(positions).toEqual([...positions].sort((a, b) => (a ?? 0) - (b ?? 0)))

      await page.goto('/quiz?phase=pre')
      await page.getByRole('region', { name: /tu recorrido|your learning path/i })
        .getByRole('link', { name: /ver los labs|see the labs/i }).click()
      await expect(page).toHaveURL(/\/#xai-tracks$/)
      await expect(labs).toBeInViewport()
    })
  }

  test('shows each project question on its own row', async ({ page }) => {
    await page.setViewportSize({ width: 1200, height: 900 })
    await page.goto('/project-xai')
    const questions = page.locator('main textarea')
    await expect(questions).toHaveCount(6)
    const positions = await Promise.all((await questions.all()).map(async (question) => (await question.boundingBox())?.y))
    expect(positions.every((position) => position !== undefined)).toBe(true)
    for (let i = 1; i < positions.length; i++) {
      expect(positions[i]).toBeGreaterThan(positions[i - 1]!)
    }
  })

  test('shows the next step and one language selector on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 800 })
    await page.goto('/')
    const start = page.getByRole('link', { name: /empezar el recorrido|start the learning path/i })
    await expect(start).toBeInViewport()
    await expect(start).toHaveAttribute('href', '/quiz?phase=pre')
    await expect(page.getByRole('combobox', { name: /idioma|language/i })).toHaveCount(1)
    const navigation = page.getByRole('navigation')
    await expect(navigation.getByRole('link', { name: /cuestionarios|questionnaires/i })).toBeInViewport()
    const learningPath = page.getByRole('region', { name: /tu recorrido|your learning path/i })
    await expect(learningPath.getByRole('link')).toHaveCount(4)
    const labs = page.getByRole('region', { name: /explorar laboratorios|explore labs/i })
    await expect(labs.getByRole('heading', { name: /lab imágenes|image lab/i })).toBeVisible()
    await expect(labs.getByRole('heading', { name: /lab texto|text lab/i })).toBeVisible()
    await expect(labs.getByRole('link', { name: /ir al laboratorio de llms|go to the llm lab/i })).toHaveAttribute('href', '/lab-llm')
    await labs.getByRole('link', { name: /ir al laboratorio de cv|go to the cv lab/i }).click()
    await expect(page.getByRole('tab', { name: /herramientas|tools/i })).toHaveAttribute('aria-selected', 'true')
  })

  test('keeps brief theory answers separate from device storage and privacy', async ({ page }) => {
    await page.goto('/')
    const theory = page.getByRole('region', { name: /ideas para entender los retos|ideas behind the challenges/i })
    await expect(theory.locator('details')).toHaveCount(5)
    for (const item of await theory.locator('details').all()) {
      await item.locator('summary').click()
      const answer = item.locator('p')
      await expect(answer).toBeVisible()
      expect((await answer.innerText()).match(/[.!?](?:\s|$)/g)?.length).toBeLessThanOrEqual(2)
    }
    const device = page.getByRole('region', { name: /se queda en este dispositivo|stays on this device/i })
    await expect(device.getByText(/espacio usado en este dispositivo|space used on this device/i)).toBeVisible()
    const privacy = /tus fotos, tu modelo entrenado|your photos, your trained model/i
    await expect(device.getByText(privacy)).toBeVisible()
    await expect(page.getByText(privacy)).toHaveCount(1)
  })

  test('uses one project card and preserves older project answers', async ({ page }) => {
    await page.addInitScript(() => {
      if (!localStorage.getItem('ml4g.projectQuestions')) {
        localStorage.setItem('ml4g.projectQuestions', JSON.stringify({
          decides: 'Clasificar residuos',
          technology: 'Un clasificador de fotos',
          xaiInProject: 'Esta pregunta ya no se muestra',
        }))
      }
    })
    await page.goto('/questionnaires')
    const quizLinks = page.locator('main a[href^="/quiz"], main a[href="/project-xai"]')
    await expect(quizLinks).toHaveText([/cuestionario inicial|initial quiz/i, /mi ficha de proyecto|my project card/i, /cuestionario final|final quiz/i])
    await page.setViewportSize({ width: 1024, height: 800 })
    const desktopRows = await quizLinks.evaluateAll((links) => links.map((link) => link.getBoundingClientRect().top))
    expect(new Set(desktopRows).size).toBe(1)
    await page.setViewportSize({ width: 320, height: 800 })
    const mobileRows = await quizLinks.evaluateAll((links) => links.map((link) => link.getBoundingClientRect().top))
    expect(new Set(mobileRows).size).toBe(3)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)
    await page.getByRole('link', { name: /mi ficha de proyecto|my project card/i }).click()
    await expect(page).toHaveURL(/project-xai$/)
    await expect(page.locator('label').filter({ has: page.locator('textarea') }).getByText(/^(por ejemplo|for example):/i)).toHaveCount(6)
    const decision = page.getByLabel(/qué decide o recomienda tu proyecto|what does your project decide or recommend/i)
    const technology = page.getByLabel(/qué tipo de tecnología usas|what kind of technology do you use/i)
    await expect(technology).toHaveValue('Un clasificador de fotos')
    await expect(decision).toHaveValue('Clasificar residuos')
    await decision.fill('Elegir el contenedor')
    await technology.fill('Modelo de imágenes')
    await page.reload()
    await expect(decision).toHaveValue('Elegir el contenedor')
    await expect(technology).toHaveValue('Modelo de imágenes')
    await expect(page.getByText('Esta pregunta ya no se muestra')).toHaveCount(0)
  })

  test('sends the project questionnaire only after consent', async ({ page }) => {
    let submitted: Record<string, unknown> | undefined
    await page.route('**/runtime-config.js', (route) => route.fulfill({
      contentType: 'application/javascript',
      body: 'window.__MLX_CONFIG__ = { questionnaireApiUrl: window.location.origin };',
    }))
    await page.route('**/api/project-submissions', async (route) => {
      submitted = route.request().postDataJSON() as Record<string, unknown>
      await route.fulfill({ status: 201, contentType: 'application/json', body: '{"saved":true}' })
    })
    await page.goto('/questionnaires')
    await page.getByRole('link', { name: /mi ficha de proyecto|my project card/i }).click()
    await page.getByLabel(/qué decide o recomienda tu proyecto|what does your project decide or recommend/i).fill('Clasificar residuos')
    await page.getByLabel(/qué tipo de tecnología usas|what kind of technology do you use/i).fill('Clasificador de imágenes')
    const send = page.getByRole('button', { name: /enviar cuestionario del proyecto|send project questionnaire/i })
    await expect(send).toBeDisabled()
    await page.getByLabel(/acepto enviar esta copia|i agree to send this copy/i).check()
    await send.click()
    await expect(page.getByRole('status')).toContainText(/cuestionario enviado|questionnaire sent/i)
    expect(submitted?.consentGiven).toBe(true)
    expect(submitted?.projectCard).toMatchObject({ technology: 'Clasificador de imágenes', decides: 'Clasificar residuos' })
  })
})

test.describe('learning questionnaire', () => {
  test('sends the complete quiz attempt only after explicit consent', async ({ page }) => {
    let submitted: Record<string, unknown> | undefined
    let requestCount = 0
    await page.route('**/runtime-config.js', (route) => route.fulfill({
      contentType: 'application/javascript',
      body: 'window.__MLX_CONFIG__ = { questionnaireApiUrl: window.location.origin };',
    }))
    await page.route('**/api/quiz-submissions', async (route) => {
      requestCount++
      submitted = route.request().postDataJSON() as Record<string, unknown>
      await route.fulfill({ status: 201, contentType: 'application/json', body: '{"saved":true}' })
    })

    await page.goto('/quiz?phase=pre')
    await page.getByLabel(/tu código|your code/i).fill('AB12')
    await page.locator('summary').filter({ hasText: /código del grupo|group code/i }).click()
    await page.getByLabel(/código del grupo|group code/i).fill('GROUP1')
    await page.getByRole('button', { name: /empezar|^start$/i }).click()
    await page.getByTestId('quiz-l1').locator('input[value="4"]').check()
    await expect(page.locator('[data-testid^="quiz-l"]')).toHaveCount(4)
    await expect(page.locator('[data-testid^="quiz-q"]')).toHaveCount(0)
    await resultButton(page).click()
    await page.getByText(/enviar a google cloud \(opcional\)|send to google cloud \(optional\)/i).click()
    await page.getByRole('combobox', { name: /selecciona tu país|select your country/i }).selectOption('ES')
    const send = page.getByRole('button', { name: /enviar respuestas|send answers/i })
    await expect(send).toBeDisabled()
    expect(requestCount).toBe(0)
    await page.getByLabel(/acepto enviar el resultado|i agree to send the result/i).check()
    await expect(send).toBeDisabled()
    await page.getByRole('spinbutton', { name: /año de nacimiento|birth year/i }).fill('2012')
    await send.click()

    await expect(page.getByRole('status')).toContainText(/respuestas enviadas|answers sent/i)
    expect(requestCount).toBe(1)
    expect(submitted).toMatchObject({
      participant: 'AB12',
      group: 'GROUP1',
      answers: {},
      likert: { l1: 4, l2: null, l3: null, l4: null },
      openAnswer: '',
      countryCode: 'ES',
      birthYear: 2012,
      consentGiven: true,
    })
    const savedAttempts = await page.evaluate(() => localStorage.getItem('ml4g.quizAttempts'))
    expect(JSON.parse(savedAttempts ?? '[]')).toHaveLength(1)
  })

  test('selects either level from the final questionnaire and keeps both drafts', async ({ page }) => {
    const key = `ml4g.quizDraft.${QUIZ_VERSION}.post`
    await page.addInitScript((legacyKey) => {
      if (localStorage.getItem('quiz-legacy-seeded')) return
      localStorage.setItem(legacyKey, JSON.stringify({
        participant: 'ADVANCED', group: '', quizType: 'advanced',
        startedAt: '2026-11-28T12:00:00Z', step: 1,
        answers: { q1: 'c' }, likert: {}, openAnswer: '',
      }))
      localStorage.setItem('quiz-legacy-seeded', '1')
    }, key)

    await page.goto('/questionnaires')
    const finalQuiz = page.getByRole('link', { name: /cuestionario final|final quiz/i })
    const basic = page.getByRole('radio', { name: /cuestionario básico|basic questionnaire/i })
    const advanced = page.getByRole('radio', { name: /cuestionario avanzado|advanced questionnaire/i })
    const resume = page.getByRole('button', { name: /^(continuar|continue)$/i })
    const back = page.getByRole('link', { name: /volver a (los )?cuestionarios|back to questionnaires/i })

    await finalQuiz.click()
    await expect(page).toHaveURL(/phase=post$/)
    await expect(basic).toBeVisible()
    await expect(advanced).toBeChecked()
    await expect(page.getByText(/para (el )?profesorado|for teachers/i)).toHaveCount(0)
    await page.getByRole('region', { name: /tu recorrido|learning path/i })
      .getByRole('link', { name: /cuestionario final|final quiz/i }).click()
    await expect(page.getByTestId('quiz-q1')).toContainText(/96 %|96%/)
    await expect(page.getByTestId('quiz-q1').locator('input[value="c"]')).toBeChecked()

    await back.click()
    await finalQuiz.click()
    await basic.check()
    await page.getByRole('region', { name: /tu recorrido|learning path/i })
      .getByRole('link', { name: /cuestionario final|final quiz/i }).click()
    await expect(page.getByRole('heading', { name: /revisa lo que has aprendido|review what you have learned/i })).toBeVisible()
    await nextQuestionBlock(page).click()
    await expect(page.getByTestId('quiz-q1')).not.toContainText(/96 %|96%/)
    await expect(page.getByTestId('quiz-q1')).toContainText(/recomienda una actividad|recommends an activity/i)
    await page.getByTestId('quiz-q1').locator('input[value="a"]').check()

    await back.click()
    await finalQuiz.click()
    await advanced.check()
    await resume.click()
    await expect(page.getByTestId('quiz-q1').locator('input[value="c"]')).toBeChecked()
    await back.click()
    await finalQuiz.click()
    await basic.check()
    await resume.click()
    await expect(page.getByTestId('quiz-q1').locator('input[value="a"]')).toBeChecked()
  })

  test('shows the learning path and lets the learner copy a generated code', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText(value: string) {
            sessionStorage.setItem('copiedQuizCode', value)
            return Promise.resolve()
          },
        },
      })
    })
    await page.goto('/quiz?phase=pre')
    await expect(page.getByRole('heading', { name: /cuestionario inicial|initial quiz/i })).toBeVisible()
    const path = page.getByRole('region', { name: /tu recorrido|learning path/i })
    await expect(path.getByRole('listitem')).toHaveText([
      /cuestionario inicial|initial quiz/i,
      /ver los labs|see the labs/i,
      /mi ficha de proyecto|my project card/i,
      /cuestionario final|final quiz/i,
    ])
    await expect(path.locator('[aria-current="step"]')).toHaveText(/cuestionario inicial|initial quiz/i)
    const codeInput = page.getByRole('textbox', { name: /tu código|your code/i })
    await expect(codeInput).toHaveValue('')
    await expect(codeInput).toHaveAccessibleDescription(/ocho caracteres|eight-character/i)

    await path.getByRole('link', { name: /cuestionario inicial|initial quiz/i }).click()
    await resultButton(page).click()
    const result = page.getByTestId('quiz-done')
    const code = result.locator('code')
    await expect(code).toHaveText(/^[0-9A-F]{8}$/)
    await result.getByRole('button', { name: /copiar código|copy code/i }).click()
    expect(await page.evaluate(() => sessionStorage.getItem('copiedQuizCode'))).toBe(await code.innerText())
    await expect(result.getByRole('heading', { name: /elige un laboratorio|choose a lab/i })).toBeVisible()
    const resultSections = await result.locator(':scope > *').allTextContents()
    const downloads = resultSections.findIndex((text) => /descargar respuestas|download answers/i.test(text))
    const research = resultSections.findIndex((text) => /enviar a google cloud|send to google cloud/i.test(text))
    const labs = resultSections.findIndex((text) => /elige un laboratorio|choose a lab/i.test(text))
    expect(downloads).toBeGreaterThanOrEqual(0)
    expect(research).toBeGreaterThan(downloads)
    expect(labs).toBeGreaterThan(research)
    const cvLab = result.locator('a[href="/lab"]')
    await expect(cvLab).toHaveAttribute('href', '/lab')
    await cvLab.click()
    await expect(page.getByRole('tab', { name: /herramientas|tools/i })).toHaveAttribute('aria-selected', 'true')

    await page.goto('/quiz?phase=post')
    await expect(page.getByRole('textbox', { name: /tu código|your code/i }))
      .toHaveAccessibleDescription(/este mismo navegador|in this browser/i)
  })

  test('resumes drafts and repeats the initial questions before the final test', async ({ page }) => {
    let submitted: Record<string, unknown> | undefined
    await page.route('**/runtime-config.js', (route) => route.fulfill({
      contentType: 'application/javascript',
      body: 'window.__MLX_CONFIG__ = { questionnaireApiUrl: window.location.origin };',
    }))
    await page.route('**/api/quiz-submissions', async (route) => {
      submitted = route.request().postDataJSON() as Record<string, unknown>
      await route.fulfill({ status: 201, contentType: 'application/json', body: '{"saved":true}' })
    })
    await page.goto('/quiz?phase=pre')
    await page.getByLabel(/tu código|your code/i).fill('ab 12')
    await expect(page.getByLabel(/tu código|your code/i)).toHaveValue('AB12')
    await page.getByRole('button', { name: /empezar|^start$/i }).click()
    const initialQuestions = await page.locator('[data-testid^="quiz-l"] legend').allTextContents()
    await page.getByTestId('quiz-l1').locator('input[value="3"]').check()
    await page.getByTestId('quiz-l2').locator('input[value="4"]').check()
    await page.reload()
    await expect(page.getByTestId('quiz-l1').locator('input[value="3"]')).toBeChecked()
    await expect(page.getByRole('status')).toContainText(/2 de 4|2 of 4/)
    await resultButton(page).click()
    await expect(page.getByTestId('quiz-done')).toBeVisible()
    const llmLab = page.getByTestId('quiz-done').locator('a[href="/lab-llm"]')
    await expect(llmLab).toHaveAttribute('href', '/lab-llm')
    await page.getByText(/descargar respuestas|download answers/i, { exact: true }).click()
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: /descargar resultado|download result/i }).click()
    expect((await download).suggestedFilename()).toBe('cuestionario-AB12-pre.csv')
    await page.getByText(/enviar a google cloud \(opcional\)|send to google cloud \(optional\)/i).click()
    const year = page.getByRole('spinbutton', { name: /año de nacimiento|birth year/i })
    await expect(year).toBeVisible()
    await expect(year).toHaveValue('')
    await year.fill('2012')
    await page.getByRole('combobox', { name: /selecciona tu país|select your country/i }).selectOption('ES')
    await expect(page.getByRole('button', { name: /enviar respuestas|send answers/i })).toBeDisabled()
    await llmLab.click()
    await expect(page).toHaveURL(/lab-llm\/tools$/)
    await expect(page.getByRole('tab', { name: /herramientas|tools/i })).toHaveAttribute('aria-selected', 'true')

    await page.goto('/quiz?phase=post')
    await page.getByLabel(/tu código|your code/i).fill('AB12')
    await page.getByRole('button', { name: /empezar|^start$/i }).click()
    expect(await page.locator('[data-testid^="quiz-l"] legend').allTextContents()).toEqual(initialQuestions)
    await expect(page.getByTestId('quiz-l1').locator('input[value="3"]')).not.toBeChecked()
    await page.getByTestId('quiz-l1').locator('input[value="5"]').check()
    await nextQuestionBlock(page).click()
    await page.getByRole('button', { name: /^(anterior|back)$/i }).click()
    await expect(page.getByTestId('quiz-l1').locator('input[value="5"]')).toBeChecked()
    await nextQuestionBlock(page).click()
    for (const block of [[1, 2, 3, 4], [5, 6, 7, 8], [9, 10]]) {
      for (const item of block) {
        await page.getByTestId(`quiz-q${item}`).locator(`input[value="${item === 1 ? 'b' : 'idk'}"]`).check()
      }
      if (block[0] !== 9) await nextQuestionBlock(page).click()
    }
    await resultButton(page).click()
    await expect(page.getByTestId('quiz-score')).toHaveText(/1 de 10|1 of 10/)
    await expect(page.getByTestId('quiz-done').getByRole('link', { name: /mi ficha de proyecto|my project card/i })).toHaveCount(0)
    await expect(page.getByText(/enviar a google cloud \(opcional\)|send to google cloud \(optional\)/i)).toBeVisible()
    await expect(page.getByRole('link', { name: /¿qué palabra viene después\?|which word comes next/i })).toHaveCount(0)
    await expect(page.getByRole('combobox', { name: /selecciona tu país|select your country/i })).toBeHidden()
    await page.getByText(/enviar a google cloud \(opcional\)|send to google cloud \(optional\)/i).click()
    await page.getByRole('combobox', { name: /selecciona tu país|select your country/i }).selectOption('ES')
    await page.getByLabel(/acepto enviar el resultado|i agree to send the result/i).check()
    await expect(page.getByRole('button', { name: /enviar respuestas|send answers/i })).toBeDisabled()
    await page.getByRole('spinbutton', { name: /año de nacimiento|birth year/i }).fill('2012')
    await page.getByRole('button', { name: /enviar respuestas|send answers/i }).click()
    await expect(page.getByRole('status')).toContainText(/respuestas enviadas|answers sent/i)
    expect(submitted).toMatchObject({ phase: 'post', consentGiven: true, likert: { l1: 5 }, openAnswer: '' })
  })

  for (const level of ['basic', 'advanced'] as const) {
    test(`sends an incomplete ${level} final quiz after consent`, async ({ page }) => {
      let submitted: Record<string, unknown> | undefined
      await page.route('**/runtime-config.js', (route) => route.fulfill({
        contentType: 'application/javascript',
        body: 'window.__MLX_CONFIG__ = { questionnaireApiUrl: window.location.origin };',
      }))
      await page.route('**/api/quiz-submissions', async (route) => {
        submitted = route.request().postDataJSON() as Record<string, unknown>
        await route.fulfill({ status: 201, contentType: 'application/json', body: '{"saved":true}' })
      })
      await page.goto('/quiz?phase=pre')
      await page.getByRole('button', { name: /empezar|^start$/i }).click()
      const initialQuestions = await page.locator('[data-testid^="quiz-l"] legend').allTextContents()
      expect(initialQuestions).toHaveLength(4)
      await page.goto('/quiz?phase=post')
      await page.getByLabel(level === 'advanced' ? /avanzado|advanced/i : /básico|basic/i).check()
      await page.getByRole('button', { name: /empezar|^start$/i }).click()
      await expect(page.locator('[data-testid^="quiz-l"]')).toHaveCount(4)
      expect(await page.locator('[data-testid^="quiz-l"] legend').allTextContents()).toEqual(initialQuestions)
      await page.getByTestId('quiz-l3').locator('input[value="2"]').check()
      await nextQuestionBlock(page).click()
      if (level === 'advanced') await expect(page.getByTestId('quiz-q1')).toContainText(/96 %|96%/)
      const answer = level === 'advanced' ? 'c' : 'b'
      await page.getByTestId('quiz-q1').locator(`input[value="${answer}"]`).check()
      for (let step = 0; step < 2; step++) await nextQuestionBlock(page).click()
      await resultButton(page).click()
      await expect(page.getByTestId('quiz-score')).toHaveText(/1 de 10|1 of 10/)
      await page.getByText(/revisar mis respuestas|review my answers/i).click()
      await expect(page.getByTestId('quiz-done').locator('ol li')).toHaveCount(10)
      await page.getByText(/enviar a google cloud \(opcional\)|send to google cloud \(optional\)/i).click()
      await page.getByRole('combobox', { name: /selecciona tu país|select your country/i }).selectOption('ES')
      await page.getByRole('spinbutton', { name: /año de nacimiento|birth year/i }).fill('2012')
      const send = page.getByRole('button', { name: /enviar respuestas|send answers/i })
      await expect(send).toBeDisabled()
      await page.getByLabel(/acepto enviar el resultado|i agree to send the result/i).check()
      await send.click()
      await expect(page.getByRole('status')).toContainText(/respuestas enviadas|answers sent/i)
      expect(submitted).toMatchObject({ phase: 'post', quizType: level, answers: { q1: answer }, likert: { l3: 2 }, birthYear: 2012, consentGiven: true })
      expect(submitted?.answers).toEqual({
        q1: answer,
        ...Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`q${i + 2}`, null])),
      })
    })
  }
})

test.describe('Lab CV tabs', () => {
  test('tools, challenges and missions show the prepared challenge photos', async ({ page }) => {
    await page.goto('/lab')
    await expect(page.getByRole('heading', { level: 1, name: 'Lab CV' })).toBeVisible()
    await expect(page.locator('#main header').first().locator('img')).toHaveAttribute(
      'src',
      '/icons/lab-cv-search.png',
    )
    const tools = page.getByRole('tab', { name: /herramientas|tools/i })
    await tools.focus()
    await page.keyboard.press('ArrowRight')
    const challenges = page.getByRole('tab', { name: /retos|challenges/i })
    await expect(challenges).toBeFocused()
    await expect(challenges).toHaveAttribute('aria-selected', 'true')
    const cracks = page.getByTestId('cv-challenge-concrete_crack')
    const pneumonia = page.getByTestId('cv-challenge-pneumonia')
    await expect(page.getByTestId('cv-challenge-huskyWolf')).toContainText(/al animal o al fondo|the animal or the background/i)
    await expect(cracks).toContainText(/aciertos por clase|accuracy by class/i)
    await expect(page.getByTestId('cv-challenge-dogChicken')).toContainText(/en la forma, en la textura o en el fondo|shape, texture, or background/i)
    await expect(pneumonia).toContainText(/qué zonas de la radiografía|which areas of the x-ray/i)
    const hintText = pneumonia.getByText(/solo las radiografías con neumonía|only the pneumonia x-rays/i)
    await expect(hintText).toBeHidden()
    await pneumonia.getByText(/pista para después|hint for after/i).click()
    await expect(hintText).toBeVisible()
    await expect(cracks).toContainText(/25 fotos preparadas|25 prepared photos/)
    await expect(pneumonia).toContainText(/40 fotos preparadas|40 prepared photos/)
    await expect(cracks.getByTestId('cv-challenge-missing')).toHaveCount(0)
    await expect(pneumonia.getByTestId('cv-challenge-missing')).toHaveCount(0)

    await page.getByRole('tab', { name: /misiones|missions/i }).click()
    await page.getByTestId('cv-mission-shortcut').getByRole('checkbox').check()
    await page.reload()
    await page.getByRole('tab', { name: /misiones|missions/i }).click()
    await expect(page.getByTestId('cv-mission-shortcut').getByRole('checkbox')).toBeChecked()
    await page
      .getByTestId('cv-mission-shortcut')
      .getByRole('button', { name: /retos|challenges/i })
      .click()
    await expect(page.getByRole('tab', { name: /retos|challenges/i })).toHaveAttribute(
      'aria-selected',
      'true',
    )
  })

  test('keeps the Challenges tab when a project already exists', async ({ page }) => {
    await page.goto('/lab')
    const name = 'Proyecto de prueba'
    await page.getByRole('textbox', { name: /nombre del proyecto|project name/i }).fill(name)
    await page.getByRole('button', { name: /nuevo proyecto|new project/i }).click()
    await expect(page.getByRole('heading', { name })).toBeVisible()
    const projectId = new URL(page.url()).pathname.slice('/lab/'.length)

    await page.goto('/lab/challenges')
    await expect(page).toHaveURL(/\/lab\/challenges$/)
    await expect(page.getByRole('tab', { name: /retos|challenges/i })).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByTestId('cv-challenge-concrete_crack')).toContainText(/25 fotos preparadas|25 prepared photos/)
    await page.getByRole('tab', { name: /herramientas|tools/i }).click()
    await expect(page.getByRole('heading', { name })).toBeVisible()

    await page.evaluate((id) => {
      localStorage.setItem('ml4g.cvChallengeProjects', JSON.stringify({ [id]: 'pneumonia' }))
    }, projectId)
    await page.goto('/lab/challenges/pneumonia')
    const challenge = page.getByRole('tabpanel', { name: /retos|challenges/i })
    await expect(challenge.getByText(/qué zonas de la radiografía|which areas of the x-ray/i)).toBeVisible()
    await expect(challenge.getByRole('button', { name: /^(prueba|test) \d+$/i })).toHaveCount(8)
    await expect(challenge.getByRole('button', { name: /^(prueba|test) 4$/i }).locator('img'))
      .toHaveAttribute('src', /TEST_SANA_NORMAL2-IM-0110-0001\.jpg$/)
    await expect(challenge.getByRole('navigation', { name: /ruta de navegación|breadcrumb/i })).toContainText('Lab CV')
    await challenge.getByRole('button', { name: /volver a los retos|back to the challenges/i }).click()
    await expect(page).toHaveURL(/\/lab\/challenges$/)
    await expect(page.getByTestId('cv-challenge-pneumonia')).toBeVisible()
  })

  test('every screen has a URL, «atrás» works and old URLs redirect', async ({ page }) => {
    await page.goto('/lab')
    await expect(page).toHaveURL(/\/lab\/tools$/)
    await page.getByRole('tab', { name: /retos|challenges/i }).click()
    await expect(page).toHaveURL(/\/lab\/challenges$/)
    await page.getByRole('tab', { name: /misiones|missions/i }).click()
    await expect(page).toHaveURL(/\/lab\/missions$/)

    await page.goBack()
    await expect(page).toHaveURL(/\/lab\/challenges$/)
    await expect(page.getByRole('tab', { name: /retos|challenges/i })).toHaveAttribute('aria-selected', 'true')
    await page.reload()
    await expect(page.getByRole('tab', { name: /retos|challenges/i })).toHaveAttribute('aria-selected', 'true')

    await page.goto('/lab/missions')
    await page.getByTestId('cv-mission-teach').getByRole('button', { name: /herramientas|tools/i }).click()
    await expect(page).toHaveURL(/\/lab\/tools$/)
    await page.goBack()
    await expect(page).toHaveURL(/\/lab\/missions$/)

    await page.goto('/lab?tab=missions')
    await expect(page).toHaveURL(/\/lab\/missions$/)
    await page.goto('/lab-llm')
    await expect(page).toHaveURL(/\/lab-llm\/tools$/)
    await page.getByRole('tab', { name: /misiones|missions/i }).click()
    await expect(page).toHaveURL(/\/lab-llm\/missions$/)
    await page.goBack()
    await expect(page).toHaveURL(/\/lab-llm\/tools$/)
  })

  test('a mission opens Tools without a challenge project and the language keeps the screen', async ({ page }) => {
    await page.goto('/lab/tools')
    await page.getByRole('textbox', { name: /nombre del proyecto|project name/i }).fill('Mi proyecto')
    await page.getByRole('button', { name: /nuevo proyecto|new project/i }).click()
    await expect(page.getByRole('heading', { name: 'Mi proyecto' })).toBeVisible()
    const ownId = new URL(page.url()).pathname.slice('/lab/'.length)

    // The only project came from a challenge, so «Herramientas» must not open it.
    await page.evaluate((id) => {
      localStorage.setItem('ml4g.cvChallengeProjects', JSON.stringify({ [id]: 'pneumonia' }))
    }, ownId)
    await page.goto('/lab/missions')
    await page.getByTestId('cv-mission-teach').getByRole('button', { name: /herramientas|tools/i }).click()
    await expect(page).toHaveURL(/\/lab\/tools$/)
    await expect(page.getByRole('textbox', { name: /nombre del proyecto|project name/i })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Mi proyecto' })).toHaveCount(0)

    await page.getByRole('combobox', { name: /idioma|language/i }).selectOption('en')
    await expect(page).toHaveURL(/\/lab\/tools$/)
  })
})
