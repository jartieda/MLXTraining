import { Link, useSearchParams, useLocation, useNavigate, useParams } from 'react-router'
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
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
import { challengeOfProject, datasetUrl, fetchManifest } from '@/features/cvLab/challenges'

/** The same three tabs as the Lab LLM: tools, challenges and missions. */
const LAB_TABS = ['tools', 'challenges', 'missions'] as const
type LabTab = (typeof LAB_TABS)[number]

function tabFromSearch(params: URLSearchParams): LabTab {
  const tab = params.get('tab')
  return tab === 'challenges' || tab === 'missions' ? tab : 'tools'
}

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
  const { projectId } = useParams<{ projectId?: string }>()
  const navigate = useNavigate()
  const { t } = useTranslation(['capture', 'training', 'testing', 'explaining', 'cvlab', 'home'])
  const { key: locationKey } = useLocation()
  const [searchParams] = useSearchParams()
  const [tab, setTab] = useState(() => tabFromSearch(searchParams))
  const [testPhotos, setTestPhotos] = useState<readonly { url: string; label: string }[]>([])
  const ownerId = useOwnerId()

  const {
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
      void navigate(`/lab/${created.id}`)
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

  useEffect(() => {
    setTab(tabFromSearch(searchParams))
  }, [locationKey, searchParams])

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
    setTab(next)
    document.getElementById(`cv-tab-${next}`)?.focus()
  }

  // A project loaded from a challenge offers that challenge's test photos to explain.
  useEffect(() => {
    setTestPhotos([])
    const challengeId = projectId ? challengeOfProject(projectId) : null
    if (!challengeId) return
    let live = true
    void fetchManifest(challengeId).then((manifest) => {
      if (!live || !manifest?.test) return
      setTestPhotos(
        manifest.test.map((photo, index) => ({
          url: datasetUrl(challengeId, photo.file),
          label: photo.label ?? t('cvlab:challenges.testPhoto', { number: index + 1 }),
        })),
      )
    })
    return () => {
      live = false
    }
  }, [projectId, t])

  useEffect(() => {
    if (projectId || tab !== 'tools') {
      setResolvingDefaultProject(false)
      return
    }

    let live = true
    setResolvingDefaultProject(true)

    void (async () => {
      const projects = await db.listProjects(ownerId)
      if (!live) return
      const latest = projects[0]
      if (latest) {
        void navigate(`/lab/${latest.id}`, { replace: true })
        return
      }
      setResolvingDefaultProject(false)
    })()

    return () => {
      live = false
    }
  }, [projectId, ownerId, navigate, tab])

  useEffect(() => {
    if (!projectId) return
    let live = true

    void (async () => {
      // D9: a project id arriving from a URL or a stale bookmark must not open
      // another account's work on a shared device.
      const owned = await db.getProject(projectId, ownerId)
      if (!live) return
      if (!owned) {
        setDenied(true)
        return
      }
      setDenied(false)
      await openProject(projectId)
    })()

    return () => {
      live = false
    }
  }, [projectId, ownerId, openProject])

  // Disposes the backbone and the model on leaving the lab. The store owns both,
  // and this is the only place their lifetime ends (R8).
  useEffect(() => closeProject, [closeProject])

  // A challenge opens in the same layout as «Herramientas», with its classes already
  // loaded; the layout is rendered once, in whichever tab is showing it.
  const activeChallenge = projectId ? challengeOfProject(projectId) : null
  const inChallengeView = tab === 'challenges' && searchParams.get('tab') === 'challenges' && activeChallenge !== null

  let tools: ReactNode
  if (!projectId) {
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
          <nav aria-label={t('common:nav.breadcrumbs', { ns: 'common' })}>
            <ol className="flex list-none flex-wrap items-center gap-2 p-0">
              <li>
                <TextLink variant="button" to="/projects">
                  {t('common:nav.projects', { ns: 'common' })}
                </TextLink>
              </li>
              {project?.name ? (
                <>
                  <li aria-hidden="true" className="text-ink-muted">
                    /
                  </li>
                  <li aria-current="page" className="text-sm font-medium">
                    {project.name}
                  </li>
                </>
              ) : null}
            </ol>
          </nav>
          <h2 className="font-display text-2xl">{project?.name ?? ''}</h2>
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
          <h1 className="font-display text-2xl sm:text-3xl">{t('cvlab:title')}</h1>
          <p className="max-w-prose text-ink-muted">{t('cvlab:intro')}</p>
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
            onClick={() => setTab(id)}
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
        {inChallengeView && activeChallenge ? (
          <div className="flex flex-col gap-6">
            <div className="flex flex-col gap-2 rounded-lg border border-border-subtle bg-surface p-4">
              <Button
                variant="secondary"
                className="self-start"
                onClick={() => void navigate('/lab?tab=challenges')}
              >
                {t('cvlab:challenges.back')}
              </Button>
              <h3 className="font-display text-xl">
                {t(`cvlab:challenges.items.${activeChallenge}.title`)}
              </h3>
              <p className="max-w-prose text-sm text-ink-muted">
                {t('cvlab:challenges.instructions', { photosLabel: t('testing:freeze.testPhotos') })}
              </p>
              <CvChallengeGuide challengeId={activeChallenge} />
            </div>
            {tools}
          </div>
        ) : (
          <CvChallenges
            onLoaded={(id) => void navigate(`/lab/${id}?tab=challenges`)}
          />
        )}
      </div>
      <div
        role="tabpanel"
        id="cv-panel-missions"
        aria-labelledby="cv-tab-missions"
        hidden={tab !== 'missions'}
      >
        <CvMissions onGoTo={setTab} />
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
