import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { RouterProvider } from 'react-router'
import { router } from './routes/router'
import { initI18n } from './lib/i18n'
import './styles/index.css'

/**
 * T034 — application entry.
 *
 * i18n is awaited before the first render, deliberately. Rendering first and
 * letting translations arrive shows a flash of raw key paths — `nav.projects`
 * rather than "My projects" — which is both ugly and, for a Spanish-speaking
 * learner, a flash of a language she may not read.
 *
 */

async function start(): Promise<void> {
  await initI18n()

  const root = document.getElementById('root')
  if (!root) throw new Error('Root element #root is missing from index.html')

  createRoot(root).render(
    <StrictMode>
      <RouterProvider router={router} />
    </StrictMode>,
  )
}

void start()
