import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/Button'
import { HeatmapCanvas } from '@/components/HeatmapCanvas'
import { Legend } from '@/components/Legend'
import { OcclusionPreview } from '@/components/OcclusionPreview'
import { ProgressBar } from '@/components/ProgressBar'
import { useLab } from '@/features/lab/labStore'
import { LAB_ACTION } from '@/features/lab/labStyles'
import { chooseDeviceBudget } from '@/features/lab/deviceBudget'
import type { FrozenFrame } from '@/features/testing/FreezeFrame'
import * as db from '@/lib/db'
import { gradCam, summariseHeatMap, type HeatMapSummary } from '@/ml/explain/gradcam'
import { occlusionSensitivity } from '@/ml/explain/occlusion'
import { applyColormap, legendStops } from '@/ml/explain/colormap'
import type { HeatMap, TargetLayer } from '@/ml/types'

/**
 * T056, T057, T058 / FR-016, FR-017, FR-018, FR-019, D8, Principle III.
 *
 * Three obligations shape this component, and none of them is decoration.
 *
 * **Any class, not just the predicted one** (FR-016). The class selector lists
 * every class, and the hint says outright that asking why it did *not* pick the
 * other one is often more interesting — that question is most of the pedagogical
 * value of having a heat map at all.
 *
 * **Evidence, not the reason** (FR-018, Principle III). The framing copy is
 * permanent and adjacent to the map, not tucked behind a tooltip. A heat map
 * presented as "the reason" teaches a learner that the model reasons, which is the
 * single most damaging misconception this product could instil.
 *
 * **A text alternative** (FR-017, SC-009). A canvas is invisible to a screen
 * reader, so the positional description is the only route to the same information.
 * It is derived from the map by `summariseHeatMap`, and it refuses to name a
 * position when the evidence is spread out — saying "the top left" about a diffuse
 * map is a more confident claim than the data supports.
 */

/** Ten stops reads as a smooth ramp without becoming a pixel-hunting exercise. */
const LEGEND_STOPS = 10
const DEFAULT_OPACITY = 0.65

export interface HeatmapViewProps {
  readonly frozen: FrozenFrame | null
  readonly method: 'gradcam' | 'occlusion'
}

export function HeatmapView({ frozen, method }: HeatmapViewProps) {
  const { t } = useTranslation('explaining')
  const { classes, model, backend } = useLab()
  const [selection, setSelection] = useState<readonly string[] | null>(null)
  const headingId = useId()
  const budget = chooseDeviceBudget(backend, typeof window === 'undefined' ? 1440 : window.innerWidth)
  const selectedIds = (selection ?? classes.slice(0, 1).map((klass) => klass.id))
    .filter((id) => classes.some((klass) => klass.id === id))

  return (
    <section aria-labelledby={headingId} className="flex min-w-0 flex-col gap-4">
      <h3 id={headingId} className="font-display text-base">{t(`methods.${method}.title`)}</h3>
      <p className="text-sm text-ink-muted">{t(`methods.${method}.description`)}</p>
      {!model ? <p className="text-sm text-ink-muted">{t('needModel')}</p> : frozen ? (
      <>
      <fieldset className="min-w-0">
        <legend className="font-medium">{t('classSelector.label')}</legend>
        <p className="text-sm text-ink-muted">{t('classSelector.multiHint')}</p>
        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:gap-x-4">
          {classes.map((klass) => (
            <label key={klass.id} className="flex min-h-touch min-w-0 items-center gap-2">
              <input
                type="checkbox"
                checked={selectedIds.includes(klass.id)}
                onChange={(event) => {
                  setSelection(event.target.checked
                    ? [...selectedIds, klass.id]
                    : selectedIds.filter((id) => id !== klass.id))
                }}
              />
              <span className="break-words">{klass.name}</span>
            </label>
          ))}
        </div>
      </fieldset>
      {selectedIds.length > 0 ? (
        method === 'gradcam' ? <p className="text-sm text-ink-muted">{t('framing.brief')}</p> : null
      ) : (
        <p className="text-sm text-ink-muted">{t('classSelector.selectOne')}</p>
      )}
      {method === 'occlusion' && budget.reason !== null ? (
        <p className="text-sm text-ink-muted" data-testid="coarse-grid-note">
          {t('compare.coarseGrid', { size: budget.occlusionGridSize })}
        </p>
      ) : null}
      <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-2">
        {classes.map((klass, index) => selectedIds.includes(klass.id) ? (
          <ClassHeatmap key={klass.id} frozen={frozen} classIndex={index} method={method} gridSize={budget.occlusionGridSize} />
        ) : null)}
      </div>
      </>
      ) : null}
    </section>
  )
}

