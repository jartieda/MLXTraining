/** @vitest-environment jsdom */
import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ModuleView } from '@/features/lessons/ModuleView'
import { fetchProgress, fetchReflections, saveProgress } from '@/features/lessons/progress'
import { loadLessonNamespace } from '@/lib/i18n'
import { renderWithProviders, setupI18n } from '../helpers/render'

beforeEach(async () => {
  localStorage.clear()
  await setupI18n('en')
  await loadLessonNamespace()
})

describe('local lessons', () => {
  it('saves steps and reflections locally and restores them on return', async () => {
    const user = userEvent.setup()
    const view = renderWithProviders(<ModuleView moduleId="what-the-model-sees" />)
    const step = await screen.findByRole('checkbox', { name: /read what you are about to do/i })
    await user.click(step)
    const answer = screen.getAllByRole('textbox')[0]!
    await user.type(answer, 'A local reflection')
    await waitFor(async () => expect(await fetchReflections()).toHaveLength(1))
    expect(await fetchProgress()).toMatchObject([{ completedSteps: ['read-the-goal'] }])
    view.unmount()

    renderWithProviders(<ModuleView moduleId="what-the-model-sees" />)
    await waitFor(() => expect(screen.getByRole('checkbox', { name: /read what you are about to do/i })).toBeChecked())
    await waitFor(() => expect(screen.getAllByRole('textbox')[0]).toHaveValue('A local reflection'))
  })

  it('reports a storage failure instead of claiming success', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota') })
    expect(await saveProgress('what-the-model-sees', ['read-the-goal'], 6)).toBe(false)
    expect(log).toHaveBeenCalled()
    write.mockRestore()
    log.mockRestore()
  })
})
