import { useEffect } from 'react'
import { useLocation, useNavigate } from 'react-router'

export type WorkspaceRecordScope = 'regular' | 'test'

export function withWorkspaceRecordScope(path: string, scope?: string) {
  const [pathname, search = ''] = path.split('?')
  const params = new URLSearchParams(search)
  if (scope === 'test') params.set('scope', 'test')
  else params.delete('scope')
  return pathname + (params.size ? '?' + params : '')
}

/** Only the authorized detail response determines operation scope. URLs preserve navigation. */
export function useAuthorizedRecordScope(record: { recordScope?: WorkspaceRecordScope } | null, listPath: string, syncUrl = true) {
  const scope: WorkspaceRecordScope = record?.recordScope === 'test' ? 'test' : 'regular'
  const loaded = record !== null
  const location = useLocation()
  const navigate = useNavigate()
  useEffect(() => {
    if (!loaded || !syncUrl) return
    const state = location.state as { returnTo?: unknown } | null
    const previous = typeof state?.returnTo === 'string' && state.returnTo.startsWith(listPath + '?')
      ? state.returnTo : listPath
    const returnTo = withWorkspaceRecordScope(previous, scope)
    const path = withWorkspaceRecordScope(location.pathname + location.search, scope)
    const updateReturn = scope === 'test' || (previous !== listPath && previous !== returnTo)
    if (path !== location.pathname + location.search || (updateReturn && state?.returnTo !== returnTo)) {
      navigate(path, { replace: true, state: updateReturn ? { ...state, returnTo } : state })
    }
  }, [loaded, syncUrl, scope, listPath, location.pathname, location.search, location.state, navigate])
  return scope
}
