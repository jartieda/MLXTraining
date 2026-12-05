import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/Button'
import { clearAnalyticsCookies, loadTagManager, readConsent, saveConsent, type AnalyticsConsent } from './analytics'

/**
 * The consent notice, and the control to change the answer later. It sits in the page
 * flow rather than over it, so it never hides a part of the lab.
 */
export function AnalyticsConsentNotice() {
  const { t } = useTranslation('common')
  const [consent, setConsent] = useState(readConsent)
  const [open, setOpen] = useState(() => readConsent() === null)

  useEffect(() => {
    if (consent === 'granted') loadTagManager()
  }, [consent])

  function answer(next: AnalyticsConsent) {
    saveConsent(next)
    setOpen(false)
    if (consent === 'granted' && next === 'denied') {
      // A script that is already running cannot be unloaded: start the page afresh.
      clearAnalyticsCookies()
      window.location.reload()
      return
    }
    setConsent(next)
  }

  return (
    <section aria-label={t('analytics.title')} className="border-t border-border-subtle px-4 py-3">
      <div className="mx-auto flex max-w-6xl flex-col items-start gap-2">
        {open ? (
          <>
            <p className="max-w-prose text-sm text-ink">{t('analytics.notice')}</p>
            <div className="flex flex-wrap gap-2">
              {/* Same weight on purpose: refusing must be as easy as accepting. */}
              <Button variant="secondary" onClick={() => answer('granted')}>{t('analytics.accept')}</Button>
              <Button variant="secondary" onClick={() => answer('denied')}>{t('analytics.reject')}</Button>
            </div>
          </>
        ) : (
          <Button variant="ghost" className="text-sm" onClick={() => setOpen(true)}>
            {t('analytics.settings')}
          </Button>
        )}
      </div>
    </section>
  )
}
