import { describe, expect, it } from 'vitest'
import { challengeBySlug, CV_CHALLENGES } from '@/features/cvLab/challenges'
import { legacyLabRedirect, parseLabRoute } from '@/features/lab/labRoutes'

describe('lab routes', () => {
  it('reads the tab, challenge and project out of the path', () => {
    expect(parseLabRoute('/lab/tools', '/lab')).toEqual({ tab: 'tools', projectId: null, challengeSlug: null })
    expect(parseLabRoute('/lab/challenges', '/lab').tab).toBe('challenges')
    expect(parseLabRoute('/lab/challenges/husky-wolf', '/lab')).toEqual({
      tab: 'challenges',
      projectId: null,
      challengeSlug: 'husky-wolf',
    })
    expect(parseLabRoute('/lab/missions', '/lab').tab).toBe('missions')
    expect(parseLabRoute('/lab/abc-123', '/lab')).toEqual({ tab: 'tools', projectId: 'abc-123', challengeSlug: null })
  })

  it('does not mix the CV lab with the LLM lab', () => {
    expect(parseLabRoute('/lab-llm/missions', '/lab-llm').tab).toBe('missions')
    expect(parseLabRoute('/lab-llm/whatever', '/lab-llm')).toEqual({ tab: 'tools', projectId: null, challengeSlug: null })
  })

  it('sends the old URLs to their tab and keeps the hash', () => {
    expect(legacyLabRedirect('/lab', '', '')).toBe('/lab/tools')
    expect(legacyLabRedirect('/lab', '?tab=missions', '')).toBe('/lab/missions')
    expect(legacyLabRedirect('/lab', '?tab=nonsense', '#panel-results')).toBe('/lab/tools#panel-results')
    expect(legacyLabRedirect('/lab-llm', '', '#llm-prompts')).toBe('/lab-llm/tools#llm-prompts')
  })

  it('gives every challenge a unique URL-safe slug', () => {
    const slugs = CV_CHALLENGES.map((challenge) => challenge.slug)
    expect(new Set(slugs).size).toBe(slugs.length)
    for (const slug of slugs) expect(slug).toMatch(/^[a-z]+(-[a-z]+)*$/)
    expect(challengeBySlug('husky-wolf')?.id).toBe('huskyWolf')
    expect(challengeBySlug('nope')).toBeUndefined()
  })
})
