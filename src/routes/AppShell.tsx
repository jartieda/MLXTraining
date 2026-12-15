import { Suspense, useEffect } from 'react'
import { NavigationType, NavLink, Outlet, useLocation, useNavigationType } from 'react-router'
import { useTranslation } from 'react-i18next'
import { LanguageSwitcher } from '@/components/LanguageSwitcher'
import { OfflineNotice } from '@/components/OfflineNotice'
import { LAB_CARD } from '@/features/lab/labStyles'

interface NavItem {
  readonly to: string
  readonly labelKey: string
}

const NAV: readonly NavItem[] = [
  { to: '/', labelKey: 'nav.home' },
  { to: '/lab', labelKey: 'labNames.images' },
  { to: '/lab-llm', labelKey: 'labNames.text' },
  { to: '/questionnaires', labelKey: 'nav.questionnaires' },
  { to: '/lessons', labelKey: 'nav.lessons' },
]

export function AppShell() {
  const { t } = useTranslation('common')
  const { pathname, search, hash } = useLocation()
  const navigationType = useNavigationType()

  useEffect(() => {
    if (navigationType !== NavigationType.Pop && !hash) window.scrollTo(0, 0)
  }, [pathname, search, hash, navigationType])
  const footerPrivacyKey = ['/quiz', '/questionnaires', '/project-xai'].includes(pathname)
    ? 'privacy.quizOnDevice'
    : pathname.startsWith('/lab-llm') ? 'privacy.llmOnDevice' : 'privacy.onDevice'

  return (
    <div className="flex min-h-dvh flex-col bg-surface text-ink">
      {/* SC-009: the first focusable element, so a keyboard-only learner can pass
          the navigation instead of tabbing through it on every page. */}
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded focus:bg-blue focus:px-4 focus:py-2 focus:text-ink-inverse"
      >
        {t('app.skipToContent')}
      </a>

      {/* Above the header, so it is the first thing after the skip link rather than
          something she scrolls past (T122). */}
      <OfflineNotice />

      <header className="border-b border-border-subtle bg-surface">
        <div className="mx-auto grid w-full max-w-6xl grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 px-4 py-3 lg:flex lg:justify-between">
          <NavLink to="/" className="flex min-w-0 items-center gap-2 font-display text-lg font-bold text-ink no-underline">
            <img src="/favicon.png" alt="" aria-hidden="true" className="size-8 shrink-0" />
            <span>{t('app.name')}</span>
          </NavLink>
          <LanguageSwitcher className="lg:order-last" />

          <div className="col-span-2 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
            <nav aria-label={t('nav.label')}>
              <ul className="flex list-none flex-wrap items-center gap-1 p-0">
                {NAV.map((item) => (
                  <li key={item.to}>
                    <NavLink
                      to={item.to}
                      end={item.to === '/'}
                      className={({ isActive }) =>
                        [
                          'flex min-h-touch items-center rounded px-2 text-sm md:px-3 font-medium whitespace-nowrap no-underline',
                          isActive ? 'bg-sky-100 text-navy' : 'text-ink-muted hover:bg-surface-sunken',
                        ].join(' ')
                      }
                    >
                      {t(item.labelKey)}
                    </NavLink>
                  </li>
                ))}
              </ul>
            </nav>

          </div>
        </div>
      </header>

      <main id="main" className="mx-auto w-full max-w-6xl flex-1 px-4 py-6">
        {/* Lazy-loaded routes keep TensorFlow.js and the lesson content out of the
            initial bundle (SC-008's 3 s budget on a mid-range phone). */}
        <Suspense fallback={<p className="text-ink-muted">{t('action.loading')}</p>}>
          <Outlet />
        </Suspense>
      </main>

      {pathname !== '/' ? (
        <footer className="border-t border-border-subtle px-4 py-4">
          <p className="mx-auto max-w-6xl text-sm text-ink-muted">{t(footerPrivacyKey)}</p>
        </footer>
      ) : null}
    </div>
  )
}

/**
 * The lab's five-step flow: capture, train, review, test, explain.
 *
 * Stacked in one column below `md` so that scrolling down a phone follows the
 * exact learning sequence rather than a desktop column order that happens to
 * read left to right.
 */
export function LabLayout({
  capture,
  training,
  results,
  testing,
}: {
  readonly capture: React.ReactNode
  readonly training: React.ReactNode
  readonly results: React.ReactNode
  readonly testing: React.ReactNode
}) {
  return (
    <div className="flex flex-col gap-6">
      <section aria-labelledby="panel-capture" className={LAB_CARD}>
        {capture}
      </section>
      <section aria-labelledby="panel-training" className={LAB_CARD}>
        {training}
      </section>
      <section aria-labelledby="panel-results" className={LAB_CARD}>
        {results}
      </section>
      <section aria-labelledby="panel-testing" className={LAB_CARD}>
        {testing}
      </section>
    </div>
  )
}
