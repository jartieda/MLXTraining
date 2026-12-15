import { expect, test } from '@playwright/test'

test('lessons work locally without accounts or analytics', async ({ page }) => {
  const externalRequests: string[] = []
  await page.addInitScript(() => localStorage.setItem('ml4g.analytics-consent', 'granted'))
  page.on('request', (request) => {
    if (/googletagmanager|google-analytics|supabase/i.test(request.url())) externalRequests.push(request.url())
  })

  await page.goto('/lessons/what-the-model-sees')
  const step = page.getByRole('checkbox').first()
  await step.check()
  const reflection = page.getByRole('textbox').first()
  await reflection.fill('A local reflection')
  await expect(page.getByTestId(/reflection-status-/).first()).toContainText(/guardado|saved/i)
  await page.reload()
  await expect(page.getByRole('checkbox').first()).toBeChecked()
  await expect(page.getByRole('textbox').first()).toHaveValue('A local reflection')
  await expect(page.getByRole('link', { name: /sign in|iniciar sesión|administration|administración/i })).toHaveCount(0)

  for (const route of ['/login', '/redeem', '/reset', '/classroom', '/admin']) {
    await page.goto(route)
    await expect(page.getByRole('heading', { name: /page does not exist|página no existe/i })).toBeVisible()
  }
  expect(externalRequests).toEqual([])
})
