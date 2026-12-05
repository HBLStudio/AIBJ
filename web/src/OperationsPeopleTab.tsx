import { LoadingStatus } from './LoadingStatus'
import { useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, RefreshCw, Search } from 'lucide-react'
import { handleSearchInputEscape, useFocusSearchOnFind } from './focusSearchShortcut'
import { PERSONNEL_ROLES, type PersonnelRoleCode } from '../../shared/roles'
import { workspaceScopesForRoles, type PersonnelWorkspaceScopes } from '../../shared/workspace-scopes'
import { ConfirmDialog } from './ConfirmDialog'
import { formatDateTime } from './OperationsFormat'
import {
  PERSONNEL_BATCH_SAVE_KEY,
  collectDirtyPersonnelSaves,
  currentDefaultQuoterId,
  currentRoleCodes,
  currentWorkspaceScopes,
  personSaveClearsRoles,
  personSaveMessage,
  personSaveTitle,
  sameRoleCodes,
  sameWorkspaceScopes,
  workspaceScopeSummary,
  type PersonnelSaveChange,
} from './operationsPeopleSave'
import { PersonBadge, PersonPicker } from './PersonBadge'
import { RolePicker } from './RolePicker'
import { UiButton } from './UiButton'
import { PersonnelWorkspaceScopeDialog } from './PersonnelWorkspaceScopeDialog'

export const PEOPLE_PAGE_SIZE = 20
export const PEOPLE_SEARCH_DEBOUNCE_MS = 280
export type PeopleEmploymentFilter = 'active' | 'inactive' | 'all'
export type PeopleRoleFilter = '' | PersonnelRoleCode

export type OperationsUser = {
  unionId: string
  name: string
  avatarUrl: string | null
  isActive: boolean
  defaultQuoter: { unionId: string; name: string; avatarUrl?: string | null } | null
  grayEnabled?: boolean
  roles: Array<{ code: string; name: string }>
  workspaceScopes?: PersonnelWorkspaceScopes
}

export type DefaultQuoterOption = {
  unionId: string
  name: string
  avatarUrl?: string | null
}

export type ContactSyncResult = {
  employed: number
  hired: number
  restored: number
  departed: number
  skipped: number
  updated: number
}

export type ContactSyncStatus = {
  status: string
  running: boolean
  nextRunAt: string | null
  lastRunAt: string | null
  lastError: string | null
  lastResult: ContactSyncResult | null
}

export type OperationsAccessRequest = {
  id: string
  applicantUnionId: string
  applicantName: string
  roleCode: string
  roleName: string
  status: 'pending' | 'approved' | 'rejected'
  grantStatus: 'pending' | 'succeeded' | 'failed' | null
  reviewerName: string | null
  createdAt: string
  reviewedAt: string | null
}

type PeopleSubTab = 'roster' | 'requests'

const statusLabels: Record<OperationsAccessRequest['status'], string> = {
  pending: '待处理',
  approved: '已同意',
  rejected: '已拒绝',
}

const grantLabels: Record<string, string> = {
  pending: '开通中',
  succeeded: '已开通',
  failed: '开通失败',
}

function quoterOptionsFor(user: OperationsUser, options: DefaultQuoterOption[]) {
  const current = user.defaultQuoter
  if (!current || options.some((item) => item.unionId === current.unionId)) return options
  return [current, ...options]
}

function contactSyncSummary(status: ContactSyncStatus | null) {
  if (!status) return '在职状态由飞书通讯录自动更新，每天一次；也可立即更新。'
  if (status.running) return '正在从飞书通讯录更新在职状态和新入职员工…'
  const parts: string[] = []
  if (status.lastResult && status.lastRunAt) {
    const result = status.lastResult
    const changes = [
      result.hired ? `新增 ${result.hired} 人` : null,
      result.restored ? `恢复 ${result.restored} 人` : null,
      result.departed ? `离职 ${result.departed} 人` : null,
      result.updated ? `更新资料 ${result.updated} 人` : null,
    ].filter(Boolean)
    parts.push(`上次更新 ${formatDateTime(status.lastRunAt)}${changes.length ? ` · ${changes.join(' · ')}` : ' · 无人员变动'}`)
  } else if (status.lastError) {
    parts.push(`上次更新失败：${status.lastError}`)
  } else {
    parts.push('尚未从通讯录更新过')
  }
  if (status.nextRunAt) parts.push(`下次自动更新 ${formatDateTime(status.nextRunAt)}`)
  return parts.join('。')
}

