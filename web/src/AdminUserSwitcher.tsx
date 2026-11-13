import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Eye } from 'lucide-react'
import { IdentitySwitcherPanel, type IdentityCurrentUser } from './IdentitySwitcherPanel'
import { requestJson } from './apiClient'
import { readableApiError } from './errorMessages'
import {
  filterOtherPreviewUsers,
  filterOwnRolePreviews,
  ownRolePreviewsFor,
  permissionSummaryLabels,
  selectedPermissionItems,
  type AdminPreviewUser,
} from './adminUserSwitcherModel'

export type { AdminPreviewUser }

export function AdminUserSwitcher({ currentUser, previewUser, onSelect }: {
  currentUser: IdentityCurrentUser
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
  const panelRef = useRef<HTMLDivElement>(null)
  const usersControllerRef = useRef<AbortController | null>(null)
  const usersRequestVersionRef = useRef(0)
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
    if (open && canLoadOtherUsers) void loadUsers()
    if (!open) setQuery('')
  }, [canLoadOtherUsers, loadUsers, open])

  useEffect(() => {
    if (!open) return
    const handlePointerDown = (event: PointerEvent) => {
      if (!selecting && !rootRef.current?.contains(event.target as Node) && !panelRef.current?.contains(event.target as Node)) setOpen(false)
    }
    window.addEventListener('pointerdown', handlePointerDown)
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown)
    }
  }, [open, selecting])

  const ownRolePreviews = useMemo(() => ownRolePreviewsFor(currentUser), [currentUser])
  const visibleOwnRoles = useMemo(() => filterOwnRolePreviews(ownRolePreviews, query, currentUser.name), [currentUser.name, ownRolePreviews, query])
  const visibleOtherUsers = useMemo(() => filterOtherPreviewUsers(users, query, currentUser.unionId), [currentUser.unionId, query, users])
  const permissionLabels = permissionSummaryLabels(selectedPermissionItems(previewUser).filter((item) => item.actionKey !== 'workspace.access'))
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

  return <div ref={rootRef} className="relative min-w-0">
    <button type="button" onClick={() => setOpen((value) => !value)} aria-label={switcherLabel} title={switcherLabel} aria-haspopup="dialog" aria-expanded={open}
      className={`inline-flex size-10 items-center justify-center gap-2 rounded-md border text-sm font-medium transition sm:h-9 sm:w-auto sm:max-w-48 sm:px-3 ${previewUser ? 'border-[#d59b58] bg-[#fff8ed] text-[#975a16]' : 'border-[#dce5e6] bg-white text-[#40525b] hover:border-[#8fbcb0]'}`}>
      <Eye size={15} aria-hidden="true" /><span className="hidden min-w-0 truncate sm:inline">{switcherLabel}</span>
    </button>
    {open && <IdentitySwitcherPanel
      anchorRef={rootRef} panelRef={panelRef}
      currentUser={currentUser} previewUser={previewUser} query={query} onQuery={setQuery}
      loading={loading} error={error} selectionError={selectionError} selecting={selecting}
      ownRoles={visibleOwnRoles} otherUsers={visibleOtherUsers} permissionLabels={permissionLabels}
      canLoadOtherUsers={canLoadOtherUsers} onReload={() => void loadUsers()}
      onSelect={(user) => void selectUser(user)} onClose={() => { if (!selecting) setOpen(false) }}
    />}
  </div>
}
