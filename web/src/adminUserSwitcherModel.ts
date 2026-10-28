import { workspaceNames } from './workspaceCatalog'

export { workspaceNames }

export type AdminPreviewPermission = {
  workspace: string
  actionKey: string | null
  fieldKey: string | null
  effect: 'allow' | 'deny'
}

export type AdminPreviewUser = {
  unionId: string
  name: string
  avatarUrl: string | null
  isActive: boolean
  previewRoleCode?: string
  roles: Array<{ code: string; name: string }>
  permissions: AdminPreviewPermission[]
}

export const roleWorkspaces: Record<string, string[]> = {
  super_admin: ['quotation', 'production', 'labor', 'contract', 'data', 'operations', 'overview'],
  sales: ['quotation', 'production'],
  quoter: ['quotation', 'labor', 'data'],
  design_dev: ['labor'],
  boss: ['labor', 'overview'],
  purchaser: ['contract'],
  order_follower: ['production'],
  labor_fee_reader: ['labor'],
  production_reader: ['production'],
}

export const previewRoleCatalog = [
  { code: 'sales', name: '业务员' },
  { code: 'quoter', name: '报价员' },
  { code: 'design_dev', name: '设计开发' },
  { code: 'boss', name: '老板' },
  { code: 'purchaser', name: '采购员' },
  { code: 'order_follower', name: '跟单员' },
  { code: 'labor_fee_reader', name: '工费审核只读' },
  { code: 'production_reader', name: '生产数据只读' },
] as const

const actionLabels: Record<string, string> = {
  'quote.submit_review': '提交审核',
  'quote.reidentify': '重新识别',
  'quote.approve': '审核通过',
  'quote.return': '退回业务',
  'quote.transfer': '转交报价员',
  'quote.edit': '编辑报价',
  'quote.create': '新建报价',
}

function normalizeQuery(query: string) {
  return query.trim().toLowerCase()
}

export function matchesPreviewQuery(query: string, parts: Array<string | null | undefined>) {
  const normalized = normalizeQuery(query)
  if (!normalized) return true
  return parts.some((part) => (part ?? '').toLowerCase().includes(normalized))
}

export function ownRolePreviewsFor(currentUser: { unionId: string; name: string; avatarUrl?: string | null }): AdminPreviewUser[] {
  return previewRoleCatalog.map((role) => ({
    unionId: currentUser.unionId,
    name: currentUser.name,
    avatarUrl: currentUser.avatarUrl ?? null,
    isActive: true,
    previewRoleCode: role.code,
    roles: [{ code: role.code, name: role.name }],
    permissions: [],
  }))
}

export function filterOwnRolePreviews(users: AdminPreviewUser[], query: string, currentUserName: string) {
  return users.filter((user) => matchesPreviewQuery(query, [currentUserName, user.roles[0]?.name]))
}

export function filterOtherPreviewUsers(users: AdminPreviewUser[], query: string, currentUnionId: string) {
  return users.filter((user) => user.unionId !== currentUnionId && matchesPreviewQuery(query, [
    user.name,
    ...user.roles.map((role) => role.name),
  ]))
}

export function showActualIdentityRow(query: string, currentUserName: string) {
  return matchesPreviewQuery(query, [currentUserName, '超级管理员', '我的实际身份'])
}

export function selectedPermissionItems(previewUser: AdminPreviewUser | null): AdminPreviewPermission[] {
  if (!previewUser) return []
  if (previewUser.permissions.length) return previewUser.permissions
  return previewUser.roles.flatMap((role) => (roleWorkspaces[role.code] ?? []).map((workspace) => ({
    workspace,
    actionKey: 'workspace.access',
    fieldKey: null,
    effect: 'allow' as const,
  })))
}

export function permissionLabel(item: AdminPreviewPermission) {
  if (item.actionKey === 'workspace.access') return `${workspaceNames[item.workspace] ?? item.workspace}工作台`
  if (item.fieldKey) return `${item.fieldKey}${item.effect === 'allow' ? '可编辑' : '不可编辑'}`
  if (item.actionKey && actionLabels[item.actionKey]) return actionLabels[item.actionKey]
  return null
}

export function permissionSummaryLabels(items: AdminPreviewPermission[]) {
  const labels: string[] = []
  const seen = new Set<string>()
  const rank = (item: AdminPreviewPermission) => (item.actionKey === 'workspace.access' ? 0 : item.fieldKey ? 2 : 1)
  for (const item of [...items].sort((left, right) => rank(left) - rank(right))) {
    const label = permissionLabel(item)
    if (!label || seen.has(label)) continue
    seen.add(label)
    labels.push(label)
  }
  return labels
}
