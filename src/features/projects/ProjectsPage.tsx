import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/Button'
import { Dialog } from '@/components/Dialog'
import * as db from '@/lib/db'

/**
 * T040 / FR-023, FR-049, D1, D9 — the project list.
 *
 * Two properties are doing real work here.
 *
 * **The storage budget is visible before it bites** (FR-049). A learner losing
 * forty captured photos to a silent quota error mid-lesson is the worst failure
 * this product can have, because the loss is unrecoverable: nothing was backed up,
 * by design. The device-wide indicator lives on Inicio; this page keeps the
 * estimate only to prevent starting a project when storage is critically low.
 */

export function ProjectsPage() {
  const { t, i18n } = useTranslation(['projects', 'common'])
  const navigate = useNavigate()

  const [projects, setProjects] = useState<readonly db.Project[]>([])
  const [counts, setCounts] = useState<Readonly<Record<string, ProjectSummary>>>({})
  const [estimate, setEstimate] = useState<db.StorageEstimate | null>(null)
  const [creating, setCreating] = useState(false)
  const [draft, setDraft] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const [pendingDelete, setPendingDelete] = useState<db.Project | null>(null)
  const [deleted, setDeleted] = useState<string | null>(null)

  const reload = useCallback(async () => {
    const loaded = await db.listProjects()
    setProjects(loaded)

    const summary: Record<string, ProjectSummary> = {}
    for (const project of loaded) {
      const classes = await db.listClasses(project.id)
      const sampleCounts = await db.countSamplesByClass(project.id)
      // FR-031 names four things to restore, and the model status is the one that
      // is not derivable from a count. `activeRunId` alone is not enough: a run
      // interrupted mid-training leaves a record that must never read as ready
      // (FR-050).
      const model = project.activeRunId ? await db.loadModelRecord(project.activeRunId) : undefined
      summary[project.id] = {
        classes: classes.length,
        samples: Object.values(sampleCounts).reduce((a, b) => a + b, 0),
        model: model?.status ?? 'none',
      }
    }
    setCounts(summary)
    setEstimate(await db.estimateStorage())

  }, [])

  useEffect(() => {
    void reload()
    // Asked once, on first sight of the list: it makes the browser less likely to
    // clear a learner's work without warning (R10).
    void db.requestPersistence()
  }, [reload])

  async function create() {
    const name = draft.trim()
    try {
      const project = await db.createProject(name)
      setCreating(false)
      setDraft('')
      setProblem(null)
      await reload()
      setDeleted(null)
      // Straight into the lab: naming a project is not the goal, and a learner who
      // has just named one is about to make a class. Routed rather than assigned to
      // `location`, which would reload the whole application and re-download the
      // backbone she is about to need.
      void navigate(`/lab/${project.id}`)
    } catch (error) {
      if (error instanceof db.StorageError && error.code === 'INVALID_NAME') {
        setProblem(name.length === 0 ? t('nameTooShort') : t('nameTooLong'))
      } else {
        setProblem(t('common:error.generic'))
      }
    }
  }

  async function confirmDelete() {
    if (!pendingDelete) return
    const name = pendingDelete.name
    await db.deleteProject(pendingDelete.id, {
      // D1: the saved TensorFlow.js artifact goes with the metadata. Injected
      // rather than imported so `db.ts` keeps no dependency on the ML layer.
      removeArtifact: async (key) => {
        const { removeSavedModel } = await import('@/features/training/artifacts')
        await removeSavedModel(key)
      },
    })
    setPendingDelete(null)
    setDeleted(name)
    await reload()
  }

  const formatter = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium' })

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-2">
        <h1 className="font-display text-2xl">{t('title')}</h1>
        <p className="max-w-prose text-ink-muted">{t('intro')}</p>
      </header>

      <section
        aria-labelledby="on-device-projects"
        className="flex flex-col gap-3 rounded-lg bg-surface-sunken p-4"
      >
        <h2 id="on-device-projects" className="font-display text-xl">
          {t('onDeviceTitle')}
        </h2>
        {projects.length === 0 ? <p className="text-ink-muted">{t('empty')}</p> : null}

        <ul role="list" className="grid list-none grid-cols-1 gap-3 p-0 md:grid-cols-2">
          {projects.map((project) => {
            const summary = counts[project.id]
            return (
              <li
                key={project.id}
                className="flex flex-col gap-2 rounded-lg border border-blue/30 bg-surface p-4 shadow-sm"
              >
                <h3 className="truncate font-display text-lg">{project.name}</h3>
                <p className="text-sm text-ink">
                  {summary && summary.classes > 0
                    ? t('summary', { classes: summary.classes, samples: summary.samples })
                    : t('noClasses')}
                </p>
                <p className="text-sm font-medium text-blue-ink">
                  {t(`model.${summary?.model ?? 'none'}`)}
                </p>
                <p className="text-sm text-ink-muted">
                  {t('createdOn', { date: formatter.format(new Date(project.createdAt)) })}
                </p>
                <div className="mt-auto flex flex-wrap gap-2">
                  <Link
                    to={`/lab/${project.id}`}
                    className="flex min-h-touch items-center rounded bg-blue px-4 text-sm font-medium text-ink-inverse no-underline"
                  >
                    {t('openLab')}
                  </Link>
                  <Button
                    variant="ghost"
                    onClick={() => {
                      setPendingDelete(project)
                    }}
                  >
                    {t('common:action.delete')}
                  </Button>
                </div>
              </li>
            )
          })}
        </ul>

        {creating ? (
          <div className="flex flex-col gap-2 rounded-lg border border-border-subtle p-4">
            <label className="flex flex-col gap-1">
              <span className="font-medium">{t('nameLabel')}</span>
              <input
                autoFocus
                value={draft}
                placeholder={t('namePlaceholder')}
                maxLength={60}
                onChange={(event) => {
                  setDraft(event.target.value)
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') void create()
                  if (event.key === 'Escape') setCreating(false)
                }}
                className="min-h-touch rounded border border-border-subtle bg-surface px-2"
              />
            </label>
            {problem ? (
              <p role="alert" className="text-sm text-magenta">
                {problem}
              </p>
            ) : null}
            <div className="flex gap-2">
              <Button onClick={() => void create()}>{t('common:action.save')}</Button>
              <Button
                variant="secondary"
                onClick={() => {
                  setCreating(false)
                }}
              >
                {t('common:action.cancel')}
              </Button>
            </div>
          </div>
        ) : (
          <Button
            onClick={() => {
              setCreating(true)
            }}
            disabled={estimate?.shouldRefuse === true}
          >
            {t('create')}
          </Button>
        )}

        <p aria-live="polite" className="text-sm text-ink-muted">
          {deleted ? t('deleted', { name: deleted }) : null}
        </p>
      </section>

      <Dialog
        open={pendingDelete !== null}
        title={t('deleteTitle', { name: pendingDelete?.name ?? '' })}
        closeLabel={t('common:action.close')}
        dismissOnBackdrop={false}
        onClose={() => {
          setPendingDelete(null)
        }}
        actions={
          <>
            <Button
              variant="secondary"
              onClick={() => {
                setPendingDelete(null)
              }}
            >
              {t('common:action.cancel')}
            </Button>
            <Button variant="danger" onClick={() => void confirmDelete()}>
              {t('deleteConfirm')}
            </Button>
          </>
        }
      >
        {/* The photo count and the "nothing was uploaded" fact together: the second
            is what makes the first irreversible, and a learner deserves both
            before she confirms. */}
        <p>
          {t('deleteBody', {
            count: pendingDelete ? (counts[pendingDelete.id]?.samples ?? 0) : 0,
          })}
        </p>
      </Dialog>
    </div>
  )
}

/** What one project card shows, all of it derived from the local store. */
interface ProjectSummary {
  readonly classes: number
  readonly samples: number
  /** `'none'` rather than `null`, so it maps straight onto a locale key. */
  readonly model: db.ModelStatus | 'none'
}
