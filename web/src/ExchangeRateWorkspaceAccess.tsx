import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { EXCHANGE_RATE_CATEGORY } from '../../shared/exchange-rate-workspace'
import { requestJson } from './apiClient'
import { readableApiError } from './errorMessages'

type ExchangeRateAccess = {
  canManage: boolean
  canAssignManager: boolean
  managers: Array<{ unionId: string; name: string | null }>
}
type Candidate = { unionId: string; name: string }

export function useExchangeRateWorkspaceAccess(category: string | null) {
  const [access, setAccess] = useState<ExchangeRateAccess | null>(null)
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    let active = true
    setAccess(null)
    setError('')
    if (category !== EXCHANGE_RATE_CATEGORY) return
    void requestJson<ExchangeRateAccess>('/api/exchange-rates').then((next) => {
      if (active) setAccess(next)
    }).catch((reason) => { if (active) setError(readableApiError(reason, '汇率权限加载失败，请重试。')) })
    return () => { active = false }
  }, [category, revision])
  return { access, error, reload: () => setRevision((current) => current + 1) }
}

export function ExchangeRateManagerControl({ access, error, onReload }: { access: ExchangeRateAccess | null; error: string; onReload: () => void }) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [candidates, setCandidates] = useState<Candidate[]>([])
  const [saving, setSaving] = useState(false)
  const [localError, setLocalError] = useState('')
  const searchSequence = useRef(0)
  useEffect(() => {
    const sequence = ++searchSequence.current
    setCandidates([])
    if (!open || !access?.canAssignManager || query.trim().length < 2) return
    const timer = window.setTimeout(() => {
      void requestJson<{ users: Candidate[] }>(`/api/admin/users?q=${encodeURIComponent(query.trim())}&status=active&page=1&limit=20`).then((result) => {
        if (searchSequence.current === sequence) setCandidates(result.users.filter((user) => !access.managers.some((manager) => manager.unionId === user.unionId)))
      }).catch((reason) => { if (searchSequence.current === sequence) setLocalError(readableApiError(reason, '维护人员搜索失败，请重试。')) })
    }, 280)
    return () => { window.clearTimeout(timer); searchSequence.current = sequence + 1 }
  }, [open, query, access])
  useEffect(() => {
    if (!open) return
    const keydown = (event: KeyboardEvent) => { if (event.key === 'Escape' && !saving) setOpen(false) }
    document.addEventListener('keydown', keydown)
    return () => document.removeEventListener('keydown', keydown)
  }, [open, saving])
  const saveManager = async (unionId: string, enabled: boolean) => {
    if (saving || !access?.canAssignManager) return
    setSaving(true)
    setLocalError('')
    try {
      await requestJson('/api/exchange-rates/managers', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ unionId, enabled }) })
      setQuery('')
      setCandidates([])
      onReload()
    } catch (reason) { setLocalError(readableApiError(reason, '维护人更新失败，请重试。')) } finally { setSaving(false) }
  }
  return <>
    <button type="button" onClick={() => setOpen(true)} className="h-9 rounded-md border border-[#dce5e6] bg-white px-3 text-sm text-[#52645c] hover:text-[#087f68]">维护人员</button>
    {open && createPortal(<div className="ui-overlay fixed inset-0 z-[120] grid place-items-center p-4" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) setOpen(false) }}>
      <section role="dialog" aria-modal="true" aria-labelledby="exchange-rate-managers-title" className="ui-dialog w-full max-w-lg space-y-4 rounded-xl border border-border bg-white p-5 shadow-2xl">
        <header className="flex items-center justify-between"><h2 id="exchange-rate-managers-title" className="font-semibold">汇率维护人员</h2><button type="button" aria-label="关闭" disabled={saving} onClick={() => setOpen(false)}><X size={18} /></button></header>
        <p className="text-xs text-muted">每月各币种仅保存一次；人民币固定为 1。生产单按创建月份匹配并永久保存汇率快照。</p>
        {access ? <ul className="space-y-2">{access.managers.map((manager) => <li key={manager.unionId} className="flex items-center justify-between text-sm"><span>{manager.name || manager.unionId}</span>{access.canAssignManager && <button type="button" disabled={saving} onClick={() => void saveManager(manager.unionId, false)} className="text-danger disabled:opacity-50">移除 {manager.name || manager.unionId}</button>}</li>)}{!access.managers.length && <li className="text-sm text-muted">尚未指定维护人员</li>}</ul> : !error && <p role="status" className="text-sm text-muted">正在加载维护人员…</p>}
        {access?.canAssignManager && <label className="block text-sm">指定维护人员<input aria-label="搜索汇率维护人员" value={query} disabled={saving} onChange={(event) => { setLocalError(''); setQuery(event.target.value) }} placeholder="输入姓名搜索在职人员" className="mt-1 h-9 w-full rounded border border-border px-2" /></label>}
        {candidates.length > 0 && <ul className="space-y-2">{candidates.map((candidate) => <li key={candidate.unionId} className="flex items-center justify-between text-sm"><span>{candidate.name}</span><button type="button" disabled={saving} onClick={() => void saveManager(candidate.unionId, true)} className="text-brand disabled:opacity-50">添加 {candidate.name}</button></li>)}</ul>}
        {(error || localError) && <div role="alert" className="text-sm text-danger">{localError || error}{error && <button type="button" onClick={onReload} className="ml-2 text-brand">重试</button>}</div>}
      </section>
    </div>, document.body)}
  </>
}
