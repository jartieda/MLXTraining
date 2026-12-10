// @vitest-environment jsdom
import { cleanup, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { HeatmapView } from '@/features/explaining/HeatmapView'
import type { FrozenFrame } from '@/features/testing/FreezeFrame'
import { gradCam } from '@/ml/explain/gradcam'
import { occlusionSensitivity } from '@/ml/explain/occlusion'
import * as db from '@/lib/db'
import { renderWithProviders, setupI18n } from '../helpers/render'

const state = vi.hoisted(() => ({
    classes: [{ id: 'a', name: 'Husky' }, { id: 'b', name: 'Lobo' }],
    model: { predict: vi.fn(() => Promise.resolve([{ classIndex: 0, probability: 0.8 }, { classIndex: 1, probability: 0.2 }])) },
    backbone: {},
    backend: null,
    runId: null as string | null,
}))
vi.mock('@/features/lab/labStore', () => ({ useLab: () => state }))
vi.mock('@/ml/explain/gradcam', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/ml/explain/gradcam')>(),
  gradCam: vi.fn((_model, _backbone, options: { classIndex: number; targetLayer?: string }) => Promise.resolve({
    values: new Float32Array(options.classIndex === 0 ? [1, 0, 0, 0] : [0, 0, 0, 1]),
    width: 2,
    height: 2,
    method: 'gradcam',
    classIndex: options.classIndex,
    params: { targetLayer: options.targetLayer },
  })),
}))
vi.mock('@/components/HeatmapCanvas', () => ({
  HeatmapCanvas: ({ textAlternative }: { textAlternative: string }) => <div role="img" aria-label={textAlternative} />,
}))
vi.mock('@/components/OcclusionPreview', () => ({ OcclusionPreview: () => <div>Occluded photo</div> }))
vi.mock('@/ml/explain/occlusion', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/ml/explain/occlusion')>(),
  occlusionSensitivity: vi.fn((_model, _backbone, options: { classIndex: number }) => Promise.resolve({
    values: new Float32Array(options.classIndex === 0 ? [1, 0, 0, 0] : [0, 0, 0, 1]),
    width: 2,
    height: 2,
    method: 'occlusion',
    classIndex: options.classIndex,
    params: {},
  })),
}))

const frame: FrozenFrame = {
  image: { data: new Uint8ClampedArray(4), width: 1, height: 1 },
  hash: 'frame',
  canvas: document.createElement('canvas'),
  source: 'photo',
}

beforeEach(async () => {
  await setupI18n('en')
  vi.clearAllMocks()
  state.runId = null
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

it.each(['gradcam', 'occlusion'] as const)('does not show a freeze instruction for %s before an image is frozen', (method) => {
  const { rerender } = renderWithProviders(<HeatmapView frozen={null} method={method} />)
  expect(screen.queryByText('Freeze a frame first, then ask for an explanation.')).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /show me why/i })).not.toBeInTheDocument()

  rerender(<HeatmapView frozen={frame} method={method} />)
  expect(screen.getByRole('button', { name: 'Show me why: Husky' })).toBeInTheDocument()
})

it('shows independently calculated maps for multiple selected classes', async () => {
  const user = userEvent.setup()
  renderWithProviders(<HeatmapView frozen={frame} method="gradcam" />)

  await user.click(screen.getByRole('button', { name: 'Show me why: Husky' }))
  const first = screen.getByRole('region', { name: 'Husky' })
  expect(await within(first).findByTestId('heatmap-description')).toHaveTextContent('Husky')
  expect(screen.queryByText('Where the evidence for this class was strongest.')).not.toBeInTheDocument()
  expect(screen.queryByRole('heading', { name: 'In words' })).not.toBeInTheDocument()

  await user.click(screen.getByRole('checkbox', { name: 'Lobo' }))
  await user.click(screen.getByRole('button', { name: 'Show me why: Lobo' }))
  const second = screen.getByRole('region', { name: 'Lobo' })
  expect(await within(second).findByTestId('heatmap-description')).toHaveTextContent('Lobo')
  expect(within(first).getByTestId('heatmap-description')).toBeInTheDocument()
  expect(vi.mocked(gradCam).mock.calls.map((call) => call[2].classIndex)).toEqual([0, 1])

  await user.click(within(second).getByRole('radio', { name: /finer/i }))
  expect(within(first).getByTestId('heatmap-description')).toBeInTheDocument()
  expect(within(first).getByRole('radio', { name: /normal/i })).toBeChecked()
  expect(within(second).getByRole('radio', { name: /finer/i })).toBeChecked()
  expect(await within(second).findByTestId('heatmap-description')).toHaveTextContent('Lobo')
  expect(vi.mocked(gradCam).mock.calls.at(-1)?.[2]).toMatchObject({
    classIndex: 1,
    targetLayer: 'conv_pw_11_relu',
  })
})

it('explains multiple classes with occlusion independently of the gradient method', async () => {
  const user = userEvent.setup()
  renderWithProviders(<><HeatmapView frozen={frame} method="gradcam" /><HeatmapView frozen={frame} method="occlusion" /></>)
  const gradient = screen.getByRole('region', { name: 'Gradient method' })
  const occlusion = screen.getByRole('region', { name: 'Occlusion method' })
  await user.click(within(occlusion).getByRole('checkbox', { name: 'Lobo' }))
  expect(within(gradient).getByRole('checkbox', { name: 'Lobo' })).not.toBeChecked()
  await user.click(within(occlusion).getByRole('button', { name: 'Show me why: Husky' }))
  expect(await within(occlusion).findByTestId('occlusion-description')).toHaveTextContent('Husky')
  await user.click(within(occlusion).getByRole('button', { name: 'Show me why: Lobo' }))
  expect(await within(within(occlusion).getByRole('region', { name: 'Lobo' })).findByTestId('occlusion-description')).toHaveTextContent('Lobo')
  expect(vi.mocked(occlusionSensitivity).mock.calls.map((call) => call[2].classIndex)).toEqual([0, 1])
  expect(gradCam).not.toHaveBeenCalled()
})

it('reuses a cached explanation without showing a cache message', async () => {
  const user = userEvent.setup()
  state.runId = 'run'
  vi.spyOn(db, 'findExplanation').mockResolvedValue({
    id: 'cached', runId: 'run', frameHash: 'frame', classId: 'a', method: 'gradcam',
    map: new Float32Array([1, 0, 0, 0]), width: 2, height: 2,
    params: { targetLayer: 'conv_pw_13_relu', degenerate: 0 }, computedAt: '',
  })
  renderWithProviders(<HeatmapView frozen={frame} method="gradcam" />)
  await user.click(screen.getByRole('button', { name: 'Show me why: Husky' }))
  expect(await screen.findByTestId('heatmap-description')).toHaveTextContent('Husky')
  expect(gradCam).not.toHaveBeenCalled()
  expect(screen.queryByText('Shown from what was worked out a moment ago.')).not.toBeInTheDocument()
})
