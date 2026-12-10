import { useEffect, useRef, useState } from 'react'
import { ChevronDown, LogOut, X } from 'lucide-react'
import { PersonAvatar } from './PersonBadge'
import { BUSINESS_WORKSPACES, normalizePersonnelWorkspaceScopes, type PersonnelWorkspaceScopes } from '../../shared/workspace-scopes'
import { useIdentityPanelFocus } from './useIdentityPanelFocus'
import type { AdminPreviewUser } from './adminUserSwitcherModel'
import { IdentityFloatingPanel } from './IdentityFloatingPanel'
import { signOut } from './authSignOut'

type IdentityUser = {
  name: string
  avatarUrl?: string | null
  roles: Array<{ code: string; name: string }>
  workspaceScopes?: PersonnelWorkspaceScopes
}

export function HeaderIdentitySummary({ user, preview }: { user: IdentityUser | null; preview: AdminPreviewUser | null }) {
  const [open, setOpen] = useState(false)
  const [signingOut, setSigningOut] = useState(false)
  const [signOutError, setSignOutError] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  useIdentityPanelFocus(open, panelRef, closeRef, () => setOpen(false))
  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node) && !panelRef.current?.contains(event.target as Node)) setOpen(false)
    }
    window.addEventListener('pointerdown', outside)
    return () => window.removeEventListener('pointerdown', outside)
  }, [open])
  const current = preview ?? user
  const roles = current?.roles ?? []
  const summary = roles.length ? `${roles[0].name}${roles.length > 1 ? ` +${roles.length - 1}` : ''}` : '未分配角色'
  const scopes = normalizePersonnelWorkspaceScopes(current?.workspaceScopes)
  const handleSignOut = async () => {
    setSigningOut(true)
    setSignOutError(false)
    try {
      await signOut()
    } catch {
      setSignOutError(true)
      setSigningOut(false)
    }
  }
  return <div ref={rootRef} className="relative min-w-0">
    <button type="button" aria-label="查看完整身份" aria-haspopup="dialog" aria-expanded={open}
      onClick={() => setOpen((value) => !value)}
      className="flex max-w-48 items-center gap-2 rounded-md p-1 text-left hover:bg-[#edf5f1] focus-visible:outline-2 focus-visible:outline-brand">
      <PersonAvatar person={{ name: user?.name ?? '未登录', avatarUrl: user?.avatarUrl }} size="md" />
      <span className="hidden min-w-0 sm:block">
        <span className="block truncate text-sm font-medium text-ink-strong" title={user?.name}>{user?.name}</span>
        <span className="block truncate text-xs text-muted" title={roles.map((role) => role.name).join('、')}>{preview ? `${preview.previewRoleCode ? '当前' : '预览'} · ` : ''}{summary}</span>
      </span>
      <ChevronDown size={13} className="shrink-0 text-muted" />
    </button>
    {open && <IdentityFloatingPanel anchorRef={rootRef} panelRef={panelRef} label="完整身份" width={320} className="overflow-y-auto p-4">
      <div className="flex items-center justify-between gap-2">
        <p className="font-semibold text-ink">完整身份</p>
        <button ref={closeRef} type="button" aria-label="关闭完整身份" onClick={() => setOpen(false)} className="grid size-8 place-items-center rounded hover:bg-surface-muted"><X size={16} /></button>
      </div>
      <p className="mt-2 break-words leading-6">{user?.name ?? '未登录'}{preview ? ' · 实际操作者' : ''}</p>
      {preview && <p className="mt-2 break-words leading-6 text-[#975a16]">{preview.previewRoleCode ? '当前身份' : '他人权限预览'}：{preview.name}</p>}
      <div className="mt-3 flex flex-wrap gap-2">{roles.length ? roles.map((role) => <span key={role.code} className="rounded-md bg-brand-surface px-2 py-1 text-brand">{role.name}</span>) : '未分配角色'}</div>
      {roles.some((role) => role.code === 'workspace_reader' || role.code === 'workspace_editor') && <div className="mt-3 space-y-1 border-t border-border-subtle pt-3 leading-6 text-muted">
        {BUSINESS_WORKSPACES.map((workspace) => {
          const editing = roles.some((role) => role.code === 'workspace_editor') && scopes.edit.includes(workspace.id)
          const reading = editing || (roles.some((role) => role.code === 'workspace_reader') && scopes.read.includes(workspace.id))
          return reading ? <p key={workspace.id}>{workspace.name} · {editing ? '可编辑（含阅读）' : '仅阅读'}</p> : null
        })}
        {!scopes.read.length && !scopes.edit.length && <p>未配置工作台范围</p>}
      </div>}
      {user && <div className="mt-4 border-t border-border pt-2">
        <button type="button" onClick={handleSignOut} disabled={signingOut} aria-busy={signingOut} className="flex min-h-10 w-full items-center gap-2 rounded-control px-2 text-left font-medium text-danger hover:bg-danger-surface focus-visible:outline-2 focus-visible:outline-focus disabled:cursor-wait disabled:opacity-70">
          <LogOut size={16} aria-hidden="true" />{signingOut ? '正在退出…' : '退出登录'}
        </button>
        {signOutError && <p role="alert" className="px-2 py-1 text-sm leading-5 text-danger">暂未确认退出，请重试。</p>}
      </div>}
    </IdentityFloatingPanel>}
  </div>
}
