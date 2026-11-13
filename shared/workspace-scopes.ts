export const BUSINESS_WORKSPACES = [
  { id: 'quotation', name: '珠宝报价' },
  { id: 'production', name: '生产数据' },
  { id: 'labor', name: '工费审核' },
  { id: 'contract', name: '合同下单' },
] as const

export type BusinessWorkspaceId = (typeof BUSINESS_WORKSPACES)[number]['id']
export type PersonnelWorkspaceScopes = { read: BusinessWorkspaceId[]; edit: BusinessWorkspaceId[] }
export type ScopedWorkspaceRole = 'workspace_reader' | 'workspace_editor'

export function isBusinessWorkspaceId(value: unknown): value is BusinessWorkspaceId {
  return BUSINESS_WORKSPACES.some((workspace) => workspace.id === value)
}

export function isScopedWorkspaceRole(value: unknown): value is ScopedWorkspaceRole {
  return value === 'workspace_reader' || value === 'workspace_editor'
}

export function normalizePersonnelWorkspaceScopes(input: unknown): PersonnelWorkspaceScopes {
  const value = input && typeof input === 'object' && !Array.isArray(input)
    ? input as Record<string, unknown> : {}
  const normalize = (items: unknown) => BUSINESS_WORKSPACES
    .filter((workspace) => Array.isArray(items) && items.includes(workspace.id))
    .map((workspace) => workspace.id)
  return { read: normalize(value.read), edit: normalize(value.edit) }
}

export function parsePersonnelWorkspaceScopes(input: unknown): PersonnelWorkspaceScopes | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null
  const value = input as Record<string, unknown>
  if (Object.keys(value).some((key) => key !== 'read' && key !== 'edit')) return null
  if (![value.read, value.edit].every((items) => Array.isArray(items) && items.length <= 8 && items.every(isBusinessWorkspaceId))) return null
  return normalizePersonnelWorkspaceScopes(input)
}

export function workspaceScopeAllowsRole(input: unknown, roleCode: string | null | undefined, workspace: string | null | undefined) {
  if (!isScopedWorkspaceRole(roleCode) || !isBusinessWorkspaceId(workspace)) return false
  const scopes = normalizePersonnelWorkspaceScopes(input)
  return (roleCode === 'workspace_editor' ? scopes.edit : scopes.read).includes(workspace)
}

export function workspaceScopesForRoles(input: unknown, roleCodes: readonly string[]): PersonnelWorkspaceScopes {
  const scopes = normalizePersonnelWorkspaceScopes(input)
  return {
    read: roleCodes.includes('workspace_reader') ? scopes.read : [],
    edit: roleCodes.includes('workspace_editor') ? scopes.edit : [],
  }
}
