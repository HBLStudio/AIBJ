import { useRef, type RefObject } from 'react'
import { Check, Search, ShieldCheck, X } from 'lucide-react'
import { PersonAvatar } from './PersonBadge'
import { useIdentityPanelFocus } from './useIdentityPanelFocus'
import { BUSINESS_WORKSPACES, workspaceScopesForRoles, type PersonnelWorkspaceScopes } from '../../shared/workspace-scopes'
import type { AdminPreviewUser } from './adminUserSwitcherModel'
import { IdentityFloatingPanel } from './IdentityFloatingPanel'

export type IdentityCurrentUser = {
  unionId: string
  name: string
  avatarUrl?: string | null
  roles: Array<{ code: string; name: string }>
  workspaceScopes?: PersonnelWorkspaceScopes
}

export function IdentitySwitcherPanel({
  currentUser, previewUser, query, onQuery, loading, error, selectionError, selecting,
  ownRoles, otherUsers, permissionLabels, canLoadOtherUsers, onReload, onSelect, onClose,
  anchorRef, panelRef,
}: {
  currentUser: IdentityCurrentUser
  previewUser: AdminPreviewUser | null
  query: string
  onQuery: (query: string) => void
  loading: boolean
  error: string | null
  selectionError: string | null
  selecting: boolean
  ownRoles: AdminPreviewUser[]
  otherUsers: AdminPreviewUser[]
  permissionLabels: string[]
  canLoadOtherUsers: boolean
  onReload: () => void
  onSelect: (user: AdminPreviewUser | null) => void
  onClose: () => void
  anchorRef: RefObject<HTMLElement | null>
  panelRef: RefObject<HTMLDivElement | null>
}) {
  const searchRef = useRef<HTMLInputElement>(null)
  useIdentityPanelFocus(true, panelRef, searchRef, onClose)
  const scopes = workspaceScopesForRoles(previewUser?.workspaceScopes, previewUser?.roles.map((role) => role.code) ?? [])
  const scopedRole = previewUser?.roles.some((role) => role.code === 'workspace_reader' || role.code === 'workspace_editor')
  return <IdentityFloatingPanel anchorRef={anchorRef} panelRef={panelRef} label="身份切换与权限预览" width={432} className="flex flex-col overflow-hidden">
    <div className="shrink-0 border-b border-[#edf1f2] p-4">
      <div className="flex items-center justify-between gap-3">
        <p className="font-semibold text-[#2a3c45]">身份切换与权限预览</p>
        <button type="button" aria-label="关闭身份切换" onClick={onClose} disabled={selecting} className="grid size-8 shrink-0 place-items-center rounded-md text-[#607078] hover:bg-[#f3f6f5]"><X size={17} /></button>
      </div>
      <div className={`mt-3 rounded-lg p-3 ${previewUser ? 'bg-[#fff8ed] text-[#725832]' : 'bg-[#edf6f0] text-[#1f5f46]'}`}>
        <div className="flex items-center justify-between gap-3">
          <span className="font-medium">当前身份</span>
          {previewUser && <button type="button" disabled={selecting} onClick={() => onSelect(null)} className="shrink-0 rounded border border-[#c5d9cf] bg-white px-2.5 py-1 text-sm font-medium text-[#087f68] disabled:opacity-50">恢复实际身份</button>}
        </div>
        <p className="mt-1 break-words leading-6">{previewUser?.name ?? currentUser.name} · {previewUser?.previewRoleCode ? previewUser.roles[0]?.name : previewUser ? '他人权限预览' : '超级管理员'}</p>
        {previewUser && <div className="mt-1 flex flex-wrap gap-x-2 gap-y-1 leading-6">
          {previewUser.roles.map((role) => <span key={role.code}>{role.name}</span>)}
          {permissionLabels.map((label) => <span key={label} className="rounded bg-white px-1.5">{label}</span>)}
          {scopedRole && <p className="w-full">{BUSINESS_WORKSPACES.filter((workspace) =>
            (previewUser.roles.some((role) => role.code === 'workspace_reader') && scopes.read.includes(workspace.id))
            || scopes.edit.includes(workspace.id),
          ).map((item) => item.name).join('、') || '未配置工作台范围'}</p>}
        </div>}
      </div>
      <button type="button" disabled={selecting} aria-label="超级管理员（我的实际身份）" aria-pressed={!previewUser}
        onClick={() => onSelect(null)}
        className="mt-2 flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-[#40525b] hover:bg-[#f3f6f5] disabled:opacity-50">
        <PersonAvatar person={currentUser} size="sm" />
        <span className="min-w-0 flex-1 truncate">超级管理员 · 我的实际身份</span>
        {!previewUser && <Check size={16} className="shrink-0 text-[#087f68]" />}
      </button>
      <label className="mt-2 flex h-10 items-center gap-2 rounded-md border border-[#dce5e6] px-3 text-[#607078] focus-within:border-[#6fb9aa] focus-within:ring-2 focus-within:ring-[#d9f3eb]">
        <Search size={16} />
        <input ref={searchRef} value={query} onChange={(event) => onQuery(event.target.value)} placeholder="搜索姓名或角色" aria-label="搜索姓名或角色" className="min-w-0 flex-1 bg-transparent text-sm text-[#2a3c45] outline-none" />
        {query.trim() && <button type="button" aria-label="清除搜索" onClick={() => { onQuery(''); searchRef.current?.focus() }} className="grid size-6 place-items-center rounded hover:bg-[#f3f6f5]"><X size={14} /></button>}
      </label>
      {selectionError && <p role="alert" className="mt-2 rounded-md bg-[#fff7f5] px-3 py-2 leading-6 text-[#a94a36]">{selectionError}</p>}
    </div>
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4">
      <section aria-label="本人身份">
        <h2 className="mb-2 font-semibold text-[#40525b]">本人身份</h2>
        <div className="grid grid-cols-2 gap-2">{ownRoles.map((user) => {
          const selected = previewUser?.unionId === user.unionId && previewUser.previewRoleCode === user.previewRoleCode
          const roleName = user.roles[0]?.name ?? ''
          return <button type="button" disabled={selecting} key={user.previewRoleCode}
            aria-label={`${currentUser.name} · ${roleName}`} aria-pressed={selected} onClick={() => onSelect(user)}
            className={`flex min-h-10 items-center justify-between gap-2 rounded-md border px-3 py-2 text-left text-sm disabled:opacity-50 ${selected ? 'border-[#8fbcb0] bg-[#e8f4ef] text-[#087f68]' : 'border-[#dce5e6] bg-white text-[#40525b] hover:bg-[#f3f6f5]'}`}>
            {roleName}{selected && <Check size={14} />}
          </button>
        })}</div>
      </section>
      <section aria-label="他人权限预览" className="mt-5">
        <h2 className="font-semibold text-[#40525b]">他人权限预览</h2>
        <p className="mt-1 leading-6 text-[#607078]">仅预览入口和权限，资料读取仍按本人权限。</p>
        {loading && <p className="py-3 text-[#607078]">正在读取用户权限…</p>}
        {error && <div className="mt-2 rounded-md bg-[#fff7f5] px-3 py-2 leading-6 text-[#a94a36]">
          <p>{error}</p>
          <button type="button" onClick={onReload} className="mt-2 rounded border border-[#e6aa9c] bg-white px-2.5 py-1.5 font-medium">重新读取用户权限</button>
        </div>}
        {!canLoadOtherUsers && otherUsers.length === 0 && <p className="mt-2 leading-6 text-[#607078]">恢复实际身份后可读取其他人员。</p>}
        {!loading && !error && <div className="mt-2 space-y-1">{otherUsers.map((user) => {
          const selected = previewUser?.unionId === user.unionId && !previewUser.previewRoleCode
          return <button type="button" disabled={selecting || !user.isActive} key={user.unionId} onClick={() => onSelect(user)}
            className={`flex w-full items-center gap-2.5 rounded-md px-2 py-2.5 text-left disabled:opacity-50 ${selected ? 'bg-[#e8f4ef] text-[#087f68]' : 'text-[#40525b] hover:bg-[#f4f6f2]'}`}>
            <PersonAvatar person={user} size="sm" />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">{user.name}</span>
              <span className="mt-0.5 block truncate text-[#607078]" title={user.roles.map((role) => role.name).join('、')}>{user.roles.map((role) => role.name).join('、') || '未分配角色'}</span>
            </span>
            {selected && <Check size={16} className="shrink-0" />}
          </button>
        })}</div>}
      </section>
      {!loading && !error && !ownRoles.length && !otherUsers.length && <p className="py-4 text-center text-[#607078]">没有匹配的人员或角色</p>}
    </div>
    {previewUser && <div className="flex shrink-0 items-start gap-2 border-t border-[#edf1f2] px-4 py-3 leading-6 text-[#607078]">
      <ShieldCheck size={16} className="mt-1 shrink-0 text-[#087f68]" />
      <span>{previewUser.previewRoleCode ? '按所选本人身份执行；实际操作者仍记录为本人。' : '仅预览入口和权限，资料读取仍按本人权限，不能代替他人操作。'}</span>
    </div>}
  </IdentityFloatingPanel>
}
