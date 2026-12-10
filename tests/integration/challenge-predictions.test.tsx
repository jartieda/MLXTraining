// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, screen, waitFor } from '@testing-library/react'
import 'fake-indexeddb/auto'
import { FreezeFrame, type FrozenFrame } from '@/features/testing/FreezeFrame'
import { CV_CHALLENGES, loadChallenge, resolveChallengeClassIds } from '@/features/cvLab/challenges'
import * as db from '@/lib/db'
import type { LoadedBackbone } from '@/ml/backbone'
import { renderWithProviders, setupI18n } from '../helpers/render'

const state = vi.hoisted(() => ({
  classes: [
    { id: 'negative-id', name: 'Sin grieta' },
    { id: 'positive-id', name: 'Con grieta' },
  ],
  model: {},
  backbone: {},
}))

vi.mock('@/features/lab/labStore', () => ({ useLab: () => state }))
vi.mock('@/ml/predict', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/ml/predict')>(),
  classify: vi.fn(() => Promise.resolve([
    { classIndex: 0, probability: 0.9 },
    { classIndex: 1, probability: 0.1 },
  ])),
}))

const frame: FrozenFrame = {
  image: { data: new Uint8ClampedArray(4), width: 1, height: 1 },
  hash: 'test',
  canvas: document.createElement('canvas'),
  source: 'test',
  testPhotoUrl: '/photo.jpg',
}

beforeEach(async () => {
  localStorage.clear()
  await setupI18n('es')
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('challenge test predictions', () => {
  it('keeps a correct prediction correct when the language changes, and still detects mistakes', async () => {
    const onTestPrediction = vi.fn()
    const photo = { url: '/photo.jpg', label: 'Foto', expectedLabel: 'Sin grieta', expectedClassId: 'negative-id' }
    const view = renderWithProviders(
      <FreezeFrame video={null} frozen={frame} onFreeze={() => {}} testPhotos={[photo]} onTestPrediction={onTestPrediction} />,
    )
    expect(await screen.findByText(/Real: Sin grieta.*Sin grieta ✓/)).toBeInTheDocument()
    await waitFor(() => expect(onTestPrediction).toHaveBeenCalledWith('/photo.jpg', 'negative-id', 0))

    await act(() => setupI18n('en'))
    view.rerender(
      <FreezeFrame video={null} frozen={frame} onFreeze={() => {}} testPhotos={[{ ...photo, expectedLabel: 'No crack' }]} onTestPrediction={onTestPrediction} />,
    )
    expect(await screen.findByText('Real: No crack · The model says: Sin grieta ✓')).toBeInTheDocument()

    view.rerender(
      <FreezeFrame video={null} frozen={frame} onFreeze={() => {}} testPhotos={[{ ...photo, expectedLabel: 'Crack', expectedClassId: 'positive-id' }]} onTestPrediction={onTestPrediction} />,
    )
    expect(await screen.findByText('Real: Crack · The model says: Sin grieta ✗')).toBeInTheDocument()
    await waitFor(() => expect(onTestPrediction).toHaveBeenCalledWith('/photo.jpg', 'positive-id', 0))
  })

  it('does not claim a mistake when the expected class cannot be identified', async () => {
    const onTestPrediction = vi.fn()
    renderWithProviders(
      <FreezeFrame video={null} frozen={frame} onFreeze={() => {}} testPhotos={[{ url: '/photo.jpg', label: 'Foto', expectedLabel: 'Sin grieta' }]} onTestPrediction={onTestPrediction} />,
    )
    expect(await screen.findByText(/no se puede comprobar esta clase/)).toBeInTheDocument()
    expect(onTestPrediction).not.toHaveBeenCalled()
  })

  it('recovers older projects by translated names and keeps IDs after renames and reordering', () => {
    const challenge = CV_CHALLENGES.find((item) => item.id === 'concrete_crack')!
    const classes: db.ClassRecord[] = [
      { id: 'negative-id', projectId: 'project', name: 'Sin grieta', order: 0, createdAt: '' },
      { id: 'positive-id', projectId: 'project', name: 'Con grieta', order: 1, createdAt: '' },
    ]
    const names = (key: string) => key === 'negative' ? ['Sin grieta', 'No crack'] : ['Con grieta', 'Crack']
    expect(resolveChallengeClassIds('project', challenge, classes, names)).toEqual({
      negative: 'negative-id',
      positive: 'positive-id',
    })
    expect(resolveChallengeClassIds('project', challenge, [
      { ...classes[1]!, order: 0 },
      { ...classes[0]!, name: 'Renamed', order: 1 },
    ], names)).toEqual({ negative: 'negative-id', positive: 'positive-id' })
    expect(resolveChallengeClassIds('other', challenge, [{ ...classes[0]!, name: 'Unknown' }], names)).toEqual({})
  })

  it('stores class IDs when a challenge is loaded, before the classes are renamed', async () => {
    await db.db.delete()
    await db.db.open()
    const challenge = CV_CHALLENGES.find((item) => item.id === 'concrete_crack')!
    const loaded = await loadChallenge(
      challenge,
      { classes: {} },
      { project: 'Reto', classes: { negative: 'Sin grieta', positive: 'Con grieta' } },
      {} as LoadedBackbone,
      null,
      () => {},
    )
    const classes = await db.listClasses(loaded.projectId)
    await db.renameClass(classes[0]!.id, 'Renamed')
    await db.reorderClasses(loaded.projectId, [classes[1]!.id, classes[0]!.id])
    expect(resolveChallengeClassIds(loaded.projectId, challenge, await db.listClasses(loaded.projectId), () => [])).toEqual({
      negative: classes[0]!.id,
      positive: classes[1]!.id,
    })
  })
})
