import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { LAB_MODELS } from '@/features/llmLab/models'

const repositoryRoot = new URL('../../', import.meta.url)
const netlifyConfig = readFileSync(fileURLToPath(new URL('netlify.toml', repositoryRoot)), 'utf8')
const nginxConfig = readFileSync(
  fileURLToPath(new URL('docker/nginx-security-headers.conf', repositoryRoot)),
  'utf8',
)

describe('Model download network policy', () => {
  it.each([
    ['Netlify', netlifyConfig],
    ['Docker Nginx', nginxConfig],
  ])('%s allows connections from any origin for model downloads', (_name, config) => {
    expect(config).toMatch(/connect-src\s+\*/)
  })
})

describe('local model download script', () => {
  const script = readFileSync(fileURLToPath(new URL('scripts/fetch-llm.mjs', repositoryRoot)), 'utf8')

  it.each(Object.values(LAB_MODELS))('fetches the weights the lab loads for $repo', ({ repo, dtype }) => {
    const weights = dtype === 'fp32' ? 'model' : 'model_quantized'
    expect(script).toContain(`id: '${repo}', weights: '${weights}'`)
  })
})
