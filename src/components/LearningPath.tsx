import { useId } from 'react'
import { Link } from 'react-router'
import { useTranslation } from 'react-i18next'

const STEPS = [
  { id: 'before', to: '/quiz?phase=pre' },
  { id: 'labs', to: '/#xai-tracks' },
  { id: 'project', to: '/project-xai' },
  { id: 'after', to: '/quiz?phase=post' },
] as const

const STEP_LINK =
  'flex h-full min-h-touch flex-col items-start gap-2 rounded-lg border border-border-subtle bg-surface px-3 py-2 font-medium text-ink no-underline hover:border-blue hover:bg-sky-100 min-[30rem]:flex-row min-[30rem]:items-center'

export function LearningPath({ current, className, onCurrentStep }: {
  readonly current?: (typeof STEPS)[number]['id']
  readonly className?: string
  readonly onCurrentStep?: () => void
}) {
  const { t } = useTranslation('home')
  const headingId = useId()

  return (
    <section aria-labelledby={headingId} className={['rounded-xl bg-surface-sunken p-4 sm:p-5', className].filter(Boolean).join(' ')}>
      <h2 id={headingId} className="mb-3 font-display text-xl">{t('how.title')}</h2>
      <ol role="list" className="grid list-none grid-cols-2 gap-2 p-0 text-sm lg:grid-cols-4">
          {STEPS.map(({ id, to }, index) => {
            const content = (
              <>
                <span aria-hidden="true" className="flex size-7 shrink-0 items-center justify-center rounded-full bg-sky-100 text-xs font-semibold text-blue-ink">
                  {index + 1}
                </span>
                <span className="min-w-0 leading-tight wrap-anywhere">
                  {t(`flow.${id}`)}
                  {current === id ? <span className="sr-only"> · actual</span> : null}
                </span>
              </>
            )
            return (
              <li key={id}>
                {id === 'labs' ? (
                  <a href={to} aria-current={current === id ? 'step' : undefined} className={[STEP_LINK, current === id ? 'border-blue bg-sky-100 ring-1 ring-blue/30' : ''].join(' ')}>{content}</a>
                ) : (
                  <Link to={to} aria-current={current === id ? 'step' : undefined} className={[STEP_LINK, current === id ? 'border-blue bg-sky-100 ring-1 ring-blue/30' : ''].join(' ')}
                    onClick={(event) => {
                      if (current === id && onCurrentStep && !event.defaultPrevented && event.button === 0
                        && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
                        event.preventDefault()
                        onCurrentStep()
                      }
                    }}
                  >{content}</Link>
                )}
              </li>
            )
          })}
      </ol>
    </section>
  )
}
