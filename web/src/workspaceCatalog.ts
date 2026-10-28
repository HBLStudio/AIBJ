export type WorkspaceId = 'quotation' | 'production' | 'labor' | 'contract' | 'data' | 'operations' | 'overview' | 'workflow' | 'settings'

export type WorkspaceGroup = 'business' | 'admin'

export type WorkspaceItem = {
  id: WorkspaceId
  name: string
  group: WorkspaceGroup
}

export const workspaceCatalog: WorkspaceItem[] = [
  { id: 'quotation', name: '珠宝报价', group: 'business' },
  { id: 'production', name: '生产数据', group: 'business' },
  { id: 'labor', name: '工费审核', group: 'business' },
  { id: 'contract', name: '合同下单', group: 'business' },
  { id: 'data', name: '数据管理', group: 'admin' },
  { id: 'operations', name: '运维管理', group: 'admin' },
  { id: 'overview', name: '仪表盘', group: 'admin' },
  { id: 'settings', name: '操作设置', group: 'admin' },
  { id: 'workflow', name: '流程', group: 'admin' },
]

export const workspaceNames: Record<string, string> = Object.fromEntries(workspaceCatalog.map((item) => [item.id, item.name]))

export const workspacePaths: Record<WorkspaceId, string> = {
  quotation: '/quotes',
  production: '/production-orders',
  labor: '/labor-fee',
  contract: '/supplier-contracts',
  data: '/data',
  operations: '/operations',
  overview: '/overview',
  workflow: '/workflow',
  settings: '/settings',
}

export function getWorkspace(id: WorkspaceId) {
  return workspaceCatalog.find((item) => item.id === id)!
}

/** Personal pages accompany an authorized workspace; they cannot grant Web access. */
export function getVisibleWorkspaces(workspaceIds: ReadonlySet<string>): WorkspaceItem[] {
  const hasWorkspace = workspaceCatalog.some((item) => item.id !== 'settings' && item.id !== 'workflow' && workspaceIds.has(item.id))
  if (!hasWorkspace) return []
  return workspaceCatalog.filter((item) => item.id === 'settings' || item.id === 'workflow' || workspaceIds.has(item.id))
}

const ROLE_HOME_ORDER: Array<[string, WorkspaceId]> = [
  ['super_admin', 'overview'],
  ['boss', 'overview'],
  ['sales', 'quotation'],
  ['quoter', 'quotation'],
  ['design_dev', 'production'],
  ['order_follower', 'production'],
  ['purchaser', 'contract'],
  ['labor_fee_reader', 'labor'],
  ['production_reader', 'production'],
]

export function roleHomeWorkspace(roleCodes: string[], available: WorkspaceItem[] = workspaceCatalog): WorkspaceId | undefined {
  const availableIds = new Set(available.map((item) => item.id))
  return ROLE_HOME_ORDER.find(([role, workspace]) => roleCodes.includes(role) && availableIds.has(workspace))?.[1]
    ?? available[0]?.id
}

function matchesPath(pathname: string, base: string) {
  return pathname === base || pathname.startsWith(`${base}/`)
}

/** Returns the workspace owning the path, or null when no workspace matches. */
export function matchWorkspacePath(pathname: string): WorkspaceId | null {
  const normalized = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname
  const match = workspaceCatalog.find((item) => matchesPath(normalized, workspacePaths[item.id]))
  return match?.id ?? null
}

/** Workspace for the path; unknown paths fall back to the default quotation workspace. */
export function getWorkspaceFromPath(pathname: string): WorkspaceId {
  return matchWorkspacePath(pathname) ?? 'quotation'
}

export function splitWorkspaceNav(items: WorkspaceItem[]) {
  return {
    business: items.filter((item) => item.group === 'business'),
    admin: items.filter((item) => item.group === 'admin'),
  }
}

export type WorkspaceNavSection = {
  label: string
  items: WorkspaceItem[]
}

/** Settings is reached from the header gear; workflow stays route-compatible but is not a top-level nav item. */
export function managementWorkspaceSections(items: WorkspaceItem[]): WorkspaceNavSection[] {
  const admin = items.filter((item) => item.group === 'admin' && ['overview', 'data', 'operations'].includes(item.id))
  const order: WorkspaceId[] = ['overview', 'data', 'operations']
  const flat = order.map((id) => admin.find((item) => item.id === id)).filter((item): item is WorkspaceItem => Boolean(item))
  return flat.length > 0 ? [{ label: '管理', items: flat }] : []
}
