import { normalizePersonnelRoleCodes, personnelRoleNames } from '../../shared/roles'
import { BUSINESS_WORKSPACES, normalizePersonnelWorkspaceScopes, workspaceScopesForRoles, type PersonnelWorkspaceScopes } from '../../shared/workspace-scopes'

export const PERSONNEL_BATCH_SAVE_KEY = '*'

export type PersonnelSaveUser = {
  unionId: string
  name: string
  defaultQuoter: { unionId: string; name: string } | null
  roles: Array<{ code: string; name: string }>
  workspaceScopes?: PersonnelWorkspaceScopes
}

export type PersonnelSaveChange = {
  user: PersonnelSaveUser
  roleCodes?: string[]
  defaultQuoterUnionId?: string | null
  workspaceScopes?: PersonnelWorkspaceScopes
}

export type DefaultQuoterOption = {
  unionId: string
  name: string
}

export function currentRoleCodes(user: PersonnelSaveUser) {
  return normalizePersonnelRoleCodes(user.roles.map((role) => role.code))
}

export function sameRoleCodes(left: string[], right: string[]) {
  if (left.length !== right.length) return false
  return left.every((code, index) => code === right[index])
}

export function currentDefaultQuoterId(user: PersonnelSaveUser) {
  return user.defaultQuoter?.unionId ?? ''
}

export function currentWorkspaceScopes(user: { workspaceScopes?: PersonnelWorkspaceScopes }) {
  return normalizePersonnelWorkspaceScopes(user.workspaceScopes)
}

export function sameWorkspaceScopes(left: PersonnelWorkspaceScopes, right: PersonnelWorkspaceScopes) {
  const a = normalizePersonnelWorkspaceScopes(left)
  const b = normalizePersonnelWorkspaceScopes(right)
  return sameRoleCodes(a.read, b.read) && sameRoleCodes(a.edit, b.edit)
}

export function workspaceScopeSummary(input: PersonnelWorkspaceScopes | undefined) {
  const scopes = normalizePersonnelWorkspaceScopes(input)
  const readers = new Set([...scopes.read, ...scopes.edit])
  if (!readers.size) return '未配置范围'
  return `阅读 ${readers.size} 项${scopes.edit.length ? ` · 编辑 ${scopes.edit.length} 项` : ''}`
}

function scopeLabels(scopes: PersonnelWorkspaceScopes) {
  const names = (ids: string[]) => BUSINESS_WORKSPACES.filter((item) => ids.includes(item.id)).map((item) => item.name).join('、') || '未配置'
  return `阅读「${names([...scopes.read, ...scopes.edit])}」；可编辑「${names(scopes.edit)}」`
}

function roleLabels(codes: string[]) {
  const names = personnelRoleNames(codes)
  return names.length ? names.join('、') : '未分配'
}

export function collectDirtyPersonnelSaves(
  users: PersonnelSaveUser[],
  roleDrafts: Record<string, string[]>,
  quoterDrafts: Record<string, string>,
  scopeDrafts: Record<string, PersonnelWorkspaceScopes> = {},
): PersonnelSaveChange[] {
  const result: PersonnelSaveChange[] = []
  for (const user of users) {
    const currentRoles = currentRoleCodes(user)
    const draftRoles = roleDrafts[user.unionId] ?? currentRoles
    const currentQuoter = currentDefaultQuoterId(user)
    const draftQuoter = quoterDrafts[user.unionId] ?? currentQuoter
    const roleDirty = !sameRoleCodes(draftRoles, currentRoles)
    const quoterDirty = draftQuoter !== currentQuoter
    const scopes = workspaceScopesForRoles(scopeDrafts[user.unionId] ?? user.workspaceScopes, draftRoles)
    const scopeDirty = !sameWorkspaceScopes(scopes, currentWorkspaceScopes(user))
    if (!roleDirty && !quoterDirty && !scopeDirty) continue
    const saveScopes = scopeDirty || (roleDirty && (user.workspaceScopes !== undefined || draftRoles.some((role) => role === 'workspace_reader' || role === 'workspace_editor')))
    result.push({
      user,
      roleCodes: roleDirty || scopeDirty ? draftRoles : undefined,
      defaultQuoterUnionId: quoterDirty ? (draftQuoter || null) : undefined,
      ...(saveScopes ? { workspaceScopes: scopes } : {}),
    })
  }
  return result
}

