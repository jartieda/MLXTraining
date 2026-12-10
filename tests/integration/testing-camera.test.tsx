// @vitest-environment jsdom
import { useRef, useState } from 'react'
import { cleanup, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { CameraCapture, type CameraControls, type CameraStatus } from '@/features/capture/CameraCapture'
import { LivePrediction } from '@/features/testing/LivePrediction'
import { renderWithProviders, setupI18n } from '../helpers/render'

const cameras = vi.hoisted(() => ({
  first: { stream: {}, facing: 'environment', deviceId: 'back', stop: vi.fn() },
  second: { stream: {}, facing: 'user', deviceId: 'front', stop: vi.fn() },
}))
vi.mock('@/lib/camera', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/camera')>(),
  startCamera: vi.fn(() => Promise.resolve(cameras.first)),
  switchCamera: vi.fn((current: { stop: () => void }) => {
    current.stop()
    return Promise.resolve(cameras.second)
  }),
  listCameras: vi.fn(() => Promise.resolve([])),
  waitForFrame: vi.fn(() => Promise.resolve()),
}))
vi.mock('@/features/lab/labStore', () => ({
  useLab: () => ({
    classes: [], projectId: null, project: null, sampleCounts: {}, selectedClassId: null,
    backbone: null, backboneLoading: false, model: {}, refreshClasses: vi.fn(),
  }),
}))

function CameraHarness() {
  const videoRef = useRef<HTMLVideoElement>(null)
  const controls = useRef<CameraControls | null>(null)
  const [status, setStatus] = useState<CameraStatus>({ active: false, starting: false, failure: null })
  return (
    <>
      <CameraCapture videoRef={videoRef} onStatusChange={setStatus} onControlsReady={(value) => { controls.current = value }} />
      <section aria-label="Testing">
        <LivePrediction
          video={status.active ? videoRef.current : null}
          cameraStatus={status}
          onStartCamera={() => controls.current?.start()}
          onStopCamera={() => controls.current?.stop()}
          onSwitchCamera={() => controls.current?.flip()}
        />
      </section>
    </>
  )
}

beforeEach(async () => {
  await setupI18n('en')
  vi.clearAllMocks()
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue()
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

it('can start, switch and stop the shared camera from the testing panel', async () => {
  const user = userEvent.setup()
  renderWithProviders(<CameraHarness />)
  const testing = screen.getByRole('region', { name: 'Testing' })
  await user.click(within(testing).getByRole('button', { name: 'Turn on camera' }))
  const switchButton = await within(testing).findByRole('button', { name: /switch camera/i })
  const startGuessing = within(testing).getByRole('button', { name: /start guessing/i })
  expect(startGuessing.compareDocumentPosition(switchButton) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  await user.click(switchButton)
  expect(cameras.first.stop).toHaveBeenCalledOnce()

  await user.click(within(testing).getByRole('button', { name: /turn off the camera/i }))
  expect(cameras.second.stop).toHaveBeenCalledOnce()
  expect(within(testing).getByRole('button', { name: 'Turn on camera' })).toBeInTheDocument()
})
