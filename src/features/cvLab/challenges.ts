import * as db from '@/lib/db'
import type { LoadedBackbone } from '@/ml/backbone'
import { decodeImage } from '@/features/capture/imageCrop'

/**
 * The Lab CV challenges: prepared photo sets, each with a trap hidden in the data
 * (the classic is «husky o lobo», where every wolf is photographed on snow). The
 * structure lives here; the words in `cvlab.json` under `challenges.items.<id>`.
 *
 * The photos are not bundled in the code. Each challenge reads
 * `public/datasets/<id>/manifest.json`, which lists the files per class plus a few test
 * photos (see public/datasets/README.md). Until somebody places the photos there, the
 * challenge says so instead of failing.
 */

export interface CvChallenge {
  readonly id: string
  /** The challenge's part of its URL: `/lab/challenges/<slug>`. */
  readonly slug: string
  /** Class ids, in order; the names come from the locale. */
  readonly classes: readonly string[]
}

export const CV_CHALLENGES: readonly CvChallenge[] = [
  { id: 'huskyWolf', slug: 'husky-wolf', classes: ['husky', 'wolf'] },
  { id: 'concrete_crack', slug: 'concrete-crack', classes: ['negative', 'positive'] },
  { id: 'dogChicken', slug: 'dog-chicken', classes: ['dog', 'chicken'] },
  { id: 'pneumonia', slug: 'pneumonia', classes: ['normal', 'pneumonia'] },
]

export function challengeBySlug(slug: string | null | undefined): CvChallenge | undefined {
  return CV_CHALLENGES.find((challenge) => challenge.slug === slug)
}

export interface ChallengeManifest {
  /** Training photos per class id, paths relative to the challenge folder. */
  readonly classes: Readonly<Record<string, readonly string[]>>
  /** Photos to explain after training: the ones where the trap shows. */
  readonly test?: readonly { readonly file: string; readonly label?: string; readonly classId?: string }[]
}

export function challengeTestClassId(challengeId: string, file: string, explicit?: string): string | undefined {
  if (explicit) return explicit
  const parts = file.toLowerCase().split('/')
  const folder = parts[parts.length - 2]
  if (folder && folder !== 'test') return folder
  const name = parts[parts.length - 1] ?? ''
  if (challengeId === 'huskyWolf') return name.startsWith('lobo') ? 'wolf' : 'husky'
  if (challengeId === 'dogChicken') return name.startsWith('chicken') ? 'chicken' : 'dog'
  return undefined
}

export function datasetUrl(challengeId: string, file = ''): string {
  return `${import.meta.env.BASE_URL.replace(/\/$/, '')}/datasets/${challengeId}/${file}`
}

/** The manifest, or `null` when the photos are not in place yet. */
export async function fetchManifest(challengeId: string): Promise<ChallengeManifest | null> {
  try {
    const response = await fetch(datasetUrl(challengeId, 'manifest.json'))
    if (!response.ok) return null
    const manifest = (await response.json()) as ChallengeManifest
    const total = Object.values(manifest.classes).reduce((sum, files) => sum + files.length, 0)
    return total > 0 ? manifest : null
  } catch {
    return null
  }
}

// ── Which project came from which challenge (on this device) ───────────────

const ORIGIN_KEY = 'ml4g.cvChallengeProjects'
const CLASS_IDS_KEY = 'ml4g.cvChallengeClassIds'

function readOrigins(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(ORIGIN_KEY) ?? '{}') as Record<string, string>
  } catch {
    return {}
  }
}

export function challengeOfProject(projectId: string): string | null {
  return readOrigins()[projectId] ?? null
}

function rememberOrigin(projectId: string, challengeId: string) {
  localStorage.setItem(ORIGIN_KEY, JSON.stringify({ ...readOrigins(), [projectId]: challengeId }))
}

function readChallengeClassIds(): Record<string, Record<string, string>> {
  try {
    return JSON.parse(localStorage.getItem(CLASS_IDS_KEY) ?? '{}') as Record<string, Record<string, string>>
  } catch {
    return {}
  }
}

function saveChallengeClassIds(projectId: string, classIds: Record<string, string>): void {
  localStorage.setItem(CLASS_IDS_KEY, JSON.stringify({ ...readChallengeClassIds(), [projectId]: classIds }))
}

/** Recover older projects by their original translated names, never by their mutable order. */
export function resolveChallengeClassIds(
  projectId: string,
  challenge: CvChallenge,
  classes: readonly db.ClassRecord[],
  names: (classKey: string) => readonly string[],
): Readonly<Record<string, string>> {
  const saved = readChallengeClassIds()[projectId] ?? {}
  const resolved = { ...saved }
  for (const key of challenge.classes) {
    if (resolved[key]) continue
    const matches = classes.filter((klass) => names(key).includes(klass.name))
    if (matches.length === 1 && !Object.values(resolved).includes(matches[0]!.id)) {
      resolved[key] = matches[0]!.id
    }
  }
  if (Object.keys(resolved).length > Object.keys(saved).length) saveChallengeClassIds(projectId, resolved)
  return resolved
}

// ── Loading a challenge into a new project ─────────────────────────────────

export interface LoadProgress {
  readonly done: number
  readonly total: number
}

export interface LoadedChallenge {
  readonly projectId: string
  readonly added: number
  readonly failed: number
}

/**
 * Create a project with the challenge's classes and photos. Every photo goes through
 * the same crop and the same backbone embedding as an upload, so training and the heat
 * maps treat it exactly like a learner's own picture.
 */
export async function loadChallenge(
  challenge: CvChallenge,
  manifest: ChallengeManifest,
  names: { readonly project: string; readonly classes: Readonly<Record<string, string>> },
  backbone: LoadedBackbone,
  ownerId: string | null,
  onProgress: (progress: LoadProgress) => void,
): Promise<LoadedChallenge> {
  const project = await db.createProject(names.project, ownerId)
  rememberOrigin(project.id, challenge.id)

  const jobs: { classId: string; file: string }[] = []
  const classIds: Record<string, string> = {}
  for (const classKey of challenge.classes) {
    const created = await db.addClass(project.id, names.classes[classKey] ?? classKey)
    classIds[classKey] = created.id
    saveChallengeClassIds(project.id, classIds)
    for (const file of manifest.classes[classKey] ?? []) jobs.push({ classId: created.id, file })
  }

  let added = 0
  let failed = 0
  for (const [index, job] of jobs.entries()) {
    try {
      const response = await fetch(datasetUrl(challenge.id, job.file))
      if (!response.ok) throw new Error(String(response.status))
      const decoded = await decodeImage(await response.blob())
      if (!decoded) throw new Error('decode')
      const blob = await new Promise<Blob | null>((resolve) => {
        decoded.canvas.toBlob(resolve, 'image/jpeg', 0.8)
      })
      if (!blob) throw new Error('encode')
      const embedding = await backbone.embed(decoded.image)
      const result = await db.addSampleBurst([
        { projectId: project.id, classId: job.classId, image: blob, embedding, embeddingAlpha: backbone.alpha, source: 'upload' },
      ])
      if (result.stoppedByQuota) break
      added += result.saved
    } catch {
      failed++
    }
    onProgress({ done: index + 1, total: jobs.length })
  }
  return { projectId: project.id, added, failed }
}
