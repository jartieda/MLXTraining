import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/Button'
import { LAB_ACTION } from '@/features/lab/labStyles'
import { useLab } from '@/features/lab/labStore'
import {
  CameraError,
  canvasToJpeg,
  frameToImageSource,
  listCameras,
  startCamera,
  switchCamera,
  waitForFrame,
  type ActiveCamera,
  type CameraDevice,
  type CameraErrorKind,
} from '@/lib/camera'
import * as db from '@/lib/db'

/**
 * T042, T047 / FR-002, FR-005, D4, D7, Scenario 1.4.
 *
 * Three things here are load-bearing.
 *
 * **The pooled embedding is computed AT CAPTURE TIME** (D4, R2). This is the
 * decision that makes SC-002's 30-second training budget comfortable rather than
 * tight: pressing Train then fits a small head over cached vectors instead of
 * running the backbone over every photo. It also means capture is the expensive
 * operation, which is why the burst is throttled and reports progress.
 *
 * **A quota error stops the burst and keeps what was written** (D7). Losing
 * captured photos silently is the worst failure this product has, so the burst
 * goes through `addSampleBurst`, which commits each photo on its own, and the
 * message states exactly how many were saved.
 *
 * **Every hardware and permission failure is a named state with a remedy**
 * (Scenario 1.4). "Camera unavailable" tells a learner nothing; "another app is
 * using the camera" tells her what to close. Each one also offers the upload
 * path, because the lab is fully usable without a camera at all (FR-003).
 */

/** Five frames a second while held. Fast enough to feel continuous, slow enough
 *  that each frame's backbone pass and IndexedDB write keep up on a phone. */
const BURST_INTERVAL_MS = 200

type Notice =
  | { readonly kind: 'saved'; readonly count: number; readonly className: string }
  | { readonly kind: 'quota'; readonly count: number }
  | { readonly kind: 'refused' }

export interface CameraCaptureProps {
  /**
   * Owned by the lab page rather than by this component, because the live
   * prediction panel (T046) and the freeze-frame control (T055) sample the same
   * element. Two `<video>` elements bound to one `MediaStream` would double the
   * decode cost for no benefit, and on a phone that is the difference between a
   * smooth preview and a stuttering one.
   */
  readonly videoRef: React.RefObject<HTMLVideoElement | null>
  readonly onStatusChange?: (status: CameraStatus) => void
  readonly onControlsReady?: (controls: CameraControls | null) => void
}

export interface CameraStatus {
  readonly active: boolean
  readonly starting: boolean
  readonly failure: CameraErrorKind | null
}

export interface CameraControls {
  readonly start: () => void
  readonly stop: () => void
  readonly flip: () => void
}