const employmentFilters: Array<{ id: PeopleEmploymentFilter; label: string }> = [
  { id: 'active', label: '在职' },
  { id: 'inactive', label: '已离职' },
  { id: 'all', label: '全部' },
]

export function OperationsPeopleTab({
  active = true,
  users,
  userTotal,
  userPage,
  userPageCount,
  userQuery,
  userStatus,
  userRole,
  defaultQuoterOptions,
  requests,
  loading,
  reviewingId,
  savingUnionId,
  contactSync,
  syncingContact,
  pendingDecision,
  onDecide,
  onCancelDecision,
  onConfirmDecision,
  onSavePeople,
  onSyncContact,
  onUserQueryChange,
  onUserStatusChange,
  onUserRoleChange,
  onUserPreviousPage,
  onUserNextPage,
}: {
  active?: boolean
  users: OperationsUser[]
  userTotal: number
  userPage: number
  userPageCount: number
  userQuery: string
  userStatus: PeopleEmploymentFilter
  userRole: PeopleRoleFilter
  defaultQuoterOptions: DefaultQuoterOption[]
  requests: OperationsAccessRequest[]
  loading: boolean
  reviewingId: string | null
  savingUnionId: string | null
  contactSync: ContactSyncStatus | null
  syncingContact: boolean
  pendingDecision: { request: OperationsAccessRequest; decision: 'approve' | 'reject' } | null
  onDecide: (request: OperationsAccessRequest, decision: 'approve' | 'reject') => void
  onCancelDecision: () => void
  onConfirmDecision: () => void
  onSavePeople: (changes: PersonnelSaveChange[]) => void
  onSyncContact: () => void
  onUserQueryChange: (query: string) => void
  onUserStatusChange: (status: PeopleEmploymentFilter) => void
  onUserRoleChange: (role: PeopleRoleFilter) => void
  onUserPreviousPage: () => void
  onUserNextPage: () => void
}) {
  const [subTab, setSubTab] = useState<PeopleSubTab>('roster')
  const [roleDrafts, setRoleDrafts] = useState<Record<string, string[]>>({})
  const [quoterDrafts, setQuoterDrafts] = useState<Record<string, string>>({})
  const [scopeDrafts, setScopeDrafts] = useState<Record<string, PersonnelWorkspaceScopes>>({})
  const [scopeUser, setScopeUser] = useState<OperationsUser | null>(null)
  const [draftQuery, setDraftQuery] = useState(userQuery)
  const searchRef = useRef<HTMLInputElement>(null)
  useFocusSearchOnFind(searchRef)
  const [pendingSave, setPendingSave] = useState<PersonnelSaveChange[] | null>(null)
  const pending = requests.filter((item) => item.status === 'pending')
  const dirtySaves = collectDirtyPersonnelSaves(users, roleDrafts, quoterDrafts, scopeDrafts)
  const saving = savingUnionId !== null
  const recent = requests.filter((item) => item.status !== 'pending')
  useEffect(() => { setDraftQuery(userQuery) }, [userQuery])
  useEffect(() => {
    if (draftQuery === userQuery) return
    const timer = window.setTimeout(() => onUserQueryChange(draftQuery), PEOPLE_SEARCH_DEBOUNCE_MS)
    return () => window.clearTimeout(timer)
  }, [draftQuery, onUserQueryChange, userQuery])

  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="人员与权限视图">
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'roster'}
          onClick={() => setSubTab('roster')}
          className={`inline-flex h-9 items-center gap-1.5 rounded-md px-3 text-sm font-semibold ${subTab === 'roster' ? 'bg-[#087f68] text-white' : 'border border-[#dce5e6] bg-white text-[#607078] hover:border-[#8fbcb0] hover:text-[#087f68]'}`}
        >
          <span>人员与角色</span>
          <span className={`rounded-full px-1.5 py-0.5 text-[11px] tabular-nums leading-none ${subTab === 'roster' ? 'bg-white/20 text-white' : 'bg-[#f2f5f6] text-[#607078]'}`}>{userTotal}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'requests'}
          onClick={() => setSubTab('requests')}
          className={`inline-flex h-9 items-center gap-1.5 rounded-md px-3 text-sm font-semibold ${subTab === 'requests' ? 'bg-[#087f68] text-white' : 'border border-[#dce5e6] bg-white text-[#607078] hover:border-[#8fbcb0] hover:text-[#087f68]'}`}
        >
          <span>权限申请</span>
          {pending.length > 0 && <span className={`rounded-full px-1.5 py-0.5 text-[11px] tabular-nums leading-none ${subTab === 'requests' ? 'bg-white/20 text-white' : 'bg-[#fff2ee] text-[#a94a36]'}`}>{pending.length}</span>}
        </button>
      </div>
      {subTab === 'roster' && pending.length > 0 && (
        <button type="button" onClick={() => setSubTab('requests')} className="rounded-md border border-[#f0d6ad] bg-[#fffaf2] px-3 py-1.5 text-xs font-medium text-[#825e2d] hover:bg-[#fff4e0]">
          有 {pending.length} 条待审批权限申请，点击处理 →
        </button>
      )}
    </div>

    {subTab === 'requests' && (
      <section className="rounded-lg border border-[#dce5e6] bg-white shadow-[0_1px_2px_rgba(15,23,42,0.035)]">
        <div className="border-b border-[#edf1f2] px-4 py-3">
          <h2 className="text-sm font-semibold text-[#2a3c45]">权限申请</h2>
          <p className="mt-0.5 text-xs text-[#607078]">待审批申请优先置顶显示，同意后立即写入本地角色。</p>
        </div>
        {loading && requests.length === 0 ? <div className="px-4 py-8 text-sm text-[#607078]"><LoadingStatus>正在加载申请...</LoadingStatus></div> : pending.length === 0 && recent.length === 0 ? <div className="px-4 py-8 text-sm text-[#607078]">暂无权限申请</div> : <div className="overflow-x-auto"><table className="w-full min-w-[760px] text-left text-sm"><thead className="bg-[#f8fafb] text-xs text-[#607078]"><tr>
          <th className="px-4 py-3 font-medium">申请人</th><th className="px-4 py-3 font-medium">申请角色</th><th className="px-4 py-3 font-medium">状态</th><th className="px-4 py-3 font-medium">时间</th><th className="px-4 py-3 text-right font-medium">操作</th>
        </tr></thead><tbody>{[...pending, ...recent].map((item) => <tr key={item.id} className="border-t border-[#edf1f2]">
          <td className="px-4 py-3 font-medium text-[#40525b]">{item.applicantName}</td>
          <td className="px-4 py-3 text-[#607078]">{item.roleName}</td>
          <td className="px-4 py-3 text-xs text-[#607078]">{statusLabels[item.status]}{item.grantStatus ? ` · ${grantLabels[item.grantStatus] ?? item.grantStatus}` : ''}{item.reviewerName ? ` · ${item.reviewerName}` : ''}</td>
          <td className="whitespace-nowrap px-4 py-3 text-xs text-[#607078]">{formatDateTime(item.reviewedAt ?? item.createdAt)}</td>
          <td className="px-4 py-3 text-right">{item.status === 'pending' ? <div className="flex justify-end gap-2"><UiButton type="button" disabled={reviewingId !== null} onClick={() => onDecide(item, 'approve')} className="px-3" variant="primary" size="sm">同意</UiButton><button type="button" disabled={reviewingId !== null} onClick={() => onDecide(item, 'reject')} className="h-8 rounded-md border border-[#e6aa9c] bg-white px-3 text-xs font-semibold text-[#a94a36] hover:bg-[#fff7f5] disabled:opacity-50">拒绝</button></div> : <span className="text-xs text-[#607078]">已处理</span>}</td>
        </tr>)}</tbody></table></div>}
      </section>
    )}

    {subTab === 'roster' && (
      <section className="rounded-lg border border-[#dce5e6] bg-white shadow-[0_1px_2px_rgba(15,23,42,0.035)]">
        <div className="border-b border-[#edf1f2] px-4 py-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-[#2a3c45]">本地人员</h2>
              <p className="mt-1 text-xs text-[#607078]">{contactSyncSummary(contactSync)}</p>
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <UiButton
                type="button"
                disabled={dirtySaves.length === 0 || saving}
                onClick={() => setPendingSave(dirtySaves)}
                className="text-xs"
                variant="primary"
                size="md"
              >
                {saving && savingUnionId === PERSONNEL_BATCH_SAVE_KEY
                  ? '保存中'
                  : dirtySaves.length > 0 ? `保存已修改（${dirtySaves.length}）` : '保存已修改'}
              </UiButton>
              <button
                type="button"
                disabled={syncingContact || contactSync?.running === true || saving}
                onClick={onSyncContact}
                className="inline-flex h-9 items-center gap-1.5 rounded-md border border-[#dce5e6] bg-white px-3 text-xs font-semibold text-[#087f68] hover:border-[#8fbcb0] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <RefreshCw size={14} className={syncingContact || contactSync?.running ? 'animate-spin' : ''} />
                {syncingContact || contactSync?.running ? '更新中' : '立即更新'}
              </button>
            </div>
          </div>
          <div className="mt-3 flex flex-col gap-2 md:flex-row md:items-center">
            <label className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-md border border-[#dce5e6] bg-white px-3 text-[#607078] focus-within:border-[#8fbcb0]">
              <Search size={15} />
              <input ref={searchRef} id="operations-people-query" value={draftQuery} disabled={saving} onChange={(event) => setDraftQuery(event.target.value)} onKeyDown={(event) => handleSearchInputEscape(event, draftQuery, { onClear: () => { setDraftQuery(''); onUserQueryChange('') }, onBlur: () => event.currentTarget.blur() })} placeholder="搜索姓名" aria-label="搜索姓名" className="min-w-0 flex-1 bg-transparent text-sm text-[#2a3c45] outline-none placeholder:text-[#607078] disabled:opacity-50" />
            </label>
            <div className="flex flex-wrap gap-1" role="tablist" aria-label="在职状态">
              {employmentFilters.map((item) => <button key={item.id} type="button" role="tab" aria-selected={userStatus === item.id} disabled={saving} onClick={() => onUserStatusChange(item.id)} className={`h-9 rounded-md px-3 text-xs font-semibold ${userStatus === item.id ? 'bg-[#087f68] text-white' : 'border border-[#dce5e6] bg-white text-[#607078] hover:border-[#8fbcb0] hover:text-[#087f68]'} disabled:cursor-not-allowed disabled:opacity-50`}>{item.label}</button>)}
            </div>
            <label className="flex h-9 items-center gap-2 rounded-md border border-[#dce5e6] bg-white px-3 text-[#607078] focus-within:border-[#8fbcb0]">
              <span className="shrink-0 text-xs">角色</span>
              <select
                id="operations-people-role"
                aria-label="筛选角色"
                value={userRole}
                disabled={saving}
                onChange={(event) => {
                  const next = event.target.value
                  onUserRoleChange(PERSONNEL_ROLES.some((role) => role.code === next) ? next as PersonnelRoleCode : '')
                }}
                className="min-w-28 bg-transparent text-sm text-[#2a3c45] outline-none"
              >
                <option value="">全部角色</option>
                {PERSONNEL_ROLES.map((role) => <option key={role.code} value={role.code}>{role.name}</option>)}
              </select>
            </label>
          </div>
        </div>
        {loading && users.length === 0 ? <div className="px-4 py-8 text-sm text-[#607078]"><LoadingStatus>正在加载人员...</LoadingStatus></div> : users.length === 0 ? <div className="px-4 py-8 text-sm text-[#607078]">{userQuery || userRole || userStatus !== 'active' ? '没有符合条件的人员' : '暂无在职人员'}</div> : <div className="overflow-x-auto"><table className="w-full min-w-[700px] text-left text-sm"><thead className="bg-[#f8fafb] text-xs text-[#607078]"><tr>
          <th className="px-4 py-3 font-medium">姓名</th><th className="px-4 py-3 font-medium">角色与工作台范围</th><th className="px-4 py-3 font-medium">默认报价员</th><th className="px-4 py-3 font-medium">状态</th>
        </tr></thead><tbody>{users.map((user) => {
          const currentRoles = currentRoleCodes(user)
          const draftRoles = roleDrafts[user.unionId] ?? currentRoles
          const currentQuoter = currentDefaultQuoterId(user)
          const draftQuoter = quoterDrafts[user.unionId] ?? currentQuoter
          const scopes = workspaceScopesForRoles(scopeDrafts[user.unionId] ?? currentWorkspaceScopes(user), draftRoles)
          const dirty = !sameRoleCodes(draftRoles, currentRoles) || draftQuoter !== currentQuoter || !sameWorkspaceScopes(scopes, currentWorkspaceScopes(user))
          const hasReader = draftRoles.includes('workspace_reader')
          const hasEditor = draftRoles.includes('workspace_editor')
          const hasScopedRole = hasReader || hasEditor
          return <tr key={user.unionId} className={`border-t border-[#edf1f2] ${dirty ? 'bg-[#f4fbf9]' : ''}`}>
            <td className={`px-4 py-3 ${user.isActive ? '' : 'opacity-60'}`}><PersonBadge person={user} size="xs" /></td>
            <td className="px-4 py-3">
              {active && <RolePicker
                ariaLabel={`${user.name}的角色`}
                value={draftRoles}
                disabled={saving}
                onChange={(next) => {
                  setRoleDrafts((currentDrafts) => ({ ...currentDrafts, [user.unionId]: next }))
                  setScopeDrafts((currentDrafts) => ({
                    ...currentDrafts,
                    [user.unionId]: workspaceScopesForRoles(currentDrafts[user.unionId] ?? user.workspaceScopes, next),
                  }))
                }}
              />}
              {hasScopedRole && <button type="button" aria-label={`${user.name}的工作台范围`} disabled={saving}
                onClick={() => setScopeUser(user)}
                className="mt-1.5 max-w-60 rounded px-1.5 py-0.5 text-left text-xs font-medium text-[#087f68] hover:bg-[#e8f4ef] focus-visible:outline-2 focus-visible:outline-[#087f68] disabled:opacity-50">
                {workspaceScopeSummary({ read: hasReader ? scopes.read : [], edit: hasEditor ? scopes.edit : [] })}
              </button>}
            </td>
            <td className="px-4 py-3">
              {active && <PersonPicker
                ariaLabel={`${user.name}的默认报价员`}
                value={draftQuoter}
                options={quoterOptionsFor(user, defaultQuoterOptions)}
                emptyLabel="未配置"
                disabled={saving}
                compact
                onChange={(next) => setQuoterDrafts((currentDrafts) => ({ ...currentDrafts, [user.unionId]: next }))}
              />}
            </td>
            <td className="px-4 py-3 text-xs text-[#607078]">{user.isActive ? '在职' : '已离职'}</td>
          </tr>
        })}</tbody></table></div>}
        {userTotal > 0 && <footer className="flex items-center justify-between border-t border-[#edf1f2] px-4 py-2.5"><span className="text-xs text-[#607078]">共 {userTotal} 人 · 第 {userPage} / {userPageCount} 页{dirtySaves.length ? ` · 本页 ${dirtySaves.length} 人未保存` : ''}</span><div className="flex items-center gap-1"><button type="button" aria-label="上一页人员" disabled={userPage <= 1 || loading || saving} onClick={onUserPreviousPage} className="grid size-8 place-items-center rounded-md border border-[#dce5e6] bg-white text-[#607078] hover:border-[#8fbcb0] hover:text-[#087f68] disabled:cursor-not-allowed disabled:opacity-50"><ChevronLeft size={15} /></button><button type="button" aria-label="下一页人员" disabled={userPage >= userPageCount || loading || saving} onClick={onUserNextPage} className="grid size-8 place-items-center rounded-md border border-[#dce5e6] bg-white text-[#607078] hover:border-[#8fbcb0] hover:text-[#087f68] disabled:cursor-not-allowed disabled:opacity-50"><ChevronRight size={15} /></button></div></footer>}
      </section>
    )}

    {active && scopeUser && <PersonnelWorkspaceScopeDialog
      name={scopeUser.name}
      roles={roleDrafts[scopeUser.unionId] ?? currentRoleCodes(scopeUser)}
      value={scopeDrafts[scopeUser.unionId] ?? currentWorkspaceScopes(scopeUser)}
      onClose={() => setScopeUser(null)}
      onApply={(value) => { setScopeDrafts((current) => ({ ...current, [scopeUser.unionId]: value })); setScopeUser(null) }}
    />}
    {active && pendingSave && <ConfirmDialog
      title={personSaveTitle(pendingSave)}
      message={personSaveMessage(pendingSave, defaultQuoterOptions)}
      confirmLabel="确认保存"
      variant={personSaveClearsRoles(pendingSave) ? 'danger' : 'primary'}
      busy={saving}
      onConfirm={() => {
        const next = pendingSave
        setPendingSave(null)
        onSavePeople(next)
      }}
      onCancel={() => { if (!saving) setPendingSave(null) }}
    />}
    {active && pendingDecision && <ConfirmDialog
      title={pendingDecision.decision === 'approve' ? '同意开通权限' : '拒绝权限申请'}
      message={pendingDecision.decision === 'approve'
        ? `将为 ${pendingDecision.request.applicantName} 开通「${pendingDecision.request.roleName}」，系统会写入本地角色。`
        : `将拒绝 ${pendingDecision.request.applicantName} 的「${pendingDecision.request.roleName}」申请，申请人会收到飞书通知。`}
      confirmLabel={pendingDecision.decision === 'approve' ? '确认同意' : '确认拒绝'}
      variant={pendingDecision.decision === 'approve' ? 'primary' : 'danger'}
      busy={reviewingId !== null}
      onConfirm={onConfirmDecision}
      onCancel={onCancelDecision}
    />}
  </div>
}
