import { createServer } from 'node:http'
import { z } from 'zod'

const quizChoice = z.enum(['a', 'b', 'c', 'd', 'idk']).nullable()
const answerRecord = z.record(z.string().max(80), quizChoice)
  .refine((value) => Object.keys(value).length <= 30)
const likertRecord = z.record(
  z.string().max(80),
  z.union([z.number().int().min(1).max(5), z.null()]),
).refine((value) => Object.keys(value).length <= 30)

const quizSubmission = z.object({
  id: z.string().uuid(),
  version: z.string().min(1).max(80),
  participant: z.string().max(40),
  group: z.string().max(80),
  phase: z.enum(['pre', 'post']),
  quizType: z.enum(['basic', 'advanced']),
  language: z.enum(['en', 'es']),
  startedAt: z.string().datetime({ offset: true }),
  finishedAt: z.string().datetime({ offset: true }),
  answers: answerRecord,
  likert: likertRecord,
  openAnswer: z.string().max(20_000),
  checkIn: answerRecord.optional(),
  confidence: z.record(z.string().max(80), z.union([z.number().int().min(1).max(3), z.null()])).optional(),
  openAnswers: z.record(z.string().max(80), z.string().max(20_000)).optional(),
  countryCode: z.string().regex(/^[A-Z]{2}$/),
  birthYear: z.number().int().min(1900).max(new Date().getUTCFullYear()).nullable(),
  consentGiven: z.literal(true),
  consentVersion: z.string().min(1).max(80),
}).strict()

const projectSubmission = z.object({
  id: z.string().uuid(),
  consentGiven: z.literal(true),
  consentVersion: z.string().min(1).max(80),
  projectCard: z.object({
    technology: z.string().max(20_000).optional(),
    decides: z.string().max(20_000),
    affects: z.string().max(20_000),
    biasTested: z.string().max(20_000),
    explanation: z.string().max(20_000),
  }).strict(),
  missionProgress: z.record(z.string().max(80), z.object({
    id: z.string().max(80),
    done: z.boolean(),
    reflection: z.string().max(20_000),
    updatedAt: z.string().datetime({ offset: true }),
  }).strict()).refine((value) => Object.keys(value).length <= 30),
  experiments: z.array(z.object({
    id: z.string().max(80),
    presetId: z.string().max(80),
    modelName: z.string().max(200),
    bet: z.enum(['yes', 'no', 'unsure']).nullable(),
    band: z.string().max(80),
    summary: z.string().max(2_000),
    createdAt: z.string().datetime({ offset: true }),
  }).strict()).max(200),
}).strict()

const routes = new Map([
  ['/api/quiz-submissions', { schema: quizSubmission, collection: 'quiz_submissions', limit: 128 * 1024 }],
  ['/api/project-submissions', { schema: projectSubmission, collection: 'project_submissions', limit: 512 * 1024 }],
])

class PayloadTooLargeError extends Error {}

async function readJson(request, maxBytes) {
  const declaredSize = Number(request.headers['content-length'] ?? 0)
  if (declaredSize > maxBytes) throw new PayloadTooLargeError()

  const chunks = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size > maxBytes) throw new PayloadTooLargeError()
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

function respond(response, status, body) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  response.end(JSON.stringify(body))
}

export function createApiServer({ firestore, allowedOrigins }) {
  return createServer(async (request, response) => {
    const origin = request.headers.origin
    if (origin && allowedOrigins.has(origin)) {
      response.setHeader('Access-Control-Allow-Origin', origin)
      response.setHeader('Vary', 'Origin')
    }

    if (request.method === 'GET' && request.url === '/healthz') {
      respond(response, 200, { status: 'ok' })
      return
    }

    if (request.method === 'OPTIONS') {
      if (!origin || !allowedOrigins.has(origin)) {
        respond(response, 403, { error: 'origin_not_allowed' })
        return
      }
      response.writeHead(204, {
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
        'Access-Control-Max-Age': '600',
      })
      response.end()
      return
    }

    if (!origin || !allowedOrigins.has(origin)) {
      respond(response, 403, { error: 'origin_not_allowed' })
      return
    }

    const route = request.url ? routes.get(request.url) : undefined
    if (request.method !== 'POST' || !route) {
      respond(response, 404, { error: 'not_found' })
      return
    }
    if (!/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] ?? '')) {
      respond(response, 415, { error: 'unsupported_media_type' })
      return
    }

    let rawPayload
    try {
      rawPayload = await readJson(request, route.limit)
    } catch (error) {
      respond(response, error instanceof PayloadTooLargeError ? 413 : 400, {
        error: error instanceof PayloadTooLargeError ? 'payload_too_large' : 'invalid_json',
      })
      return
    }

    const parsed = route.schema.safeParse(rawPayload)
    if (!parsed.success) {
      respond(response, 400, { error: 'invalid_payload' })
      return
    }

    try {
      await firestore.collection(route.collection).doc(parsed.data.id).create({
        payload: JSON.stringify(parsed.data),
        submittedAt: new Date().toISOString(),
      })
      respond(response, 201, { saved: true })
    } catch (error) {
      if (error?.code === 6) {
        respond(response, 200, { saved: true })
        return
      }
      console.error('Questionnaire database insert failed:', error instanceof Error ? error.message : 'unknown error')
      respond(response, 503, { error: 'storage_unavailable' })
    }
  })
}