export function personSaveClearsRoles(changes: PersonnelSaveChange[]) {
  return changes.some((item) => item.roleCodes !== undefined && item.roleCodes.length === 0)
}

export function personSaveTitle(changes: PersonnelSaveChange[]) {
  if (changes.length !== 1) return '保存已修改人员'
  const pending = changes[0]
  const role = pending.roleCodes !== undefined
  const quoter = pending.defaultQuoterUnionId !== undefined
  if (pending.workspaceScopes !== undefined) return '保存人员配置'
  if (role && quoter) return '保存人员配置'
  if (quoter) return '保存默认报价员'
  return '保存角色'
}

export function personSaveMessage(changes: PersonnelSaveChange[], options: DefaultQuoterOption[]) {
  if (changes.length !== 1) {
    const names = changes.map((item) => item.user.name).join('、')
    const cleared = changes.filter((item) => item.roleCodes !== undefined && item.roleCodes.length === 0).length
    const clearNote = cleared ? `其中 ${cleared} 人将清除角色，无法进入工作台。` : ''
    const scopeNote = changes.some((item) => item.workspaceScopes !== undefined) ? '角色、工作台范围或默认报价员' : '角色或默认报价员'
    return `将保存 ${changes.length} 人的${scopeNote}配置：${names}。保存后立即生效。${clearNote}`
  }
  const pending = changes[0]
  const parts: string[] = []
  if (pending.roleCodes !== undefined) {
    parts.push(pending.roleCodes.length
      ? `将把 ${pending.user.name} 的角色改为「${roleLabels(pending.roleCodes)}」`
      : `将清除 ${pending.user.name} 的角色，该账号将无法进入工作台`)
  }
  if (pending.defaultQuoterUnionId !== undefined) {
    const name = pending.defaultQuoterUnionId
      ? (options.find((item) => item.unionId === pending.defaultQuoterUnionId)?.name
        ?? pending.user.defaultQuoter?.name
        ?? '所选报价员')
      : null
    parts.push(name
      ? `将把 ${pending.user.name} 的默认报价员改为「${name}」`
      : `将清除 ${pending.user.name} 的默认报价员`)
  }
  if (pending.workspaceScopes !== undefined) {
    parts.push(`工作台范围：${scopeLabels(pending.workspaceScopes)}；可编辑包含阅读全部记录，仅开放资料修改与保存，流程办理仍按原岗位权限`)
  }
  return `${parts.join('；')}。保存后立即生效。`
}

export function personnelBatchErrorMessage(saved: number, failed: Array<{ name: string; reason: string }>) {
  if (!failed.length) return null
  const failText = failed.map((item) => `${item.name}（${item.reason}）`).join('；')
  if (saved === 0) return `保存失败：${failText}`
  return `已保存 ${saved} 人；未保存：${failText}`
}

export function orderedPersonnelSaveSteps(changes: PersonnelSaveChange[]) {
  const roles = changes
    .filter((item) => item.roleCodes !== undefined || item.workspaceScopes !== undefined)
    .map((item) => ({
      user: item.user,
      roleCodes: item.roleCodes ?? currentRoleCodes(item.user),
      ...(item.workspaceScopes !== undefined ? { workspaceScopes: item.workspaceScopes } : {}),
    }))
  const quoters = changes
    .filter((item) => item.defaultQuoterUnionId !== undefined)
    .map((item) => ({ user: item.user, defaultQuoterUnionId: item.defaultQuoterUnionId }))
  return { roles, quoters }
}
