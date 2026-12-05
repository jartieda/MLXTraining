// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AnalyticsConsentNotice } from '@/features/analytics/AnalyticsConsentNotice'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

const tag = () => document.getElementById('gtm-script') as HTMLScriptElement | null

afterEach(() => {
  cleanup()
  tag()?.remove()
  window.localStorage.clear()
})

describe('analytics consent', () => {
  it('requests nothing from Google before an answer', () => {
    render(<AnalyticsConsentNotice />)
    expect(screen.getByText('analytics.accept')).toBeTruthy()
    expect(tag()).toBeNull()
  })

  it('loads Tag Manager once accepted, and remembers it', () => {
    render(<AnalyticsConsentNotice />)
    fireEvent.click(screen.getByText('analytics.accept'))
    expect(tag()?.src).toBe('https://www.googletagmanager.com/gtm.js?id=GTM-TQXQMPBB')
    cleanup()
    render(<AnalyticsConsentNotice />)
    expect(screen.queryByText('analytics.accept')).toBeNull()
    expect(document.querySelectorAll('#gtm-script')).toHaveLength(1)
  })

  it('loads nothing after a refusal, and lets the answer be changed', () => {
    render(<AnalyticsConsentNotice />)
    fireEvent.click(screen.getByText('analytics.reject'))
    expect(tag()).toBeNull()
    fireEvent.click(screen.getByText('analytics.settings'))
    expect(screen.getByText('analytics.accept')).toBeTruthy()
  })
})
