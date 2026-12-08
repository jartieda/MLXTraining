import { Link, useLocation, useNavigate } from 'react-router'
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Button } from '@/components/Button'
import { TextLink } from '@/components/TextLink'
import { useTranslation } from 'react-i18next'
import { LabLayout } from '@/routes/AppShell'
import { ClassList } from './ClassList'
import { CameraCapture } from './CameraCapture'
import { UploadSamples } from './UploadSamples'
import { SampleGrid } from './SampleGrid'
import { TrainPanel } from '@/features/training/TrainPanel'
import { ResultsPanel } from '@/features/results/ResultsPanel'
import { LivePrediction } from '@/features/testing/LivePrediction'
import { FreezeFrame, type FrozenFrame } from '@/features/testing/FreezeFrame'
import { HeatmapView } from '@/features/explaining/HeatmapView'
import { CompareView } from '@/features/explaining/CompareView'
import { useLab } from '@/features/lab/labStore'
import { useBackbone } from '@/features/lab/useBackbone'
import { useOwnerId } from '@/features/auth/session'
import * as db from '@/lib/db'
import { CvChallengeGuide, CvChallenges } from '@/features/cvLab/CvChallenges'
import { CvMissions } from '@/features/cvLab/CvMissions'
import {
  CV_CHALLENGES,
  challengeBySlug,
  challengeOfProject,
  challengeTestClassId,
  datasetUrl,
  fetchManifest,
} from '@/features/cvLab/challenges'
import { missionPath } from '@/features/cvLab/missions'
import {
  CV_LAB_BASE,
  LAB_TABS,
  cvChallengePath,
  isLabTab,
  labTabPath,
  parseLabRoute,
  type LabTab,
} from '@/features/lab/labRoutes'

/**
 * The lab — US1's three panels in one screen.
 *
 * The panel order is the order of the work: show it examples, train it, try it
 * out. Below `md` they stack in that order, so scrolling down a phone follows
 * what a learner is actually doing rather than a desktop column order that
 * happens to read left to right (FR-045, SC-004).
 *
 * The `<video>` element is owned here rather than inside `CameraCapture`, because
 * the live-prediction panel samples the same element. Two `<video>`s bound to one
 * `MediaStream` would double the decode cost for nothing, and on a phone that is
 * a stuttering preview.
 */
