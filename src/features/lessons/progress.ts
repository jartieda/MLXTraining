import type { ModuleId } from '@/content/lessons/schema'

export interface ModuleProgress {
  readonly moduleId: string
  readonly state: 'not_started' | 'in_progress' | 'completed'
  readonly completedSteps: readonly string[]
  readonly updatedAt: string
}

export interface Reflection {
  readonly moduleId: string
  readonly questionId: string
  readonly answer: string
  readonly updatedAt: string
}

const PROGRESS_KEY = 'ml4g.lessonProgress'
const REFLECTIONS_KEY = 'ml4g.lessonReflections'

function readList<T>(key: string): T[] {
  const raw = localStorage.getItem(key)
  if (!raw) return []
  const parsed: unknown = JSON.parse(raw)
  if (!Array.isArray(parsed)) throw new Error(`Invalid local lesson data: ${key}`)
  return parsed as T[]
}

export function fetchProgress(): Promise<readonly ModuleProgress[]> {
  return Promise.resolve().then(() => readList<ModuleProgress>(PROGRESS_KEY))
}

export function fetchReflections(): Promise<readonly Reflection[]> {
  return Promise.resolve().then(() => readList<Reflection>(REFLECTIONS_KEY))
}

export function saveProgress(
  moduleId: ModuleId,
  completedSteps: readonly string[],
  totalSteps: number,
): Promise<boolean> {
  try {
    const state = completedSteps.length === 0
      ? 'not_started'
      : completedSteps.length >= totalSteps ? 'completed' : 'in_progress'
    const previous = readList<ModuleProgress>(PROGRESS_KEY)
    const next: ModuleProgress = { moduleId, state, completedSteps: [...completedSteps], updatedAt: new Date().toISOString() }
    localStorage.setItem(PROGRESS_KEY, JSON.stringify([...previous.filter((entry) => entry.moduleId !== moduleId), next]))
    return Promise.resolve(true)
  } catch (error) {
    console.error('Could not save lesson progress:', error)
    return Promise.resolve(false)
  }
}

export function saveReflection(moduleId: ModuleId, questionId: string, answer: string): Promise<boolean> {
  try {
    const previous = readList<Reflection>(REFLECTIONS_KEY)
      .filter((entry) => entry.moduleId !== moduleId || entry.questionId !== questionId)
    const trimmed = answer.trim().slice(0, REFLECTION_MAX_LENGTH)
    if (trimmed) previous.push({ moduleId, questionId, answer: trimmed, updatedAt: new Date().toISOString() })
    localStorage.setItem(REFLECTIONS_KEY, JSON.stringify(previous))
    return Promise.resolve(true)
  } catch (error) {
    console.error('Could not save lesson reflection:', error)
    return Promise.resolve(false)
  }
}

export const REFLECTION_MAX_LENGTH = 4000
export const AUTOSAVE_DELAY_MS = 800
