// @vitest-environment jsdom
import { act, cleanup, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { LabPage } from '@/features/capture/LabPage'
import type { FreezeFrameProps } from '@/features/testing/FreezeFrame'
import { renderWithProviders, setupI18n } from '../helpers/render'

const mocks = vi.hoisted(() => ({
  fetchManifest: vi.fn(() => Promise.resolve({
    classes: { negative: ['train.jpg'] },
    test: [{ file: 'negative/test.jpg', classId: 'negative' }],
  })),
  openProject: vi.fn(() => Promise.resolve()),
  closeProject: vi.fn(),
  classes: [
    { id: 'negative-id', projectId: 'project', name: 'Sin grieta', order: 0, createdAt: '' },
    { id: 'positive-id', projectId: 'project', name: 'Con grieta', order: 1, createdAt: '' },
  ],
}))

vi.mock('@/features/lab/labStore', () => ({
  useLab: () => ({
    project: { id: 'project', name: 'Reto' },
    classes: mocks.classes,
    settings: { backboneAlpha: 0.5 },
    staleEmbeddings: 0,
    openProject: mocks.openProject,
    closeProject: mocks.closeProject,
  }),
}))
vi.mock('@/features/lab/useBackbone', () => ({ useBackbone: () => {} }))
vi.mock('@/features/auth/session', () => ({ useOwnerId: () => null }))
vi.mock('@/lib/db', () => ({ getProject: () => Promise.resolve({ id: 'project' }) }))
vi.mock('@/features/cvLab/challenges', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/features/cvLab/challenges')>(),
  challengeOfProject: () => 'concrete_crack',
  fetchManifest: mocks.fetchManifest,
}))
vi.mock('@/routes/AppShell', () => ({
  LabLayout: ({ testing }: { testing: React.ReactNode }) => testing,
}))
vi.mock('@/features/testing/FreezeFrame', () => ({
  FreezeFrame: ({ testPhotos = [], onTestPrediction, testResults = {} }: FreezeFrameProps) => (
    <div>
      {testPhotos.map((photo) => (
        <button key={photo.url} onClick={() => {
          if (photo.expectedClassId) onTestPrediction?.(photo.url, photo.expectedClassId, 0)
        }}>
          {photo.expectedLabel}
        </button>
      ))}
      {Object.entries(testResults).map(([label, result]) => (
        <p key={label}>{label}: {result.correct}/{result.total}</p>
      ))}
    </div>
  ),
}))
vi.mock('@/features/cvLab/CvChallenges', () => ({ CvChallenges: () => null, CvChallengeGuide: () => null }))
vi.mock('@/features/cvLab/CvMissions', () => ({ CvMissions: () => null }))

beforeEach(async () => {
  localStorage.clear()
  mocks.fetchManifest.mockClear()
  await setupI18n('es')
})

afterEach(cleanup)

it('preserves and translates the score summary when switching language', async () => {
  const user = userEvent.setup()
  renderWithProviders(<LabPage />, { route: '/lab/project' })
  await user.click(await screen.findByRole('button', { name: 'Sin grieta' }))
  expect(await screen.findByText('Sin grieta: 1/1')).toBeInTheDocument()

  await act(() => setupI18n('en'))
  expect(await screen.findByText('No crack: 1/1')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'No crack' })).toBeInTheDocument()
  expect(mocks.fetchManifest).toHaveBeenCalledTimes(1)
})
