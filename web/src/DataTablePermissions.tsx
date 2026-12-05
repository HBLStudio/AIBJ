import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { ShieldCheck, X } from 'lucide-react'
import { requestJson } from './apiClient'
import { readableApiError } from './errorMessages'
import { PersonBadge } from './PersonBadge'
import { referenceTableDisplayName } from '../../shared/reference-config'

type Person = { unionId: string; name: string; avatarUrl: string | null; isActive: boolean; authorizationBlocked?: boolean }
type Members = { readers: Person[]; editors: Person[]; managers: Person[] }
type Group = 'read' | 'edit'

export function DataTablePermissions({ category, canManage, onChanged }: { category: string; canManage: boolean; onChanged: () => void }) {
  const [open, setOpen] = useState(false)
  return canManage ? <>
    <button type="button" onClick={() => setOpen(true)} className="inline-flex h-9 shrink-0 items-center gap-2 rounded-md border border-[#dce5e6] bg-white px-3 text-sm text-[#40525b] hover:bg-[#f7faf9]"><ShieldCheck size={15} />权限配置</button>
    {open && <PermissionDialog key={category} category={category} onClose={() => setOpen(false)} onChanged={onChanged} />}
  </> : null
}

function PermissionDialog({ category, onClose, onChanged }: { category: string; onClose: () => void; onChanged: () => void }) {
  const [members, setMembers] = useState<Members | null>(null)
  const [group, setGroup] = useState<Group>('read')
  const [query, setQuery] = useState('')
  const [people, setPeople] = useState<Person[]>([])
  const [searching, setSearching] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [revision, setRevision] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const dialogRef = useRef<HTMLElement>(null)
  const mounted = useRef(true)
  const endpoint = `/api/data/tables/${encodeURIComponent(category)}/permissions`
  useEffect(() => {
    mounted.current = true
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    inputRef.current?.focus()
    return () => { mounted.current = false; if (previous?.isConnected) previous.focus() }
  }, [])
  useEffect(() => {
    const controller = new AbortController()
    void requestJson<Members>(endpoint, { signal: controller.signal }).then(setMembers).catch((reason) => {
      if (!controller.signal.aborted) setError(readableApiError(reason, '权限名单加载失败，请重试。'))
    })
    return () => controller.abort()
  }, [endpoint, revision])
  useEffect(() => {
    const controller = new AbortController()
    setPeople([])
    setSearching(Boolean(query.trim()))
    if (!query.trim()) return () => controller.abort()
    const timer = window.setTimeout(() => {
      void requestJson<{ users: Person[] }>(`/api/data/permission-people?q=${encodeURIComponent(query.trim())}&category=${encodeURIComponent(category)}`, { signal: controller.signal })
        .then((payload) => setPeople(payload.users))
        .catch((reason) => { if (!controller.signal.aborted) setError(readableApiError(reason, '人员搜索失败，请重试。')) })
        .finally(() => { if (!controller.signal.aborted) setSearching(false) })
    }, 280)
    return () => { controller.abort(); window.clearTimeout(timer) }
  }, [query, category])
  const selected = members ? (group === 'read' ? members.readers : members.editors) : []
  const candidates = people.filter((person) => !selected.some((item) => item.unionId === person.unionId))
  const change = async (person: Person, enabled: boolean) => {
    if (busy) return
    setBusy(true)
    setError(null)
    let saved = false
    try {
      await requestJson(endpoint, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ unionId: person.unionId, permission: group, enabled }) })
      saved = true
      onChanged()
      const next = await requestJson<Members>(endpoint)
      if (mounted.current) setMembers(next)
    } catch (reason) {
      if (mounted.current) setError(readableApiError(reason, saved ? '权限已保存，名单刷新失败，请重试刷新。' : '权限保存失败，请重试。'))
    } finally { if (mounted.current) setBusy(false) }
  }
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === 'Escape' && !busy) { event.stopPropagation(); onClose() }
    if (event.key !== 'Tab') return
    const items = [...(dialogRef.current?.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled])') ?? [])].filter((item) => item.getClientRects().length)
    const first = items[0], last = items.at(-1)
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
  }
  return createPortal(<div className="ui-overlay fixed inset-0 z-[120] grid place-items-center p-4" onClick={(event) => { if (event.target === event.currentTarget && !busy) onClose() }}>
    <section ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="table-permission-title" onKeyDown={onKeyDown} className="ui-dialog flex max-h-[85vh] w-full max-w-xl flex-col rounded-xl bg-white p-5 shadow-xl">
      <header className="mb-3 flex items-center justify-between gap-3">
        <h2 id="table-permission-title" className="font-semibold">{referenceTableDisplayName(category)} · 权限配置</h2>
        <button type="button" aria-label="关闭权限配置" disabled={busy} onClick={onClose}><X size={18} /></button>
      </header>
      <p className="mb-3 text-sm leading-5 text-[#607078]">可编辑自动包含阅读。{category === '供应商花名册' ? '符合本表身份要求的管理者可阅读本表' : '管理者始终可读所有表'}，只有加入本表可编辑名单后才能修改数据。</p>
      {category === '供应商花名册' && <p className="mb-3 text-sm leading-5 text-[#a94a36]">具有业务员身份且没有有效超级管理员身份的账号不能获得本表权限，已有授权不再生效。超级管理员沿用本表授权；模拟业务员时不可查看。</p>}
      <div className="mb-3 flex gap-2" role="tablist" aria-label="权限组">
        {(['read', 'edit'] as const).map((key) => <button key={key} type="button" role="tab" aria-selected={key === group} disabled={busy} onClick={() => setGroup(key)} className={`rounded-md px-3 py-2 text-sm ${key === group ? 'bg-[#eaf5ef] font-medium text-[#087f68]' : 'text-[#607078]'}`}>{key === 'read' ? '可阅读' : '可编辑'}（{members ? (key === 'read' ? members.readers : members.editors).length : '…'}）</button>)}
      </div>
      <div className="min-h-16 overflow-y-auto rounded-md border border-[#dce5e6] px-3 py-1" aria-label={`${group === 'read' ? '可阅读' : '可编辑'}人员`}>
        {!members ? <p className="py-3 text-sm text-[#607078]">正在加载…</p> : selected.length ? selected.map((person) => <div key={person.unionId} className="flex items-center justify-between gap-3 py-2 text-sm">
          <span className="flex min-w-0 items-center gap-2"><PersonBadge person={person} />{!person.isActive && <span className="text-xs text-[#a94a36]">已离职</span>}{person.authorizationBlocked && <span className="text-xs text-[#a94a36]">业务员，授权已失效</span>}</span>
          <button type="button" disabled={busy} onClick={() => void change(person, false)} className="shrink-0 text-[#a94a36] disabled:opacity-50" aria-label={`移除${person.name}的${group === 'read' ? '阅读' : '编辑'}权限`}>移除</button>
        </div>) : <p className="py-3 text-sm text-[#607078]">暂无单独授权人员</p>}
      </div>
      {group === 'read' && <p className="mt-2 text-xs text-[#607078]">此处为单独授予的阅读权；移除后，{category === '供应商花名册' ? '如仍符合本表身份要求且有编辑权或管理权，仍可阅读。' : '如仍有编辑权或管理权，仍可阅读。'}</p>}
      <label className="mt-4 text-sm" htmlFor="permission-person-search">添加{group === 'read' ? '可阅读' : '可编辑'}人员</label>
      <input id="permission-person-search" ref={inputRef} value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索在职人员姓名" className="mt-2 rounded-md border border-[#dce5e6] px-3 py-2 text-sm outline-[#087f68]" />
      <div className="mt-2 max-h-44 shrink-0 overflow-y-auto" aria-live="polite">
        {searching ? <p className="py-2 text-sm text-[#607078]">正在搜索…</p> : candidates.map((person) => <div key={person.unionId} className="flex items-center justify-between gap-3 py-2 text-sm"><PersonBadge person={person} /><button type="button" disabled={busy || !members} onClick={() => void change(person, true)} className="text-[#087f68] disabled:opacity-50" aria-label={`添加${person.name}为${group === 'read' ? '可阅读' : '可编辑'}人员`}>添加</button></div>)}
        {!searching && query.trim() && !candidates.length && <p className="py-2 text-sm text-[#607078]">没有可添加的匹配人员</p>}
      </div>
      <footer className="mt-4 border-t border-[#e6ecec] pt-3 text-xs text-[#607078]">
        <p className="mb-2">权限管理者（固定）</p>
        <div className="flex flex-wrap gap-4">{members?.managers.map((person) => <span key={person.unionId} className="flex flex-wrap items-center gap-2"><PersonBadge person={person} size="xs" />{person.authorizationBlocked && <span className="text-[#a94a36]">业务员，本表无权限</span>}</span>)}</div>
      </footer>
      {error && <div role="alert" className="mt-3 flex items-center justify-between gap-3 text-sm text-[#a94a36]"><span>{error}</span><button type="button" disabled={busy} onClick={() => { setError(null); setRevision((value) => value + 1) }} className="shrink-0">刷新名单</button></div>}
    </section>
  </div>, document.body)
}