function ClassHeatmap({ frozen, classIndex, method, gridSize }: {
  readonly frozen: FrozenFrame
  readonly classIndex: number
  readonly method: 'gradcam' | 'occlusion'
  readonly gridSize: number
}) {
  const { t } = useTranslation('explaining')
  const { classes, model, backbone, runId } = useLab()

  const [targetLayer, setTargetLayer] = useState<TargetLayer>('conv_pw_13_relu')
  const [opacity, setOpacity] = useState(DEFAULT_OPACITY)
  const [map, setMap] = useState<HeatMap | null>(null)
  const [computing, setComputing] = useState(false)
  const [failed, setFailed] = useState(false)
  const [cancelled, setCancelled] = useState(false)
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const requestRef = useRef(0)
  const abortRef = useRef<AbortController | null>(null)
  const recalculateLayerRef = useRef(false)

  const explainedClass = classes[classIndex] ?? null

  // The map belongs to one (frame, class, layer) triple. Clearing it when any of
  // them changes is what stops a stale map being shown as though it described the
  // new selection — which would look entirely plausible and be wrong.
  useEffect(() => {
    requestRef.current += 1
    setMap(null)
    setFailed(false)
    setCancelled(false)
    setProgress(null)
    setComputing(false)
    return () => {
      requestRef.current += 1
      abortRef.current?.abort()
      abortRef.current = null
    }
  }, [frozen.hash, model, backbone, runId, classIndex, targetLayer, method, gridSize])

  const explain = useCallback(async () => {
    if (!frozen || !model || !backbone || !explainedClass) return

    const request = ++requestRef.current
    const controller = new AbortController()
    abortRef.current = controller
    setComputing(true)
    setFailed(false)
    setCancelled(false)
    setProgress(null)

    // D8: keyed on the frame, the class, the method AND the method's parameters.
    // A map computed for `conv_pw_11_relu` must be a miss for a 7×7 request, and
    // `degenerate` is part of the key so an all-zero result is never later served
    // as though it were a real one.
    const key = {
      // Explanations are scoped to a training run: the same frame explained by a
      // retrained model is a different answer. With no run recorded (an
      // unsaved/anonymous state) the cache is skipped rather than shared.
      runId: runId ?? '',
      frameHash: frozen.hash,
      classId: explainedClass.id,
      method,
      params: method === 'gradcam'
        ? { targetLayer, degenerate: 0 }
        : { gridSize, patchSize: Math.round(frozen.image.width / gridSize), stride: Math.round(frozen.image.width / gridSize), degenerate: 0 },
    }

    try {
      if (runId) {
        const cached = await db.findExplanation(key)
        if (cached) {
          if (request !== requestRef.current) return
          if (controller.signal.aborted) {
            setCancelled(true)
            return
          }
          setMap({
            values: cached.map,
            width: cached.width,
            height: cached.height,
            method,
            classIndex,
            params: cached.params,
          })
          return
        }
      }

      const computed = method === 'gradcam'
        ? await gradCam(model, backbone, { image: frozen.image, classIndex, targetLayer })
        : await occlusionSensitivity(model, backbone, {
            image: frozen.image,
            classIndex,
            gridSize,
            signal: controller.signal,
            onProgress: (done, total) => {
              if (request === requestRef.current) setProgress({ done, total })
            },
          })

      if (request === requestRef.current) {
        setMap(computed)
      }

      // Cached at its METHOD-SPECIFIC native resolution (D8, data-model.md). A
      // single "7 or 14" assumption here would corrupt every occlusion map stored
      // by US3.
      if (runId) {
        await db.cacheExplanation({
          runId,
          frameHash: frozen.hash,
          classId: explainedClass.id,
          method,
          map: computed.values,
          width: computed.width,
          height: computed.height,
          params: computed.params,
        })
      }
    } catch {
      if (request === requestRef.current) {
        if (controller.signal.aborted) setCancelled(true)
        else setFailed(true)
      }
    } finally {
      if (request === requestRef.current) {
        setComputing(false)
        setProgress(null)
        abortRef.current = null
      }
    }
  }, [frozen, model, backbone, explainedClass, classIndex, targetLayer, runId, method, gridSize])

  useEffect(() => {
    if (!recalculateLayerRef.current) return
    recalculateLayerRef.current = false
    void explain()
  }, [explain, targetLayer])

  const summary = useMemo<HeatMapSummary | null>(() => (map ? summariseHeatMap(map) : null), [map])

  const textAlternative = useMemo(() => {
    if (!summary || !explainedClass) return ''
    if (summary.degenerate) return t('alt.degenerate', { name: explainedClass.name })
    if (summary.diffuse) return t('alt.diffuse', { name: explainedClass.name })
    return t('alt.concentrated', {
      name: explainedClass.name,
      vertical: t(`alt.vertical.${summary.vertical}`),
      horizontal: t(`alt.horizontal.${summary.horizontal}`),
    })
  }, [summary, explainedClass, t])

  const overlay = useMemo(() => (map ? applyColormap(map, opacity) : null), [map, opacity])
  const stops = useMemo(() => legendStops(LEGEND_STOPS), [])
  if (!model) return <p className="text-sm text-ink-muted">{t('needModel')}</p>
  return (
    <section className="flex min-w-0 flex-col gap-4 rounded border border-border-subtle p-3" aria-label={explainedClass?.name}>
      <h4 className="break-words font-semibold">{explainedClass?.name}</h4>
      {computing && method === 'occlusion' ? (
        <ProgressBar
          label={t('compare.occlusionTitle')}
          value={progress ? progress.done / progress.total : null}
          detail={progress ? t('compare.progressOcclusion', progress) : t('computing')}
          action={<Button variant="secondary" onClick={() => abortRef.current?.abort()}>{t('compare.cancel')}</Button>}
        />
      ) : (
      <Button variant="secondary" onClick={() => void explain()} busy={computing} className={LAB_ACTION} aria-label={`${map ? t('recompute') : t('explain')}: ${explainedClass?.name ?? ''}`}>
        {map ? t('recompute') : t('explain')}
      </Button>
      )}

      {cancelled ? <p role="status" className="text-sm text-ink-muted">{t('compare.cancelled')}</p> : null}

      {failed ? (
        <p role="alert" className="text-sm text-magenta">
          {t('failed')}
        </p>
      ) : null}

      {method === 'gradcam' ? <fieldset className="flex flex-col gap-1 rounded border border-border-subtle p-2">
        <legend className="px-1 text-sm font-medium">{t('detail.label')}</legend>
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          {(
            [
              ['conv_pw_13_relu', t('detail.coarseLabel')],
              ['conv_pw_11_relu', t('detail.fineLabel')],
            ] as const
          ).map(([layer, label]) => (
            <label key={layer} className="flex min-h-touch items-center gap-2">
              <input
                type="radio"
                name={`target-layer-${explainedClass?.id ?? ''}`}
                checked={targetLayer === layer}
                onChange={() => {
                  recalculateLayerRef.current = map !== null || computing
                  setTargetLayer(layer)
                }}
              />
              <span>{label}</span>
            </label>
          ))}
        </div>
        <span className="text-sm text-ink-muted">{t('detail.hint')}</span>
      </fieldset> : null}

      {map && overlay ? (
        <>
          {method === 'occlusion' ? (
            <OcclusionPreview base={frozen.canvas} gridSize={map.width} label={t('compare.occlusionPhotoAlt')} />
          ) : null}
          <HeatmapCanvas
            base={frozen.canvas}
            overlay={overlay}
            mapWidth={map.width}
            mapHeight={map.height}
            textAlternative={textAlternative}
          />

          <Legend
            stops={stops}
            lowLabel={t('legend.low')}
            highLabel={t('legend.high')}
          />

          {/* FR-019: the opacity slider, so the photo underneath stays visible. */}
          <label className="flex flex-col gap-1">
            <span className="font-medium">{t('opacity.label')}</span>
            <input
              type="range"
              min={0}
              max={100}
              value={Math.round(opacity * 100)}
              onChange={(event) => {
                setOpacity(Number(event.target.value) / 100)
              }}
              className="min-h-touch"
            />
            <span className="text-sm text-ink-muted">{t('opacity.hint')}</span>
          </label>

          {/* T057 — the text alternative, as visible prose and not only as the
              canvas label. A sighted learner benefits from being told where to look
              too, and it makes the claim the map is making checkable in words. */}
          <section className="rounded bg-surface-sunken p-3">
            <p data-testid={method === 'gradcam' ? 'heatmap-description' : 'occlusion-description'} className="text-sm">
              {textAlternative}
            </p>
          </section>

          <p className="text-sm text-ink-muted">{t('framing.coarse', { size: map.width })}</p>

        </>
      ) : null}
    </section>
  )
}
