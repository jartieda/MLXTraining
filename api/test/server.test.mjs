import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { createApiServer } from '../src/server.mjs'

const origin = 'https://whylens.org'
const servers = []

async function startServer(firestore) {
  const server = createApiServer({ firestore, allowedOrigins: new Set([origin]) })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  servers.push(server)
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  return `http://127.0.0.1:${address.port}`
}

function fakeFirestore(create) {
  return {
    collection(collection) {
      return { doc(id) { return { create: (document) => create(collection, id, document) } } }
    },
  }
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve())
  })))
})

const quiz = {
  id: '550e8400-e29b-41d4-a716-446655440000',
  version: 'v1',
  participant: 'P-123',
  group: 'G-1',
  phase: 'pre',
  quizType: 'basic',
  language: 'en',
  startedAt: '2026-01-01T10:00:00.000Z',
  finishedAt: '2026-01-01T10:05:00.000Z',
  answers: {},
  likert: {},
  openAnswer: 'A written reflection',
  checkIn: { q1: 'a' },
  countryCode: 'ES',
  birthYear: 2012,
  consentGiven: true,
  consentVersion: 'questionnaire-consent-v1',
}

const project = {
  id: '550e8400-e29b-41d4-a716-446655440001',
  consentGiven: true,
  consentVersion: 'questionnaire-consent-v1',
  projectCard: { technology: 'Image classifier', decides: '', affects: '', biasTested: '', explanation: '' },
  missionProgress: {},
  experiments: [{
    id: 'experiment-1',
    presetId: 'biasName',
    modelName: 'Local model',
    bet: 'yes',
    band: 'small',
    summary: 'The result changed slightly.',
    createdAt: '2026-01-01T10:00:00.000Z',
  }],
}

test('stores a valid quiz payload and returns no questionnaire data', async () => {
  let received
  const baseUrl = await startServer(fakeFirestore(async (collection, id, document) => {
    received = { collection, id, document }
  }))

  const response = await fetch(`${baseUrl}/api/quiz-submissions`, {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify(quiz),
  })

  assert.equal(response.status, 201)
  assert.deepEqual(await response.json(), { saved: true })
  assert.equal(received.collection, 'quiz_submissions')
  assert.equal(received.id, quiz.id)
  assert.equal(JSON.parse(received.document.payload).openAnswer, quiz.openAnswer)
  assert.ok(Number.isFinite(Date.parse(received.document.submittedAt)))
})

test('stores project reflections and experiments', async () => {
  let inserted
  const baseUrl = await startServer(fakeFirestore(async (collection, id, document) => {
    inserted = { collection, id, payload: JSON.parse(document.payload) }
  }))

  const response = await fetch(`${baseUrl}/api/project-submissions`, {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify(project),
  })

  assert.equal(response.status, 201)
  assert.equal(inserted?.collection, 'project_submissions')
  assert.equal(inserted?.id, project.id)
  assert.equal(inserted?.payload.projectCard.technology, 'Image classifier')
  assert.deepEqual(inserted?.payload.experiments, project.experiments)
  assert.ok(inserted)
  assert.equal(Object.hasOwn(inserted.payload.experiments[0], 'promptA'), false)
})

test('accepts project submissions from older clients without a technology field', async () => {
  const projectCard = { decides: '', affects: '', biasTested: '', explanation: '' }
  const baseUrl = await startServer(fakeFirestore(async () => {}))
  const response = await fetch(`${baseUrl}/api/project-submissions`, {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...project, projectCard }),
  })
  assert.equal(response.status, 201)
})

test('rejects invalid payloads without writing to the database', async () => {
  let queryCount = 0
  const baseUrl = await startServer(fakeFirestore(async () => { queryCount++ }))
  const response = await fetch(`${baseUrl}/api/quiz-submissions`, {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...quiz, consentGiven: false }),
  })

  assert.equal(response.status, 400)
  assert.equal(queryCount, 0)
})

