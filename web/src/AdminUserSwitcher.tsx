import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Check, Eye, Search, ShieldCheck, X } from 'lucide-react'
import { PersonAvatar } from './PersonBadge'
import { requestJson } from './apiClient'
import { readableApiError } from './errorMessages'
import {
  filterOtherPreviewUsers,
  filterOwnRolePreviews,
  ownRolePreviewsFor,
  permissionSummaryLabels,
  selectedPermissionItems,
  showActualIdentityRow,
  type AdminPreviewUser,
} from './adminUserSwitcherModel'

export type { AdminPreviewUser }

export function AdminUserSwitcher({ currentUser, previewUser, onSelect }: {
  currentUser: { unionId: string; name: string; avatarUrl?: string | null; roles: Array<{ code: string; name: string }> }
  previewUser: AdminPreviewUser | null
  onSelect: (user: AdminPreviewUser | null) => void | Promise<void>
}) {
  const [open, setOpen] = useState(false)
  const [users, setUsers] = useState<AdminPreviewUser[]>([])
  const [query, setQuery] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [selectionError, setSelectionError] = useState<string | null>(null)
  const [selecting, setSelecting] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const usersControllerRef = useRef<AbortController | null>(null)
  const usersRequestVersionRef = useRef(0)
  const usersLoadedRef = useRef(false)
  const mountedRef = useRef(true)
  const isSuperAdmin = currentUser.roles.some((role) => role.code === 'super_admin')
  const canLoadOtherUsers = isSuperAdmin && !previewUser

  const loadUsers = useCallback(async () => {
    if (!canLoadOtherUsers) return
    usersControllerRef.current?.abort()
    const controller = new AbortController()
    usersControllerRef.current = controller
    const requestVersion = ++usersRequestVersionRef.current
    setLoading(true)
    setError(null)
    try {
      const payload = await requestJson<{ users: AdminPreviewUser[] }>('/api/admin/users', { signal: controller.signal })
      if (controller.signal.aborted || requestVersion !== usersRequestVersionRef.current) return
      setUsers(payload.users)
      usersLoadedRef.current = true
    } catch (reason) {
      if (controller.signal.aborted || requestVersion !== usersRequestVersionRef.current) return
      setError(readableApiError(reason, '无法读取用户权限，请稍后重试。'))
    } finally {
      if (!controller.signal.aborted && requestVersion === usersRequestVersionRef.current) setLoading(false)
    }
  }, [canLoadOtherUsers])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      usersControllerRef.current?.abort()
    }
  }, [loadUsers])

  useEffect(() => {
    if (open && canLoadOtherUsers && !usersLoadedRef.current) void loadUsers()
    if (!open) setQuery('')
  }, [canLoadOtherUsers, loadUsers, open])

  useEffect(() => {
    if (!open) return
    const handlePointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    window.addEventListener('pointerdown', handlePointerDown)
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown)
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [open])

  const ownRolePreviews = useMemo(() => ownRolePreviewsFor(currentUser), [currentUser])
  const visibleOwnRoles = useMemo(() => filterOwnRolePreviews(ownRolePreviews, query, currentUser.name), [currentUser.name, ownRolePreviews, query])
  const visibleOtherUsers = useMemo(() => filterOtherPreviewUsers(users, query, currentUser.unionId), [currentUser.unionId, query, users])
  const actualIdentityVisible = showActualIdentityRow(query, currentUser.name)
  const permissionLabels = permissionSummaryLabels(selectedPermissionItems(previewUser).filter((item) => item.actionKey !== 'workspace.access'))
  const searching = Boolean(query.trim())
  const hasVisibleRows = actualIdentityVisible || visibleOwnRoles.length > 0 || visibleOtherUsers.length > 0
  const previewLabel = previewUser
    ? `${previewUser.name}${previewUser.roles[0] ? ` · ${previewUser.roles[0].name}` : ''}`
    : null
  const switcherLabel = previewLabel ? `${previewUser?.previewRoleCode ? '当前：' : '预览：'}${previewLabel}` : '身份切换'

  const selectUser = async (user: AdminPreviewUser | null) => {
    if (selecting) return
    setSelecting(true)
    setError(null)
    setSelectionError(null)
    try {
      await onSelect(user)
      setOpen(false)
    } catch (reason) {
      if (!mountedRef.current) return
      setSelectionError(readableApiError(reason, '身份切换失败'))
    } finally {
      if (mountedRef.current) setSelecting(false)
    }
  }

  const actualSelected = !previewUser
  const me = { unionId: currentUser.unionId, name: currentUser.name, avatarUrl: currentUser.avatarUrl }

  return <div ref={rootRef} className="relative">
    <button type="button" onClick={() => setOpen((value) => !value)} aria-label={switcherLabel} title={switcherLabel} aria-expanded={open} className={`inline-flex size-10 items-center justify-center gap-2 rounded-md border text-xs font-semibold transition sm:h-9 sm:w-auto sm:px-3 ${previewUser ? 'border-[#d59b58] bg-[#fff8ed] text-[#975a16]' : 'border-[#dce5e6] bg-white text-[#40525b] hover:border-[#8fbcb0]'}`}>
      <Eye size={15} aria-hidden="true" /><span className="hidden sm:inline">{switcherLabel}</span>
    </button>
    {open && <div data-floating-window className="ui-menu fixed inset-x-3 top-[72px] z-30 rounded-xl border border-[#d7ddd5] bg-white p-3.5 shadow-xl shadow-[#15241e]/10 sm:absolute sm:inset-x-auto sm:right-0 sm:top-[calc(100%+8px)] sm:w-[26rem]">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-[#2a3c45]">身份切换与权限预览</p>
          <p className="mt-1 text-[11px] leading-relaxed text-[#7b888c]">本人角色按所选权限执行；其他用户仅预览</p>
        </div>
        <button type="button" aria-label="关闭身份切换" onClick={() => setOpen(false)} className="grid size-7 shrink-0 place-items-center rounded-md text-[#607078] hover:bg-[#f3f6f5]"><X size={15} /></button>
      </div>
      {previewUser && <div className="mt-3 rounded-lg border border-[#f0d6ad] bg-[#fffaf2] p-2.5">
        <div className="flex items-center gap-2.5">
          <PersonAvatar person={{ unionId: previewUser.unionId, name: previewUser.name, avatarUrl: previewUser.avatarUrl }} size="sm" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold text-[#5e421f]">{previewUser.name}</p>
            <p className="truncate text-[11px] text-[#916f43]">{previewUser.roles.map((role) => role.name).join('、') || '未分配角色'}</p>
          </div>
          <span className="shrink-0 rounded-md bg-white px-1.5 py-0.5 text-[10px] font-semibold text-[#975a16]">{previewUser.previewRoleCode ? '当前身份' : '仅预览'}</span>
        </div>
        {permissionLabels.length > 0 && <div className="mt-2 flex flex-wrap gap-1">
          {permissionLabels.map((label) => <span key={label} className="rounded-md bg-white px-2 py-1 text-[11px] text-[#725832]">{label}</span>)}
        </div>}
      </div>}
      <label className="mt-3 flex h-9 items-center gap-2 rounded-md border border-[#dce5e6] px-2.5 text-[#8b999d] focus-within:border-[#6fb9aa] focus-within:ring-2 focus-within:ring-[#d9f3eb]">
        <Search size={14} />
        <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索姓名或角色" aria-label="搜索姓名或角色" autoFocus className="min-w-0 flex-1 bg-transparent text-xs text-[#2a3c45] outline-none" />
        {searching && <button type="button" aria-label="清除搜索" onClick={() => setQuery('')} className="grid size-5 place-items-center rounded text-[#8b999d] hover:bg-[#f3f6f5]"><X size={12} /></button>}
      </label>
      {selectionError && <p role="alert" className="mt-2 rounded-md bg-[#fff7f5] px-2.5 py-2 text-xs text-[#a94a36]">{selectionError}</p>}
      <div className="mt-2.5 max-h-80 overflow-y-auto">
        {loading && <p className="px-2 py-2 text-center text-xs text-[#607078]">正在读取用户权限…</p>}
        {error && <div className="rounded-md bg-[#fff7f5] px-2.5 py-2 text-xs text-[#a94a36]">
          <p>{error}</p>
          <button type="button" onClick={() => void loadUsers()} className="mt-2 rounded border border-[#e6aa9c] bg-white px-2 py-1 text-[11px] font-semibold hover:bg-[#fff7f5]">重新读取用户权限</button>
        </div>}
        {(actualIdentityVisible || visibleOwnRoles.length > 0) && <section className="rounded-lg bg-[#f4f7f5] p-1.5">
            {actualIdentityVisible && <button type="button" disabled={selecting} aria-label="超级管理员（我的实际身份）" aria-pressed={actualSelected} onClick={() => void selectUser(null)} className={`flex w-full items-center gap-2.5 rounded-md px-2 py-2 text-left disabled:cursor-not-allowed disabled:opacity-50 ${actualSelected ? 'bg-white text-[#1f5f46] shadow-sm ring-1 ring-[#d5e6dc]' : 'text-[#40525b] hover:bg-white/70'}`}>
              <PersonAvatar person={me} size="sm" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold">{currentUser.name}</span>
                <span className="mt-0.5 block text-[11px] text-[#6d7c76]">超级管理员 · 实际身份</span>
              </span>
              {actualSelected && <Check size={14} className="shrink-0 text-[#1f5f46]" />}
            </button>}
            {visibleOwnRoles.length > 0 && <>
              <p className="px-2 pb-1.5 pt-2.5 text-[11px] font-medium text-[#6d7c76]">切换为其他角色</p>
              <div className="grid grid-cols-2 gap-1">
                {visibleOwnRoles.map((user) => {
                  const selected = previewUser?.unionId === user.unionId && previewUser.previewRoleCode === user.previewRoleCode
                  const roleName = user.roles[0]?.name ?? ''
                  return <button type="button" disabled={selecting} key={`${user.unionId}:${user.previewRoleCode}`} aria-label={`${currentUser.name} · ${roleName}`} aria-pressed={selected} onClick={() => void selectUser(user)} className={`flex h-9 items-center rounded-md px-2.5 text-left text-xs font-medium whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-50 ${selected ? 'bg-[#fff8ed] text-[#975a16] ring-1 ring-[#e4c08a]' : 'bg-white/80 text-[#40525b] hover:bg-white'}`}>
                    {roleName}
                  </button>
                })}
              </div>
            </>}
          </section>}
        {!loading && !error && visibleOtherUsers.length > 0 && <section className={actualIdentityVisible || visibleOwnRoles.length > 0 ? 'mt-2.5' : undefined}>
            <p className="px-2 pb-1 text-[11px] font-medium text-[#6d7c76]">预览其他人</p>
            <div className="flex flex-col gap-0.5">
              {visibleOtherUsers.map((user) => {
                const selected = previewUser?.unionId === user.unionId && !previewUser.previewRoleCode
                return <button type="button" disabled={selecting || !user.isActive} key={user.unionId} onClick={() => void selectUser(user)} className={`flex w-full items-center gap-2.5 rounded-md px-2 py-2 text-left disabled:cursor-not-allowed disabled:opacity-50 ${selected ? 'bg-[#fff8ed] text-[#975a16]' : 'text-[#40525b] hover:bg-[#f4f6f2]'}`}>
                  <PersonAvatar person={{ unionId: user.unionId, name: user.name, avatarUrl: user.avatarUrl }} size="sm" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{user.name}</span>
                    <span className="mt-0.5 block truncate text-[11px] text-[#89969a]">{user.roles.map((role) => role.name).join('、') || '未分配角色'}</span>
                  </span>
                  {selected && <Check size={14} className="shrink-0" />}
                </button>
              })}
            </div>
          </section>}
        {!loading && !error && !hasVisibleRows && <p className="px-2 py-5 text-center text-xs text-[#607078]">没有匹配的人员或角色</p>}
        {error && <p className="mt-2 px-2 text-[11px] leading-relaxed text-[#607078]">如需预览其他人，请先切回超级管理员。</p>}
      </div>
      {previewUser && <div className="mt-3 flex items-start gap-2 border-t border-[#edf1f2] pt-3 text-[11px] leading-relaxed text-[#7b888c]">
        <ShieldCheck size={14} className="mt-0.5 shrink-0 text-[#087f68]" />
        <span>{previewUser.previewRoleCode ? '当前请求按所选本人角色执行；审计仍保留超级管理员为实际操作者。' : '当前仍以超级管理员登录；其他用户仅可查看权限预览，不能替其执行写入。'}</span>
      </div>}
    </div>}
  </div>
}
