/**
 * Visit tracking with Google Tag Manager. Nothing is requested from Google, and no
 * cookie is written, until the visitor accepts.
 */

export const GTM_ID = 'GTM-TQXQMPBB'
const STORAGE_KEY = 'ml4g.analytics-consent'

export type AnalyticsConsent = 'granted' | 'denied'

export function readConsent(): AnalyticsConsent | null {
  try {
    const value = window.localStorage.getItem(STORAGE_KEY)
    return value === 'granted' || value === 'denied' ? value : null
  } catch {
    return null
  }
}

export function saveConsent(consent: AnalyticsConsent): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, consent)
  } catch {
    // Without storage the answer lasts for this page only, and is asked again.
  }
}

/** The standard container bootstrap, from bundled code so the CSP needs no inline script. */
export function loadTagManager(): void {
  if (document.getElementById('gtm-script')) return
  const target = window as unknown as { dataLayer?: unknown[] }
  target.dataLayer ??= []
  target.dataLayer.push({ 'gtm.start': Date.now(), event: 'gtm.js' })
  const script = document.createElement('script')
  script.id = 'gtm-script'
  script.async = true
  script.src = `https://www.googletagmanager.com/gtm.js?id=${GTM_ID}`
  document.head.append(script)
}

/** Remove the Google Analytics cookies, whichever parent domain they were set on. */
export function clearAnalyticsCookies(): void {
  const labels = window.location.hostname.split('.')
  const domains = ['', ...labels.map((_, index) => `; domain=.${labels.slice(index).join('.')}`)]
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0]?.trim()
    if (!name || !/^_g(a|id|at)/.test(name)) continue
    for (const domain of domains) document.cookie = `${name}=; max-age=0; path=/${domain}`
  }
}