export function CameraCapture({ videoRef, onStatusChange, onControlsReady }: CameraCaptureProps) {
  const { t } = useTranslation('capture')
  const {
    projectId,
    project,
    classes,
    sampleCounts,
    selectedClassId,
    backbone,
    backboneLoading,
    refreshClasses,
  } = useLab()

  const scratchRef = useRef<HTMLCanvasElement | null>(null)
  const cameraRef = useRef<ActiveCamera | null>(null)
  const requestRef = useRef(0)
  const burstRef = useRef<{ stop: boolean; count: number }>({ stop: false, count: 0 })

  const [active, setActive] = useState(false)
  const [starting, setStarting] = useState(false)
  const [failure, setFailure] = useState<CameraErrorKind | null>(null)
  const [devices, setDevices] = useState<readonly CameraDevice[]>([])
  const [bursting, setBursting] = useState(false)
  const [burstCount, setBurstCount] = useState(0)
  const [notice, setNotice] = useState<Notice | null>(null)

  const selectedClass = classes.find((klass) => klass.id === selectedClassId) ?? null
  const selectedSampleCount = selectedClass ? (sampleCounts[selectedClass.id] ?? 0) : null

  const stop = useCallback(() => {
    requestRef.current += 1
    burstRef.current.stop = true
    cameraRef.current?.stop()
    cameraRef.current = null
    setActive(false)
    setBursting(false)
    setStarting(false)
    setFailure(null)
  }, [])

  useEffect(() => {
    onStatusChange?.({ active, starting, failure })
  }, [active, starting, failure, onStatusChange])

  // Released on unmount without exception. A stream left running keeps the camera
  // light on after a learner has navigated away, which reads as the lab watching
  // her — and is the single most alarming bug this feature could ship with.
  useEffect(() => stop, [stop])

  const start = useCallback(async (deviceId?: string) => {
    const request = ++requestRef.current
    setStarting(true)
    setFailure(null)
    try {
      const camera = await startCamera(deviceId === undefined ? {} : { deviceId })
      if (request !== requestRef.current) {
        camera.stop()
        return
      }
      cameraRef.current?.stop()
      cameraRef.current = camera

      const video = videoRef.current
      if (video) {
        video.srcObject = camera.stream
        await video.play().catch(() => undefined)
        await waitForFrame(video)
      }

      if (request !== requestRef.current) return
      setActive(true)
      // Labels are withheld until permission has been granted at least once, so
      // the device list is only worth reading after a successful start.
      setDevices(await listCameras())
    } catch (error) {
      if (request !== requestRef.current) return
      cameraRef.current?.stop()
      cameraRef.current = null
      setFailure(error instanceof CameraError ? error.kind : 'unknown')
      setActive(false)
    } finally {
      if (request === requestRef.current) setStarting(false)
    }
  }, [videoRef])

  const flip = useCallback(async () => {
    const camera = cameraRef.current
    if (!camera) return
    const request = ++requestRef.current
    setStarting(true)
    setFailure(null)
    try {
      const replacement = await switchCamera(camera)
      if (request !== requestRef.current) {
        replacement.stop()
        return
      }
      cameraRef.current = replacement
      const video = videoRef.current
      if (video) {
        video.srcObject = replacement.stream
        await video.play().catch(() => undefined)
        await waitForFrame(video)
      }
      // Scenario 8.2: already-captured photos are untouched by a camera switch.
      // Nothing here reads or writes a sample, which is the guarantee.
    } catch (error) {
      if (request === requestRef.current) setFailure(error instanceof CameraError ? error.kind : 'unknown')
    } finally {
      if (request === requestRef.current) setStarting(false)
    }
  }, [videoRef])

  useEffect(() => {
    onControlsReady?.({ start: () => void start(), stop, flip: () => void flip() })
    return () => onControlsReady?.(null)
  }, [onControlsReady, start, stop, flip])

  /** One frame → an ImageSource, a JPEG blob, and a pooled embedding (D4). */
  async function buildSample(): Promise<db.NewSample | null> {
    const video = videoRef.current
    if (!video || !projectId || !selectedClassId || !backbone || !project) return null

    scratchRef.current ??= document.createElement('canvas')
    const canvas = scratchRef.current

    // The DOM-to-ML boundary. `frameToImageSource` centre-crops and scales to
    // 224; nothing inside src/ml/ ever sees a video element (Principle VI).
    const image = frameToImageSource(video, canvas)
    const [blob, embedding] = await Promise.all([canvasToJpeg(canvas), backbone.embed(image)])

    return {
      projectId,
      classId: selectedClassId,
      image: blob,
      embedding,
      embeddingAlpha: project.backboneAlpha,
      source: 'camera',
    }
  }

  async function captureOne() {
    if (!selectedClass) return

    const estimate = await db.estimateStorage()
    if (estimate.shouldRefuse) {
      setNotice({ kind: 'refused' })
      return
    }

    const sample = await buildSample()
    if (!sample) return

    const result = await db.addSampleBurst([sample])
    await refreshClasses()
    setNotice(
      result.stoppedByQuota
        ? { kind: 'quota', count: result.saved }
        : { kind: 'saved', count: result.saved, className: selectedClass.name },
    )
  }

  /**
   * Press-and-hold burst (FR-002).
   *
   * Frames are captured one at a time in sequence rather than queued up: each one
   * costs a backbone pass, and letting a phone accumulate a backlog of undecoded
   * frames is how the preview freezes while the counter races ahead of what is
   * actually saved.
   */
  async function startBurst() {
    if (!selectedClass || bursting) return

    const estimate = await db.estimateStorage()
    if (estimate.shouldRefuse) {
      setNotice({ kind: 'refused' })
      return
    }

    burstRef.current = { stop: false, count: 0 }
    setBursting(true)
    setBurstCount(0)
    setNotice(null)

    let saved = 0
    let hitQuota = false

    while (!burstRef.current.stop) {
      const started = Date.now()
      const sample = await buildSample()
      if (!sample) break

      const result = await db.addSampleBurst([sample])
      if (result.stoppedByQuota) {
        hitQuota = true
        break
      }

      saved += result.saved
      setBurstCount(saved)

      const remaining = BURST_INTERVAL_MS - (Date.now() - started)
      if (remaining > 0) await new Promise((resolve) => setTimeout(resolve, remaining))
    }

    setBursting(false)
    await refreshClasses()
    setNotice(
      hitQuota
        ? { kind: 'quota', count: saved }
        : { kind: 'saved', count: saved, className: selectedClass.name },
    )
  }

  function endBurst() {
    burstRef.current.stop = true
  }

  const canCapture = active && selectedClass !== null && backbone !== null && !backboneLoading

  return (
    <div className="flex flex-col gap-3">
      <h3 className="text-base font-semibold">{t('camera.heading')}</h3>

      {selectedClass ? (
        <p aria-live="polite" className="text-sm text-ink-muted">
          {t(active ? 'classes.capturing' : 'classes.selected', { name: selectedClass.name })}
          {' · '}
          {selectedSampleCount === 0
            ? t('classes.countZero')
            : t('classes.count', { count: selectedSampleCount ?? 0 })}
        </p>
      ) : null}

      {failure ? <CameraFailure kind={failure} onRetry={() => void start()} /> : null}

      {starting ? (
        <p role="status" className="text-sm text-ink-muted">
          {t(active ? 'camera.switching' : 'camera.starting')}
        </p>
      ) : null}

      <div className="flex flex-col gap-3 md:flex-row md:items-start md:gap-4">
        <div
          data-testid="camera-preview-frame"
          className={
            active
              ? 'relative mx-auto w-full max-w-[15rem] overflow-hidden rounded border border-border-subtle bg-navy sm:max-w-[18rem] md:mx-0 md:w-[18rem] md:max-w-none'
              : 'h-px w-px overflow-hidden'
          }
        >
          <video
            ref={videoRef}
            playsInline
            muted
            aria-label={t('camera.preview')}
            aria-hidden={!active}
            className={active ? 'aspect-square w-full object-cover' : 'h-px w-px'}
          />
        </div>

        {!active ? (
          <div className="flex flex-1 items-start">
            <Button onClick={() => void start()} busy={starting} className={LAB_ACTION}>
              {t('camera.start')}
            </Button>
          </div>
        ) : (
          <div className="flex flex-1 flex-col gap-2">
            <Button onClick={() => void captureOne()} disabled={!canCapture} className={LAB_ACTION}>
              {t('camera.capture')}
            </Button>

            <Button
              variant="secondary"
              disabled={!canCapture}
              className={LAB_ACTION}
              // Pointer events, not mouse events: the same handler then serves a
              // finger, a stylus and a mouse, which is what FR-045 and Scenario 8.4
              // both need. `onPointerLeave` and `onPointerCancel` matter as much as
              // `onPointerUp` — a finger sliding off the button must end the burst,
              // not leave it running invisibly.
              onPointerDown={() => void startBurst()}
              onPointerUp={endBurst}
              onPointerLeave={endBurst}
              onPointerCancel={endBurst}
              // Keyboard equivalent, because press-and-hold has none. Space or Enter
              // starts, and a second press stops (SC-009, FR-046).
              onKeyDown={(event) => {
                if (event.key === ' ' || event.key === 'Enter') {
                  event.preventDefault()
                  if (bursting) endBurst()
                  else void startBurst()
                }
              }}
            >
              {bursting ? t('camera.capturing', { count: burstCount }) : t('camera.burst')}
            </Button>

            <p className="text-sm text-ink-muted">{t('camera.burstHint')}</p>

            <div className="flex flex-col items-stretch gap-2 sm:flex-row sm:flex-wrap">
              <Button variant="ghost" onClick={() => void flip()} busy={starting}>
                {t('camera.switch')}
              </Button>
              <Button variant="ghost" onClick={stop}>
                {t('camera.stop')}
              </Button>
            </div>

            {devices.length > 1 ? (
              <label className="flex flex-col gap-1 text-sm">
                <span className="text-ink-muted">{t('camera.chooseDevice')}</span>
                <select
                  onChange={(event) => void start(event.target.value)}
                  className="min-h-touch rounded border border-border-subtle bg-surface px-2"
                >
                  {devices.map((device, index) => (
                    <option key={device.deviceId} value={device.deviceId}>
                      {/* Labels are empty before permission is granted, so a fallback
                          is required rather than optional — otherwise the picker
                          renders as a list of blank options. */}
                      {device.label || t('camera.deviceFallback', { index: index + 1 })}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
          </div>
        )}
      </div>

      {/* aria-live: a learner using a screen reader gets no feedback from a
          thumbnail appearing, so the count has to be announced. */}
      <p aria-live="polite" className="text-sm text-ink-muted">
        {notice?.kind === 'saved'
          ? t('camera.captured', { count: notice.count, name: notice.className })
          : null}
        {notice?.kind === 'quota' ? t('quota.burstStopped', { count: notice.count }) : null}
        {notice?.kind === 'refused' ? t('quota.refused') : null}
      </p>
    </div>
  )
}

/**
 * T047 / Scenario 1.4 — each failure named, with its own remedy.
 *
 * Every branch offers the upload path, because the lab genuinely works without a
 * camera (FR-003) and a dead end here would end a lesson for a learner on a
 * borrowed desktop.
 */
export function CameraFailure({
  kind,
  onRetry,
}: {
  readonly kind: CameraErrorKind
  readonly onRetry: () => void
}) {
  const { t } = useTranslation('capture')

  const key =
    kind === 'permission-denied'
      ? 'denied'
      : kind === 'no-device'
        ? 'noDevice'
        : kind === 'in-use'
          ? 'inUse'
          : kind === 'insecure-context'
            ? 'insecure'
            : 'unsupported'

  return (
    <div role="alert" className="flex flex-col gap-2 rounded border border-orange bg-surface p-3">
      <h4 className="font-semibold">{t(`permission.${key}Title`)}</h4>
      <p className="text-sm">{t(`permission.${key}Body`)}</p>
      {/* Retrying is pointless where there is no camera or no secure context, so
          the button only appears where it could actually help. */}
      {kind === 'permission-denied' || kind === 'in-use' ? (
        <Button variant="secondary" onClick={onRetry}>
          {t('permission.tryAgain')}
        </Button>
      ) : null}
    </div>
  )
}
