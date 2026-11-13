import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'

export type WorkspaceTestScope = {
  active: boolean
  count?: number
  onChange: (active: boolean, after?: () => void) => void
}

/** Scope is separate from the existing workflow/category filters. */
export function useWorkspaceTestScope(allowed: boolean, initial: string | undefined, onChange: (active: boolean) => void) {
  const [storedScope, setScope] = useState(initial === 'test' && allowed ? 'test' : '')
  const scope = allowed ? storedScope : ''
  const location = useLocation()
  const navigate = useNavigate()
  useEffect(() => {
    const params = new URLSearchParams(location.search)
    if (scope) params.set('scope', scope)
    else params.delete('scope')
    const search = params.size ? '?' + params.toString() : ''
    // Let the draft blocker observe a confirmed save/discard before replacing the URL.
    let current = true
    if (search !== location.search) queueMicrotask(() => {
      if (current) navigate({ pathname: location.pathname, search }, { replace: true, state: location.state })
    })
    return () => { current = false }
  }, [scope, location.pathname, location.search, location.state, navigate])
  const change = (active: boolean) => {
    const next = active && allowed ? 'test' : ''
    if (next === scope) return
    onChange(next === 'test')
    setScope(next)
  }
  const tab = (count?: number, request?: (run: () => void) => void): WorkspaceTestScope | undefined => allowed ? {
    active: scope === 'test', count,
    onChange: (active, after) => {
      const run = () => { change(active); after?.() }
      if (request) request(run); else run()
    },
  } : undefined
  return { scope, change, tab }
}
