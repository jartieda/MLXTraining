import { expect, test, type Page } from '@playwright/test'

/** Phones and low-memory devices wait for the learner to accept each download. */
async function acceptDownloads(page: Page): Promise<void> {
  await page.addInitScript(() => {
    new MutationObserver(() => {
      const button = [...document.querySelectorAll('button')].find(b => /^(Descargar|Download) \(/.test(b.textContent ?? ''))
      button?.click()
    }).observe(document, { childList: true, subtree: true })
  })
}

async function mockQwenCpuLoad(page: Page, failGpu = false): Promise<void> {
  await page.route(/\/onnx\.worker(?:-[^/]+)?\.(?:js|ts)(?:\?|$)/, route => route.fulfill({
    contentType: 'application/javascript',
    body: `
      self.onmessage = ({ data }) => {
        if (data.type !== 'load') return
        if (${failGpu} && data.backend === 'gpu') {
          self.postMessage({ error: 'Failed to fetch', retryable: !data.bypassCache })
          return
        }
        self.postMessage(data.model === 'qwen' ? { result: undefined } : { error: 'Expected Qwen' })
      }
    `,
  }))
}

test('loads Qwen automatically on a CPU-only device and reports the engine', async ({ page }) => {
  const downloads: string[] = []
  page.on('request', request => {
    if (request.url().includes('huggingface.co')) downloads.push(request.url())
  })
  await mockQwenCpuLoad(page)
  await acceptDownloads(page)
  await page.addInitScript(() => Object.defineProperty(navigator, 'gpu', { value: undefined }))
  await page.goto('/lab-llm')

  const ready = page.getByText(/(?:Modelo listo en la CPU|Model ready on the CPU): Qwen 2.5/)
  await expect(ready).toBeVisible()
  await expect(page.getByRole('button', { name: 'Qwen', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('button', { name: 'GPU (WebGPU)', exact: true })).toHaveCount(0)
  expect(downloads).toEqual([])

  await page.getByRole('button', { name: 'Gemma', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Qwen', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(ready).toBeVisible()
  await expect(page.locator('#llm-prompts').getByRole('status')).toContainText(/webgpu.*qwen.*cpu/i)
})

test('automatically falls back to CPU when WebGPU exists but its model download fails', async ({ page }) => {
  await mockQwenCpuLoad(page, true)
  await acceptDownloads(page)
  await page.addInitScript(() => Object.defineProperty(navigator, 'gpu', {
    value: { requestAdapter: () => Promise.resolve({}) },
  }))
  await page.goto('/lab-llm')
  await expect(page.getByText(/(?:Modelo listo en la CPU|Model ready on the CPU): Qwen 2.5/)).toBeVisible()
  await expect(page.locator('#llm-prompts').getByRole('status')).toContainText(/qwen.*cpu/i)
})

test('on a phone, downloads nothing until the learner accepts', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'Only phones and low-memory devices are asked')
  let workers = 0
  page.on('worker', () => workers++)
  await mockQwenCpuLoad(page)
  await page.addInitScript(() => Object.defineProperty(navigator, 'gpu', { value: undefined }))
  await page.goto('/lab-llm')

  const accept = page.getByRole('button', { name: /(?:Descargar|Download) \(519 MB\)/ }).first()
  await expect(accept).toBeVisible()
  expect(workers).toBe(0)
  await accept.click()
  await expect(page.getByText(/(?:Modelo listo en la CPU|Model ready on the CPU): Qwen 2.5/)).toBeVisible()
})