test('requires a valid birth year for quiz submissions', async () => {
  let writes = 0
  const baseUrl = await startServer(fakeFirestore(async () => { writes++ }))
  for (const birthYear of [null, 1899, 2012.5, new Date().getUTCFullYear() + 1]) {
    const response = await fetch(`${baseUrl}/api/quiz-submissions`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...quiz, birthYear }),
    })
    assert.equal(response.status, 400)
  }
  assert.equal(writes, 0)
})

test('stores final quiz submissions with unanswered questions', async () => {
  let payload
  const baseUrl = await startServer(fakeFirestore(async (_collection, _id, document) => {
    payload = JSON.parse(document.payload)
  }))
  const answers = { q1: 'c', q2: null }
  const response = await fetch(`${baseUrl}/api/quiz-submissions`, {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...quiz, phase: 'post', quizType: 'advanced', answers }),
  })
  assert.equal(response.status, 201)
  assert.deepEqual(payload.answers, answers)
})

test('rejects saved LLM prompt text from project submissions', async () => {
  let queryCount = 0
  const baseUrl = await startServer(fakeFirestore(async () => { queryCount++ }))
  const response = await fetch(`${baseUrl}/api/project-submissions`, {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...project,
      experiments: [{ ...project.experiments[0], promptA: 'Do not upload this prompt' }],
    }),
  })

  assert.equal(response.status, 400)
  assert.equal(queryCount, 0)
})

test('rejects image data and model weights in submissions', async () => {
  let writes = 0
  const baseUrl = await startServer(fakeFirestore(async () => { writes++ }))
  for (const extra of [{ image: 'encoded-image' }, { modelWeights: [1, 2] }]) {
    const response = await fetch(`${baseUrl}/api/quiz-submissions`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...quiz, ...extra }),
    })
    assert.equal(response.status, 400)
  }
  assert.equal(writes, 0)
})

test('exposes no questionnaire read or delete endpoint', async () => {
  let writes = 0
  const baseUrl = await startServer(fakeFirestore(async () => { writes++ }))
  for (const method of ['GET', 'DELETE']) {
    const response = await fetch(`${baseUrl}/api/quiz-submissions`, {
      method,
      headers: { Origin: origin },
    })
    assert.equal(response.status, 404)
  }
  assert.equal(writes, 0)
})

test('rejects browser requests from unapproved origins', async () => {
  let queryCount = 0
  const baseUrl = await startServer(fakeFirestore(async () => { queryCount++ }))
  const response = await fetch(`${baseUrl}/api/quiz-submissions`, {
    method: 'POST',
    headers: { Origin: 'https://attacker.example', 'Content-Type': 'application/json' },
    body: JSON.stringify(quiz),
  })

  assert.equal(response.status, 403)
  assert.equal(queryCount, 0)
})

test('returns success for retries without overwriting the first submission', async () => {
  const documents = new Map()
  const baseUrl = await startServer(fakeFirestore(async (collection, id, document) => {
    const key = `${collection}/${id}`
    if (documents.has(key)) throw Object.assign(new Error('Already exists'), { code: 6 })
    documents.set(key, document)
  }))
  const submit = (payload) => fetch(`${baseUrl}/api/quiz-submissions`, {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })

  assert.equal((await submit(quiz)).status, 201)
  const response = await submit({ ...quiz, openAnswer: 'Changed answer' })
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { saved: true })
  assert.equal(documents.size, 1)
  assert.equal(JSON.parse(documents.get(`quiz_submissions/${quiz.id}`).payload).openAnswer, quiz.openAnswer)
})

test('reports storage failures without claiming success', async () => {
  const baseUrl = await startServer(fakeFirestore(async () => { throw new Error('unavailable') }))
  const response = await fetch(`${baseUrl}/api/quiz-submissions`, {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify(quiz),
  })

  assert.equal(response.status, 503)
  assert.deepEqual(await response.json(), { error: 'storage_unavailable' })
})

test('rejects project payloads above the storage size limit', async () => {
  let writes = 0
  const baseUrl = await startServer(fakeFirestore(async () => { writes++ }))
  const response = await fetch(`${baseUrl}/api/project-submissions`, {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...project, padding: 'x'.repeat(512 * 1024) }),
  })

  assert.equal(response.status, 413)
  assert.equal(writes, 0)
})
