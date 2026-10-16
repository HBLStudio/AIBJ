export type WorkspaceId = 'quotation' | 'production' | 'labor' | 'contract' | 'data' | 'operations' | 'overview'

export type WorkspaceGroup = 'business' | 'admin'

export type WorkspaceItem = {
  id: WorkspaceId
  name: string
  group: WorkspaceGroup
}

export const workspaceCatalog: WorkspaceItem[] = [
  { id: 'quotation', name: '珠宝报价', group: 'business' },
  { id: 'production', name: '生产数据', group: 'business' },
  { id: 'labor', name: '工费确认', group: 'business' },
  { id: 'contract', name: '合同下单', group: 'business' },
  { id: 'data', name: '数据管理', group: 'admin' },
  { id: 'operations', name: '运维管理', group: 'admin' },
  { id: 'overview', name: '仪表盘', group: 'admin' },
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
}

export function getWorkspace(id: WorkspaceId) {
  return workspaceCatalog.find((item) => item.id === id)!
}

export function getWorkspaceFromPath(pathname: string): WorkspaceId {
  if (pathname === workspacePaths.quotation || pathname.startsWith('/quotes/')) return 'quotation'
  if (pathname === workspacePaths.labor || pathname.startsWith(`${workspacePaths.labor}/`)) return 'labor'
  if (pathname === workspacePaths.contract || pathname.startsWith(`${workspacePaths.contract}/`)) return 'contract'
  if (pathname === workspacePaths.production || pathname.startsWith(`${workspacePaths.production}/`)) return 'production'
  if (pathname === workspacePaths.data || pathname.startsWith(`${workspacePaths.data}/`)) return 'data'
  if (pathname === workspacePaths.operations) return 'operations'
  if (pathname === workspacePaths.overview) return 'overview'
  return 'quotation'
}

export function splitWorkspaceNav(items: WorkspaceItem[]) {
  return {
    business: items.filter((item) => item.group === 'business'),
    admin: items.filter((item) => item.group === 'admin'),
  }
}
