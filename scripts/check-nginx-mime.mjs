import { execFileSync } from 'node:child_process'
import { readdir } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const assets = await readdir('dist/assets')
const modules = assets.filter((name) => /^ort-wasm-simd-threaded.*\.mjs$/.test(name))
const wasm = assets.filter((name) => /^ort-wasm-simd-threaded.*\.wasm$/.test(name))
for (const extension of ['mjs', 'wasm']) {
  for (const variant of ['', '.asyncify']) {
    const prefix = `ort-wasm-simd-threaded${variant}-`
    assert.ok(
      assets.some((name) => name.startsWith(prefix) && name.endsWith(`.${extension}`)),
      `Missing ${prefix}*.${extension} in the build`,
    )
  }
}
const javascript = assets.find((name) => /^index-.*\.js$/.test(name))
const css = assets.find((name) => /^index-.*\.css$/.test(name))
assert.ok(javascript, 'Missing application JavaScript')
assert.ok(css, 'Missing application CSS')

const container = execFileSync('docker', [
  'run', '-d', '--rm', '-p', '127.0.0.1::8080',
  '-v', `${resolve('docker/nginx.conf')}:/etc/nginx/conf.d/default.conf:ro`,
  '-v', `${resolve('docker/nginx-security-headers.conf')}:/etc/nginx/snippets/nginx-security-headers.conf:ro`,
  '-v', `${resolve('dist')}:/usr/share/nginx/html:ro`,
  'nginx:1.27-alpine',
], { encoding: 'utf8' }).trim()

try {
  const mapping = execFileSync('docker', ['port', container, '8080/tcp'], { encoding: 'utf8' }).trim()
  const port = Number(mapping.split(':').pop())
  assert.ok(port > 0, `Invalid Docker port mapping: ${mapping}`)
  const base = `http://127.0.0.1:${port}`

  let response
  for (let attempt = 0; attempt < 50; attempt++) {
    try {
      response = await fetch(base)
      break
    } catch (error) {
      if (attempt === 49) throw error
      await delay(100)
    }
  }
  assert.equal(response.status, 200)
  assert.match(response.headers.get('content-type') ?? '', /^text\/html\b/)

  for (const [files, contentType] of [
    [modules, /^text\/javascript\b/],
    [wasm, /^application\/wasm\b/],
    [[javascript], /^(?:application|text)\/javascript\b/],
    [[css], /^text\/css\b/],
  ]) {
    for (const file of files) {
      const result = await fetch(`${base}/assets/${file}`, { method: 'HEAD' })
      assert.equal(result.status, 200, file)
      assert.match(result.headers.get('content-type') ?? '', contentType, file)
      assert.equal(result.headers.get('x-content-type-options'), 'nosniff', file)
    }
  }
  console.log('Nginx serves ONNX modules and WASM with the expected MIME types.')
} finally {
  execFileSync('docker', ['stop', container], { stdio: 'ignore' })
}
