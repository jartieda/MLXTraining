/**
 * The URLs of the two labs. Every tab (and, in the CV lab, every challenge) has its own
 * path so that the browser's back button, reloads and shared links all land on the same
 * screen. The paths never contain a language: switching language must not move the learner.
 *
 *   /lab/tools · /lab/challenges · /lab/challenges/husky-wolf · /lab/missions · /lab/<projectId>
 *   /lab-llm/tools · /lab-llm/challenges · /lab-llm/missions
 */

export const LAB_TABS = ['tools', 'challenges', 'missions'] as const
export type LabTab = (typeof LAB_TABS)[number]

export const CV_LAB_BASE = '/lab'
export const LLM_LAB_BASE = '/lab-llm'

export function isLabTab(value: string | null | undefined): value is LabTab {
  return (LAB_TABS as readonly string[]).includes(value ?? '')
}

export function labTabPath(base: string, tab: LabTab): string {
  return `${base}/${tab}`
}

export function cvChallengePath(slug: string): string {
  return `${CV_LAB_BASE}/challenges/${slug}`
}

export interface LabRoute {
  readonly tab: LabTab
  /** The CV lab opens a project at `/lab/<projectId>`, which belongs to the tools tab. */
  readonly projectId: string | null
  /** The CV lab's `/lab/challenges/<slug>`. */
  readonly challengeSlug: string | null
}

/** Reads the screen out of a pathname below `base`; anything unknown is the tools tab. */
export function parseLabRoute(pathname: string, base: string): LabRoute {
  const rest = pathname.startsWith(base) ? pathname.slice(base.length) : ''
  const [first, second] = rest.split('/').filter(Boolean)
  if (first === 'challenges') return { tab: 'challenges', projectId: null, challengeSlug: second ?? null }
  if (first === 'missions') return { tab: 'missions', projectId: null, challengeSlug: null }
  if (first && first !== 'tools' && base === CV_LAB_BASE) {
    return { tab: 'tools', projectId: first, challengeSlug: null }
  }
  return { tab: 'tools', projectId: null, challengeSlug: null }
}

/**
 * Where an old URL (`/lab`, `/lab?tab=missions`, `/lab-llm#llm-prompts`) goes: the tab it
 * asked for, defaulting to tools, with the hash kept so in-page anchors still work.
 */
export function legacyLabRedirect(base: string, search: string, hash: string): string {
  const requested = new URLSearchParams(search).get('tab')
  return `${labTabPath(base, isLabTab(requested) ? requested : 'tools')}${hash}`
}
