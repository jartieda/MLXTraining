import { Firestore } from '@google-cloud/firestore'
import { createApiServer } from './server.mjs'

const port = Number(process.env.API_PORT ?? 3000)
const allowedOrigins = new Set((process.env.QUESTIONNAIRE_ALLOWED_ORIGINS ?? '')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean))

if (allowedOrigins.size === 0) {
  throw new Error('Questionnaire allowed origins must be configured.')
}

const firestore = new Firestore()
const server = createApiServer({ firestore, allowedOrigins })

server.listen(port, '127.0.0.1')

async function shutdown() {
  server.close()
  await firestore.terminate()
}

process.once('SIGTERM', () => { void shutdown() })
process.once('SIGINT', () => { void shutdown() })