export function LabPage() {
  const navigate = useNavigate()
  const { t } = useTranslation(['capture', 'training', 'testing', 'explaining', 'cvlab', 'home'])
  const { pathname, search } = useLocation()
  // The screen is the URL: tabs, challenges and projects each have their own path.
  const route = parseLabRoute(pathname, CV_LAB_BASE)
  const tab = route.tab
  const challenge = challengeBySlug(route.challengeSlug)
  // `undefined` while looking, `null` when this challenge has not been loaded yet.
  const [challengeProjectId, setChallengeProjectId] = useState<string | null | undefined>(undefined)
  const [defaultProjectId, setDefaultProjectId] = useState<string | null>(null)
  const [testPhotos, setTestPhotos] = useState<
    readonly { url: string; label: string; expectedLabel: string }[]
  >([])
  const [testResults, setTestResults] = useState<
    Record<string, { expectedLabel: string; correct: boolean }>
  >({})
  const ownerId = useOwnerId()

  const {
    classes,
    project,
    settings,
    staleEmbeddings,
    openProject,
    closeProject,
    backboneLoading,
    backboneError,
  } = useLab()
  const videoRef = useRef<HTMLVideoElement>(null)
  const startCameraRef = useRef<(() => void) | null>(null)
  const [cameraActive, setCameraActive] = useState(false)
  const [denied, setDenied] = useState(false)
  const [frozen, setFrozen] = useState<FrozenFrame | null>(null)
  const [resolvingDefaultProject, setResolvingDefaultProject] = useState(false)
  const [draftName, setDraftName] = useState('')
  const [createProblem, setCreateProblem] = useState<string | null>(null)
  const registerStartCamera = useCallback((start: (() => void) | null) => {
    startCameraRef.current = start
  }, [])

  async function createFirstProject() {
    try {
      const created = await db.createProject(draftName.trim(), ownerId)
      void navigate(`${CV_LAB_BASE}/${created.id}`)
    } catch (error) {
      if (error instanceof db.StorageError && error.code === 'INVALID_NAME') {
        setCreateProblem(
          draftName.trim().length === 0 ? t('projects:nameTooShort') : t('projects:nameTooLong'),
        )
      } else {
        setCreateProblem(t('common:error.generic', { ns: 'common' }))
      }
    }
  }

  useBackbone(settings.backboneAlpha)

  // Old links such as /lab/<projectId>?tab=challenges become the new paths.
  useEffect(() => {
    const legacy = new URLSearchParams(search).get('tab')
    if (!isLabTab(legacy)) return
    const origin = route.projectId ? challengeOfProject(route.projectId) : null
    const slug = legacy === 'challenges' ? CV_CHALLENGES.find((item) => item.id === origin)?.slug : undefined
    void navigate(slug ? cvChallengePath(slug) : labTabPath(CV_LAB_BASE, legacy), { replace: true })
  }, [search, route.projectId, navigate])

  useEffect(() => {
    if (route.challengeSlug && !challenge) void navigate(labTabPath(CV_LAB_BASE, 'challenges'), { replace: true })
  }, [route.challengeSlug, challenge, navigate])

  function handleTabKey(event: KeyboardEvent<HTMLButtonElement>, current: LabTab) {
    const index = LAB_TABS.indexOf(current)
    const length = LAB_TABS.length
    const next = {
      ArrowRight: LAB_TABS[(index + 1) % length],
      ArrowLeft: LAB_TABS[(index + length - 1) % length],
      Home: LAB_TABS[0],
      End: LAB_TABS[length - 1],
    }[event.key]
    if (!next) return
    event.preventDefault()
    void navigate(labTabPath(CV_LAB_BASE, next))
    document.getElementById(`cv-tab-${next}`)?.focus()
  }

  // The challenge's own project, if it was loaded on this device.
  useEffect(() => {
    setChallengeProjectId(undefined)
    if (!challenge) return
    let live = true
    void db.listProjects(ownerId).then((projects) => {
      if (live) setChallengeProjectId(projects.find((item) => challengeOfProject(item.id) === challenge.id)?.id ?? null)
    })
    return () => {
      live = false
    }
  }, [challenge, ownerId])

  // «Herramientas» opens your latest own project, never one that came from a challenge.
  const activeProjectId =
    tab === 'challenges' ? (challengeProjectId ?? null) : (route.projectId ?? defaultProjectId)

  // A project loaded from a challenge offers that challenge's test photos to explain.
  useEffect(() => {
    setTestPhotos([])
    setTestResults({})
    const challengeId = activeProjectId ? challengeOfProject(activeProjectId) : null
    if (!challengeId) return
    let live = true
    void fetchManifest(challengeId).then((manifest) => {
      if (!live || !manifest?.test) return
      setTestPhotos(
        manifest.test.map((photo, index) => ({
          url: datasetUrl(challengeId, photo.file),
          label: photo.label ?? t('cvlab:challenges.testPhoto', { number: index + 1 }),
          expectedLabel: t(
            `cvlab:challenges.items.${challengeId}.classes.${challengeTestClassId(challengeId, photo.file, photo.classId)}`,
            { defaultValue: t('cvlab:challenges.unknownClass') },
          ),
        })),
      )
    })
    return () => {
      live = false
    }
  }, [activeProjectId, t])

  const recordTestPrediction = useCallback(
    (_url: string, expectedLabel: string, predictedIndex: number | null) => {
      if (predictedIndex === null) return
      const predictedLabel = classes[predictedIndex]?.name
      if (!predictedLabel) return
      setTestResults((current) => {
        const url = _url
        if (current[url]) return current
        return {
          ...current,
          [url]: {
            expectedLabel,
            correct: predictedLabel === expectedLabel,
          },
        }
      })
    },
    [classes],
  )
  const testSummary = useMemo(() => {
    const summary: Record<string, { correct: number; total: number }> = {}
    for (const result of Object.values(testResults)) {
      const current = summary[result.expectedLabel] ?? { correct: 0, total: 0 }
      current.total += 1
      if (result.correct) current.correct += 1
      summary[result.expectedLabel] = current
    }
    return summary
  }, [testResults])

  useEffect(() => {
    if (route.projectId || tab !== 'tools') {
      setResolvingDefaultProject(false)
      return
    }

    let live = true
    setResolvingDefaultProject(true)

    void (async () => {
      const projects = await db.listProjects(ownerId)
      if (!live) return
      setDefaultProjectId(projects.find((item) => !challengeOfProject(item.id))?.id ?? null)
      setResolvingDefaultProject(false)
    })()

    return () => {
      live = false
    }
  }, [route.projectId, ownerId, tab])

  useEffect(() => {
    if (!activeProjectId) {
      setDenied(false)
      return
    }
    let live = true

    void (async () => {
      // D9: a project id arriving from a URL or a stale bookmark must not open
      // another account's work on a shared device.
      const owned = await db.getProject(activeProjectId, ownerId)
      if (!live) return
      if (!owned) {
        setDenied(true)
        return
      }
      setDenied(false)
      await openProject(activeProjectId)
    })()

    return () => {
      live = false
    }
  }, [activeProjectId, ownerId, openProject])

  // Disposes the backbone and the model on leaving the lab. The store owns both,
  // and this is the only place their lifetime ends (R8).
  useEffect(() => closeProject, [closeProject])

  // A challenge opens in the same layout as «Herramientas», with its classes already
  // loaded; the layout is rendered once, in whichever tab is showing it.
  const inChallengeView = tab === 'challenges' && challenge !== undefined && Boolean(challengeProjectId)
  const loadedProject = project && project.id === activeProjectId ? project : null

  let tools: ReactNode
  if (!activeProjectId) {
    if (resolvingDefaultProject) {
      tools = (
        <p aria-live="polite" className="text-sm text-ink-muted">
          {t('common:action.loading', { ns: 'common' })}
        </p>
      )
    } else {
      tools = (
        <div className="flex flex-col gap-3">
          <h2 className="font-display text-2xl">{t('capture:panelTitle')}</h2>
          <p className="text-ink-muted">{t('projects:empty', { ns: 'projects' })}</p>
          <form
            className="flex max-w-md flex-col gap-2"
            onSubmit={(event) => {
              event.preventDefault()
              void createFirstProject()
            }}
          >
            <label className="flex flex-col gap-1">
              <span className="font-medium">{t('projects:nameLabel', { ns: 'projects' })}</span>
              <input
                value={draftName}
                maxLength={60}
                placeholder={t('projects:namePlaceholder', { ns: 'projects' })}
                onChange={(event) => {
                  setDraftName(event.target.value)
                }}
                className="min-h-touch rounded border border-border-subtle bg-surface px-2"
              />
            </label>
            {createProblem ? (
              <p role="alert" className="text-sm text-magenta">
                {createProblem}
              </p>
            ) : null}
            <div>
              <Button type="submit">{t('projects:create', { ns: 'projects' })}</Button>
            </div>
          </form>
          <TextLink variant="button" to="/projects">
            {t('common:nav.projects', { ns: 'common' })}
          </TextLink>
        </div>
      )
    }
  } else if (denied) {
    tools = (
      <div className="flex flex-col gap-3">
        <h2 className="font-display text-2xl">{t('common:error.notFound', { ns: 'common' })}</h2>
        <p className="text-ink-muted">{t('common:error.notFoundBody', { ns: 'common' })}</p>
        <TextLink variant="button" to="/projects">
          {t('common:nav.projects', { ns: 'common' })}
        </TextLink>
      </div>
    )
  } else {
    tools = (
      <div className="flex flex-col gap-6">
        <header className="flex flex-col gap-1">
          {/* The challenge page has its own breadcrumb. */}
          {inChallengeView ? null : (
            <nav aria-label={t('common:nav.breadcrumbs', { ns: 'common' })}>
              <ol className="flex list-none flex-wrap items-center gap-2 p-0">
                <li>
                  <TextLink variant="button" to="/projects">
                    {t('common:nav.projects', { ns: 'common' })}
                  </TextLink>
                </li>
                {loadedProject?.name ? (
                  <>
                    <li aria-hidden="true" className="text-ink-muted">
                      /
                    </li>
                    <li aria-current="page" className="text-sm font-medium">
                      {loadedProject.name}
                    </li>
                  </>
                ) : null}
              </ol>
            </nav>
          )}
          <h2 className="font-display text-2xl">{loadedProject?.name ?? ''}</h2>
        </header>

        {/* D4: after a detail-level change the cached embeddings are stale and are
          recomputed lazily. Stated rather than hidden, and with the reassurance
          that matters — the photos themselves are safe. */}
        {staleEmbeddings > 0 ? (
          <p className="rounded border border-orange p-2 text-sm">
            {t('training:recompute.body', { ns: 'training' })}
          </p>
        ) : null}

        {backboneLoading ? (
          <p aria-live="polite" className="text-sm text-ink-muted">
            {t('common:backend.checking', { ns: 'common' })}
          </p>
        ) : null}

        {/* Nothing in the lab works without the backbone, so this is stated plainly
          rather than left as two disabled buttons. */}
        {backboneError ? (
          <div role="alert" className="rounded border border-magenta p-3">
            <p className="text-sm font-semibold">{t('common:error.title', { ns: 'common' })}</p>
            <p className="text-sm">{t('common:error.generic', { ns: 'common' })}</p>
            <p className="mt-1 text-xs text-ink-muted">{backboneError}</p>
          </div>
        ) : null}

        <LabLayout
          capture={
            <div className="flex flex-col gap-4">
              <h2 id="panel-capture" className="font-display text-lg">
                {t('capture:panelTitle')}
              </h2>
              <p className="text-sm text-ink-muted">{t('capture:panelIntro')}</p>
              <ClassList />
              <CameraCapture
                videoRef={videoRef}
                onActiveChange={setCameraActive}
                onStartReady={registerStartCamera}
              />
              <UploadSamples />
              <SampleGrid />
            </div>
          }
          training={
            <div className="flex flex-col gap-4">
              <h2 id="panel-training" className="font-display text-lg">
                {t('training:panelTitle', { ns: 'training' })}
              </h2>
              <TrainPanel />
            </div>
          }
          results={
            <div className="flex flex-col gap-4">
              <ResultsPanel />
            </div>
          }
          testing={
            <div className="flex flex-col gap-4">
              <h2 id="panel-testing" className="font-display text-lg">
                {t('testing:panelTitle', { ns: 'testing' })}
              </h2>
              <p className="text-sm text-ink-muted">{t('testing:panelIntro', { ns: 'testing' })}</p>
              <LivePrediction
                video={cameraActive ? videoRef.current : null}
                onStartCamera={() => startCameraRef.current?.()}
              />
            </div>
          }
          explaining={
            <div className="flex flex-col gap-4">
              <h2 id="panel-explaining" className="font-display text-lg">
                {t('explaining:panelTitle', { ns: 'explaining' })}
              </h2>
              <FreezeFrame
                video={cameraActive ? videoRef.current : null}
                frozen={frozen}
                onFreeze={setFrozen}
                testPhotos={testPhotos}
                onTestPrediction={recordTestPrediction}
                testResults={testSummary}
              />
              <div hidden={!frozen}>
                <div className="flex flex-col gap-4">
                  <HeatmapView frozen={frozen} />
                  <hr className="border-border-subtle" />
                  <CompareView frozen={frozen} />
                </div>
              </div>
            </div>
          }
        />
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-6">
      <header className="flex items-center gap-3">
        <img
          src="/icons/lab-cv-search.png"
          alt=""
          aria-hidden="true"
          className="size-10 shrink-0 object-contain sm:size-16"
        />
        <div className="flex flex-col gap-1">
          <h1 className="font-display text-2xl sm:text-3xl">{t('common:labNames.images')}</h1>
          <p className="max-w-prose text-ink-muted">{t('cvlab:intro')}</p>
          <details className="max-w-prose rounded border border-border-subtle px-3 text-sm">
            <summary className="min-h-touch cursor-pointer py-2 font-medium">{t('cvlab:orientationTitle')}</summary>
            <p className="pb-3 text-ink-muted">{t('cvlab:orientation')}</p>
          </details>
        </div>
      </header>

      {/* Every panel stays mounted (hidden, not unmounted): the camera and the lab
          keep running while she reads a mission. */}
      <div role="tablist" aria-label={t('cvlab:tabs.label')} className="flex flex-wrap gap-2">
        {LAB_TABS.map((id) => (
          <Button
            key={id}
            role="tab"
            id={`cv-tab-${id}`}
            aria-selected={tab === id}
            aria-controls={`cv-panel-${id}`}
            variant={tab === id ? 'primary' : 'secondary'}
            className="max-sm:px-2 max-sm:text-sm"
            tabIndex={tab === id ? 0 : -1}
            onKeyDown={(event) => handleTabKey(event, id)}
            onClick={() => void navigate(labTabPath(CV_LAB_BASE, id))}
          >
            {t(`cvlab:tabs.${id}`)}
          </Button>
        ))}
      </div>

      <div
        role="tabpanel"
        id="cv-panel-tools"
        aria-labelledby="cv-tab-tools"
        hidden={tab !== 'tools'}
      >
        {inChallengeView ? null : tools}
      </div>
      <div
        role="tabpanel"
        id="cv-panel-challenges"
        aria-labelledby="cv-tab-challenges"
        hidden={tab !== 'challenges'}
      >
        {challenge ? (
          <div className="flex flex-col gap-6">
            <nav aria-label={t('common:nav.breadcrumbs', { ns: 'common' })}>
              <ol className="flex list-none flex-wrap items-center gap-2 p-0 text-sm">
                <li>
                  <TextLink to={labTabPath(CV_LAB_BASE, 'tools')}>{t('common:labNames.images')}</TextLink>
                </li>
                <li aria-hidden="true" className="text-ink-muted">
                  ›
                </li>
                <li>
                  <TextLink to={labTabPath(CV_LAB_BASE, 'challenges')}>{t('cvlab:tabs.challenges')}</TextLink>
                </li>
                <li aria-hidden="true" className="text-ink-muted">
                  ›
                </li>
                <li aria-current="page" className="font-medium">
                  {t(`cvlab:challenges.items.${challenge.id}.title`)}
                </li>
              </ol>
            </nav>
            {inChallengeView ? (
              <>
                <div className="flex flex-col gap-2 rounded-lg border border-border-subtle bg-surface p-4">
                  <h2 className="font-display text-xl">{t(`cvlab:challenges.items.${challenge.id}.title`)}</h2>
                  <p className="max-w-prose text-sm text-ink-muted">
                    {t('cvlab:challenges.instructions', { photosLabel: t('testing:freeze.testPhotos') })}
                  </p>
                  <CvChallengeGuide challengeId={challenge.id} />
                </div>
                {tools}
                <div>
                  <Button variant="secondary" onClick={() => void navigate(labTabPath(CV_LAB_BASE, 'challenges'))}>
                    {t('cvlab:challenges.back')}
                  </Button>
                </div>
              </>
            ) : challengeProjectId === undefined ? (
              <p aria-live="polite" className="text-sm text-ink-muted">
                {t('common:action.loading', { ns: 'common' })}
              </p>
            ) : (
              // Opened by link on a device where this challenge was never loaded.
              <CvChallenges only={challenge.id} onLoaded={(loaded) => void navigate(cvChallengePath(loaded.slug))} />
            )}
          </div>
        ) : (
          <CvChallenges onLoaded={(loaded) => void navigate(cvChallengePath(loaded.slug))} />
        )}
      </div>
      <div
        role="tabpanel"
        id="cv-panel-missions"
        aria-labelledby="cv-tab-missions"
        hidden={tab !== 'missions'}
      >
        <CvMissions onGoTo={(mission) => void navigate(missionPath(mission))} />
      </div>
      <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
        <Link to="/project-xai" className="inline-flex min-h-touch items-center font-medium text-blue-ink underline">
          {t('home:flow.project')}
        </Link>
        <Link to="/quiz?phase=post" className="inline-flex min-h-touch items-center font-medium text-blue-ink underline">
          {t('home:flow.after')}
        </Link>
      </div>
    </div>
  )
}
