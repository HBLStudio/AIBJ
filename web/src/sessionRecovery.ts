import { normalizePersonnelWorkspaceScopes, type PersonnelWorkspaceScopes } from '../../shared/workspace-scopes'

export type SessionIdentity = {
  unionId: string
  name: string
  roles: Array<{ code: string; name: string }>
  actingRoleCode?: string | null
  grayEnabled?: boolean
  workspaceScopes?: PersonnelWorkspaceScopes
  permissions?: Array<{ workspace: string; actionKey: string | null; fieldKey: string | null; effect: 'allow' | 'deny' }>
}

function permissionSignature(user: SessionIdentity) {
  return JSON.stringify([
    user.unionId, user.actingRoleCode ?? null, Boolean(user.grayEnabled),
    user.roles.map((role) => role.code).sort(),
    normalizePersonnelWorkspaceScopes(user.workspaceScopes),
    user.permissions?.map((permission) => JSON.stringify([
      permission.workspace, permission.actionKey, permission.fieldKey, permission.effect,
    ])).sort() ?? null,
  ])
}

export function sameSessionPermissions(original: SessionIdentity, current: SessionIdentity) {
  return permissionSignature(original) === permissionSignature(current)
}

export function createSessionRecovery() {
  let identity: SessionIdentity | null = null
  let generation = 0
  let expired: { user: SessionIdentity; requestId: string | null } | null = null
  const listeners = new Set<() => void>()
  return {
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    getSnapshot: () => expired,
    generation: () => generation,
    identify: (user: SessionIdentity) => { identity = user; generation++ },
    expire: (requestGeneration: number, requestId: string | null, preferRequestId = false) => {
      if (!identity || requestGeneration !== generation) return
      if (expired) {
        if (requestId && (preferRequestId || !expired.requestId)) {
          expired = { ...expired, requestId }
          listeners.forEach((listener) => listener())
        }
        return
      }
      expired = { user: identity, requestId }
      listeners.forEach((listener) => listener())
    },
    resume: (user: SessionIdentity) => {
      if (!expired || !sameSessionPermissions(expired.user, user)) return false
      identity = user
      generation++
      expired = null
      listeners.forEach((listener) => listener())
      return true
    },
  }
}

export const sessionRecovery = createSessionRecovery()

export function isProtectedBusinessRequest(input: RequestInfo | URL) {
  const origin = typeof location === 'undefined' ? 'http://localhost' : location.origin
  const url = new URL(input instanceof Request ? input.url : String(input), origin)
  return url.origin === origin && url.pathname.startsWith('/api/') && !url.pathname.startsWith('/api/auth/')
}
