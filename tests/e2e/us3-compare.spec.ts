import { test, expect, type Page } from '@playwright/test'

async function trainAndFreeze(page: Page): Promise<void> {
  await page.goto('/projects')
  await page.getByRole('button', { name: /new project|nuevo proyecto/i }).click()
  await page.getByLabel(/project name|nombre del proyecto/i).fill('Explanation test')
  await page.getByRole('button', { name: /^save$|^guardar$/i }).click()

  for (const [name, files] of [
    ['Stripes', ['class-stripes-h-0.png', 'class-stripes-h-1.png', 'class-stripes-h-2.png']],
    ['Circles', ['class-circle-0.png', 'class-circle-1.png', 'class-circle-2.png']],
  ] as const) {
    await page.getByRole('button', { name: /add a class|añadir una clase/i }).click()
    await page.getByLabel(/class name|nombre de la clase/i).fill(name)
    await page.keyboard.press('Enter')
    await page.getByRole('radio', { name: new RegExp(name, 'i') }).click()
    await expect(page.getByRole('button', { name: /choose photos|elegir fotos/i })).toBeEnabled({ timeout: 120_000 })
    await page.locator('#upload-samples-input').setInputFiles(files.map((file) => `tests/fixtures/${file}`))
    await expect(page.getByText(/added 3 photos|se han añadido 3 fotos/i)).toBeVisible({ timeout: 60_000 })
  }

  await page.getByRole('button', { name: /^train$|^entrenar$/i }).click()
  await expect(page.getByText(/trained\.|entrenado\./i)).toBeVisible({ timeout: 120_000 })
  await page.getByRole('button', { name: /turn on the camera|encender la cámara/i }).click()
  await page.getByRole('button', { name: /freeze this frame|congelar esta imagen/i }).click()
}

test('both methods independently explain multiple classes', async ({ page }) => {
  test.setTimeout(600_000)
  await trainAndFreeze(page)
  const gradient = page.getByRole('region', { name: /gradient method|método del gradiente/i })
  const occlusion = page.getByRole('region', { name: /occlusion method|método de oclusión/i })
  await expect(gradient).toBeVisible()
  await expect(occlusion).toBeVisible()
  await expect(page.getByRole('heading', { name: /compare two explanations|compara dos explicaciones/i })).toHaveCount(0)

  for (const [method, description] of [[gradient, 'heatmap-description'], [occlusion, 'occlusion-description']] as const) {
    await method.getByRole('checkbox', { name: 'Circles' }).check()
    for (const name of ['Stripes', 'Circles']) {
      const card = method.getByRole('region', { name })
      await card.getByRole('button', { name: /show me why|muéstrame por qué/i }).click()
      await expect(card.getByTestId(description)).toBeVisible({ timeout: 300_000 })
    }
  }
})
