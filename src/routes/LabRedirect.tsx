import { Navigate, useLocation } from 'react-router'
import { legacyLabRedirect } from '@/features/lab/labRoutes'

/** `/lab` and `/lab-llm` on their own: replaced (not pushed) so «atrás» skips them. */
export function LabRedirect({ base }: { readonly base: string }) {
  const { search, hash } = useLocation()
  return <Navigate to={legacyLabRedirect(base, search, hash)} replace />
}
