// Prepare local ONNX models under the same origin as the lab.
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { access, mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const exec = promisify(execFile)
const root = fileURLToPath(new URL('../public/models/', import.meta.url))
// Keep in step with LAB_MODELS in src/features/llmLab/models.ts.
const MODELS = {
  qwen: { id: 'onnx-community/Qwen2.5-0.5B-Instruct', weights: 'model_quantized' },
  gemma: { id: 'onnx-community/gemma-3-270m-it-ONNX', weights: 'model' },
  llama: { id: 'onnx-community/Llama-3.2-1B-Instruct-ONNX', weights: 'model_quantized' },
}

// All models by default, or only those named: `npm run fetch:llm -- qwen gemma`.
const requested = process.argv.slice(2)
const unknown = requested.filter(name => !Object.hasOwn(MODELS, name))
if (unknown.length > 0) throw Error('Unknown model: ' + unknown.join(', ') + '. Use ' + Object.keys(MODELS).join(', '))
const names = requested.length > 0 ? requested : Object.keys(MODELS)

async function fetchModel({ id, weights }) {
  const dest = path.join(root, id)
  if (await access(path.join(dest, 'ready.json')).then(() => true, () => false)) return
  await mkdir(path.dirname(dest), { recursive: true })
  const staging = await mkdtemp(dest + '-')
  try {
    const { stdout } = await exec('curl', ['-fsSL', '--retry', '2', 'https://huggingface.co/api/models/' + id + '?blobs=true'])
    const { sha, siblings } = JSON.parse(stdout)
    // Large weights live next to the graph, in `.onnx_data` files.
    const weightFile = new RegExp('^onnx/' + weights + '\\.onnx(_data(_\\d+)?)?$')
    const files = siblings.filter(({ rfilename }) =>
      weightFile.test(rfilename) || rfilename === 'chat_template.jinja' ||
      /^(config|generation_config|tokenizer|tokenizer_config|special_tokens_map|added_tokens)\.json$/.test(rfilename))
    if (!files.some(file => file.rfilename === 'onnx/' + weights + '.onnx' && file.lfs?.sha256)) throw Error('Missing weight metadata for ' + id)
    for (const { rfilename, lfs, size } of files) {
      console.log(id, rfilename)
      const target = path.join(staging, rfilename)
      await mkdir(path.dirname(target), { recursive: true })
      await exec('curl', ['-fsSL', '--retry', '2', '-o', target,
        'https://huggingface.co/' + id + '/resolve/' + sha + '/' + rfilename + '?download=true'])
      const hash = createHash('sha256')
      let bytes = 0
      for await (const chunk of createReadStream(target)) {
        bytes += chunk.length
        hash.update(chunk)
      }
      if (bytes !== size || (lfs && hash.digest('hex') !== lfs.sha256)) throw Error('Incomplete download: ' + rfilename)
    }
    await writeFile(path.join(staging, 'ready.json'), JSON.stringify({ revision: sha }))
    await rename(staging, dest)
  } finally {
    await rm(staging, { recursive: true, force: true })
  }
}

// One at a time: parallel gigabyte downloads only compete for the same connection.
for (const name of names) await fetchModel(MODELS[name])
