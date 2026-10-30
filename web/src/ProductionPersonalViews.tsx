import { useCallback, useEffect, useRef, useState, type MouseEvent } from 'react'
import { ArrowDown, ArrowUp, Check, Copy, GripVertical, MoreHorizontal, Plus, Star, Trash2 } from 'lucide-react'
import { ApiError, requestJson, requestJsonWithIdempotency } from './apiClient'
import { normalizeProductionView, parseProductionSavedViews, productionRolePreset, productionSavedViewsKey, type ProductionSavedView, type ProductionViewState } from './productionSavedViews'

const endpoint = '/api/production-workspace/personal-views'
type ViewResponse = { views: ProductionSavedView[] }
const errorText = (reason: unknown) => {
  if (!(reason instanceof ApiError)) return '个人视图同步失败，请检查网络后重试。'
  if (reason.status === 401) return '登录状态已失效，请刷新后重试。'
  if (reason.code === 'production_personal_view_duplicate_name') return '视图名称已存在，请换一个名称。'
  if (reason.code === 'production_personal_view_limit') return '个人视图最多 20 个，请先删除不再使用的视图。'
  return '个人视图同步失败，请检查网络后重试。'
}

export function ProductionPersonalViews({ unionId, roleCodes, current, hasUnsaved, onApply, onPublicSelect, onActiveChange, shouldApplyDefault }: {
  unionId?: string | null; roleCodes: string[]; current: ProductionViewState; hasUnsaved: boolean
  onApply: (state: ProductionViewState) => void; onPublicSelect: () => void; onActiveChange: (id: string | null) => void; shouldApplyDefault: boolean
}) {
  const cacheKey = productionSavedViewsKey(unionId)
  const [views, setViews] = useState<ProductionSavedView[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [openId, setOpenId] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  const [draft, setDraft] = useState(current)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [panelLeft, setPanelLeft] = useState(0)
  const dragged = useRef<string | null>(null)
  const interacted = useRef(false)
  const defaultApplied = useRef(false)
  const root = useRef<HTMLDivElement>(null)
  const applyRef = useRef(onApply)
  const dirtyRef = useRef(hasUnsaved)
  applyRef.current = onApply; dirtyRef.current = hasUnsaved

  const cache = useCallback((items: ProductionSavedView[]) => { try { localStorage.setItem(cacheKey, JSON.stringify(items)) } catch { /* cache is optional */ } }, [cacheKey])
  const setList = useCallback((items: ProductionSavedView[]) => {
    const sorted = [...items].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
    setViews(sorted); cache(sorted)
  }, [cache])
  const fetchList = useCallback(async () => {
    const response = await requestJson<ViewResponse>(endpoint)
    return parseProductionSavedViews(JSON.stringify(response.views ?? []))
  }, [])

  useEffect(() => {
    let alive = true
    defaultApplied.current = false; interacted.current = false
    setSelectedId(null); setOpenId(null); setCreating(false); setError(''); setMessage(''); setLoading(true)
    try { setViews(parseProductionSavedViews(localStorage.getItem(cacheKey))) } catch { setViews([]) }
    void (async () => {
      try {
        let items = await fetchList()
        if (!items.length) {
          let cached: ProductionSavedView[] = []
          try { cached = parseProductionSavedViews(localStorage.getItem(cacheKey)) } catch { /* optional migration source */ }
          if (cached.length) {
            try {
              const migrated = await requestJsonWithIdempotency<ViewResponse>(endpoint + '/import', {
                method: 'POST', headers: { 'content-type': 'application/json', 'Idempotency-Key': 'production-views-import-' + (unionId || 'account') },
                body: JSON.stringify({ views: cached.map((item, index) => ({ ...item, sortOrder: index, isDefault: item.isDefault === true })) }),
              })
              items = parseProductionSavedViews(JSON.stringify(migrated.views ?? []))
            } catch { items = await fetchList() }
          }
        }
        if (!alive) return
        setList(items)
        const defaultView = items.find((item) => item.isDefault)
        if (shouldApplyDefault && defaultView && !defaultApplied.current && !interacted.current && !dirtyRef.current) {
          defaultApplied.current = true; setSelectedId(defaultView.id); onActiveChange(defaultView.id); applyRef.current(normalizeProductionView(defaultView.state))
        }
      } catch (reason) { if (alive) setError(errorText(reason)) }
      finally { if (alive) setLoading(false) }
    })()
    return () => { alive = false }
  }, [cacheKey, shouldApplyDefault, unionId, onActiveChange, fetchList, setList])

  useEffect(() => {
    if (!creating && !openId) return
    const close = (event: PointerEvent) => { if (event.target instanceof Node && !root.current?.contains(event.target)) { setCreating(false); setOpenId(null); setConfirmDelete(false) } }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { setCreating(false); setOpenId(null); setConfirmDelete(false) } }
    document.addEventListener('pointerdown', close); document.addEventListener('keydown', escape)
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', escape) }
  }, [creating, openId])

  const create = async () => {
    const label = name.trim()
    if (!label) return setError('请先填写视图名称。')
    if (views.some((item) => item.name.toLocaleLowerCase() === label.toLocaleLowerCase())) return setError('视图名称已存在，请换一个名称。')
    if (views.length >= 20) return setError('个人视图最多 20 个，请先删除不再使用的视图。')
    setBusy(true); setError('')
    const id = crypto.randomUUID()
    try {
      const response = await requestJsonWithIdempotency<{ view: ProductionSavedView }>(endpoint, { method: 'POST', headers: { 'content-type': 'application/json', 'Idempotency-Key': 'production-view-' + id }, body: JSON.stringify({ id, name: label, state: normalizeProductionView(draft) }) })
      setList([...views, response.view]); setName(''); setCreating(false); setMessage('已创建「' + label + '」')
    } catch (reason) { setError(errorText(reason)) } finally { setBusy(false) }
  }
  const update = async (id: string, changes: { name?: string; state?: ProductionViewState; isDefault?: boolean }) => {
    setBusy(true); setError('')
    try {
      const response = await requestJson<{ view: ProductionSavedView }>(endpoint + '/' + encodeURIComponent(id), { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(changes) })
      setList(views.map((item) => ({ ...item, ...(changes.isDefault ? { isDefault: false } : {}), ...(item.id === id ? response.view : {}) })))
      setMessage(changes.isDefault ? '已设为默认视图' : '个人视图已更新'); return true
    } catch (reason) { setError(errorText(reason)); return false } finally { setBusy(false) }
  }
  const remove = async (item: ProductionSavedView) => {
    setBusy(true); setError('')
    try {
      const response = await requestJson<ViewResponse>(endpoint + '/' + encodeURIComponent(item.id), { method: 'DELETE' })
      setList(parseProductionSavedViews(JSON.stringify(response.views ?? [])))
      if (selectedId === item.id) { setSelectedId(null); onActiveChange(null); onPublicSelect() }
      setOpenId(null); setConfirmDelete(false); setMessage('已删除「' + item.name + '」')
    } catch (reason) { setError(errorText(reason)) } finally { setBusy(false) }
  }
  const reorder = async (fromId: string, toId: string) => {
    if (!fromId || fromId === toId || busy) return
    const ordered = [...views], from = ordered.findIndex((item) => item.id === fromId), to = ordered.findIndex((item) => item.id === toId)
    if (from < 0 || to < 0) return
    ordered.splice(to, 0, ...ordered.splice(from, 1))
    setList(ordered.map((item, index) => ({ ...item, sortOrder: index })))
    try { setList(parseProductionSavedViews(JSON.stringify((await requestJson<ViewResponse>(endpoint + '/order', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ids: ordered.map((item) => item.id) }) })).views ?? []))) }
    catch (reason) { setError(errorText(reason)); try { setList(await fetchList()) } catch { /* preserve order until retry */ } }
  }
  const selected = views.find((item) => item.id === selectedId)
  const presets = roleCodes.includes('order_follower') && !roleCodes.includes('sales')
    ? [{ role: 'order_follower' as const, label: '跟单常用' }, { role: 'sales' as const, label: '业务常用' }]
    : [{ role: 'sales' as const, label: '业务常用' }, { role: 'order_follower' as const, label: '跟单常用' }]
  const placePanel = (event: MouseEvent<HTMLButtonElement>) => {
    const bounds = root.current?.getBoundingClientRect()
    if (!bounds) return
    const width = Math.min(360, window.innerWidth - 32)
    const left = Math.max(16, Math.min(event.currentTarget.getBoundingClientRect().left, window.innerWidth - width - 16))
    setPanelLeft(left - bounds.left)
  }

  return <div ref={root} className="relative flex min-w-0 flex-1 items-center gap-2">
    <span role="separator" aria-orientation="vertical" className="mx-1 h-6 shrink-0 border-l border-border-strong" />
    <div role="group" aria-label="个人视图" className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto py-0.5">
      {views.map((item) => <button key={item.id} type="button" draggable={!busy} data-personal-view={item.id} aria-pressed={selectedId === item.id} title={item.isDefault ? item.name + '（默认视图）' : item.name}
        onDragStart={(event) => { dragged.current = item.id; event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', item.id) }} onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => { event.preventDefault(); const id = dragged.current || event.dataTransfer.getData('text/plain'); dragged.current = null; void reorder(id, item.id) }} onDragEnd={() => { dragged.current = null }}
        onClick={() => { interacted.current = true; if (hasUnsaved) return setError('请先保存或取消未保存的修改，再切换视图。'); setSelectedId(item.id); onActiveChange(item.id); setOpenId(null); onApply(normalizeProductionView(item.state)); setError(''); setMessage('已打开「' + item.name + '」') }}
        className={'inline-flex h-9 shrink-0 items-center gap-1.5 rounded-control px-3 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 ' + (selectedId === item.id ? 'bg-emerald-50 font-medium text-emerald-800 ring-1 ring-emerald-600/30' : 'text-emerald-800 hover:bg-emerald-50')}>
        <GripVertical size={13} className="text-emerald-700/50" aria-hidden="true" /><span className="max-w-40 truncate">{item.name}</span>{item.isDefault && <Star size={13} className="fill-emerald-600 text-emerald-600" aria-label="默认视图" />}
      </button>)}
      {loading && !views.length && <span role="status" className="px-2 text-xs text-muted">正在同步个人视图…</span>}
      <button type="button" aria-label="创建个人视图" title="创建个人视图" onClick={(event) => { placePanel(event); interacted.current = true; setName(''); setDraft(normalizeProductionView(current)); setCreating(!creating); setOpenId(null); setError('') }} className="inline-flex h-9 shrink-0 items-center gap-1 rounded-control border border-dashed border-emerald-600/40 px-3 text-sm text-emerald-700 hover:bg-emerald-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"><Plus size={15} />新建视图</button>
    </div>
    {selected && <button type="button" aria-label="管理当前个人视图" title="管理个人视图" onClick={(event) => { placePanel(event); interacted.current = true; setOpenId(openId === selected.id ? null : selected.id); setCreating(false); setName(''); setConfirmDelete(false) }} className="grid size-9 shrink-0 place-items-center rounded-control text-muted hover:bg-surface-muted"><MoreHorizontal size={17} /></button>}
    {(creating || openId) && <section role="dialog" aria-label={creating ? '创建个人视图' : '管理个人视图'} style={{ left: panelLeft }} className="ui-menu absolute top-[calc(100%+8px)] z-40 w-[min(360px,calc(100vw-32px))] space-y-3 rounded-panel border border-border bg-surface p-3 shadow-xl">
      {error && <p role="alert" className="rounded-control bg-danger-surface px-2.5 py-2 text-xs text-danger">{error}</p>}
      {creating ? <>
        <div><h3 className="text-sm font-semibold text-ink-strong">创建个人视图</h3><p className="mt-1 text-xs text-muted">保存列、冻结、列宽、筛选、排序和分页偏好，不包含业务数据。</p></div>
        <label className="block text-xs text-muted">名称<input autoFocus maxLength={40} value={name} onChange={(event) => setName(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) void create() }} className="mt-1 h-9 w-full rounded-control border border-border px-2 text-sm text-ink-strong" /></label>
        <div className="flex flex-wrap gap-1.5">{presets.map((preset) => <button key={preset.role} type="button" onClick={() => { setDraft(productionRolePreset(preset.role)); if (!name.trim()) setName(preset.label) }} className="rounded-control bg-surface-muted px-2 py-1.5 text-xs hover:bg-emerald-50">{preset.label}模板</button>)}<button type="button" onClick={() => { setDraft(productionRolePreset('all')); if (!name.trim()) setName('全部字段') }} className="rounded-control bg-surface-muted px-2 py-1.5 text-xs hover:bg-emerald-50">全部字段</button></div>
        <div className="flex justify-end gap-2"><button type="button" onClick={() => setCreating(false)} className="rounded-control px-3 py-2 text-sm text-muted">取消</button><button type="button" disabled={busy} onClick={() => void create()} className="inline-flex items-center gap-1 rounded-control bg-emerald-700 px-3 py-2 text-sm text-white disabled:opacity-50"><Check size={15} />创建视图</button></div>
      </> : selected ? <>
        <div><h3 className="truncate text-sm font-semibold text-ink-strong">{selected.name}</h3><p className="mt-1 text-xs text-muted">可拖动视图标签排序，也可用方向键按钮调整顺序。</p></div>
        <label className="block text-xs text-muted">重命名<input autoFocus maxLength={40} value={name} onChange={(event) => setName(event.target.value)} placeholder={selected.name} className="mt-1 h-9 w-full rounded-control border border-border px-2 text-sm text-ink-strong" /></label>
        <div className="grid grid-cols-2 gap-2">
          <button type="button" disabled={busy} onClick={() => { const label = name.trim(); if (!label) return setError('请输入新的视图名称。'); if (views.some((item) => item.id !== selected.id && item.name.toLocaleLowerCase() === label.toLocaleLowerCase())) return setError('视图名称已存在。'); void update(selected.id, { name: label }).then((ok) => { if (ok) setName('') }) }} className="rounded-control border border-border px-2 py-2 text-xs hover:bg-surface-muted">保存名称</button>
          <button type="button" disabled={busy || hasUnsaved} title={hasUnsaved ? '请先处理未保存修改' : '将当前配置保存到此视图'} onClick={() => void update(selected.id, { state: normalizeProductionView(current) })} className="rounded-control border border-border px-2 py-2 text-xs hover:bg-surface-muted disabled:opacity-50">用当前配置更新</button>
          <button type="button" disabled={busy} onClick={() => void update(selected.id, { isDefault: !selected.isDefault })} className="inline-flex items-center justify-center gap-1 rounded-control border border-border px-2 py-2 text-xs hover:bg-surface-muted disabled:opacity-50"><Star size={14} />{selected.isDefault ? '取消默认' : '设为默认'}</button>
          <button type="button" disabled={busy || views.length >= 20} onClick={() => { setDraft(normalizeProductionView(selected.state)); setName((selected.name + ' 副本').slice(0, 40)); setCreating(true); setOpenId(null); setError('') }} className="inline-flex items-center justify-center gap-1 rounded-control border border-border px-2 py-2 text-xs hover:bg-surface-muted disabled:opacity-50"><Copy size={14} />复制视图</button>
        </div>
        <div className="flex justify-between"><div className="flex gap-1"><button type="button" aria-label="上移视图" disabled={views[0]?.id === selected.id || busy} onClick={() => { const index = views.findIndex((item) => item.id === selected.id); if (index > 0) void reorder(selected.id, views[index - 1].id) }} className="grid size-8 place-items-center rounded text-muted hover:bg-surface-muted disabled:opacity-40"><ArrowUp size={15} /></button><button type="button" aria-label="下移视图" disabled={views.at(-1)?.id === selected.id || busy} onClick={() => { const index = views.findIndex((item) => item.id === selected.id); if (index < views.length - 1) void reorder(selected.id, views[index + 1].id) }} className="grid size-8 place-items-center rounded text-muted hover:bg-surface-muted disabled:opacity-40"><ArrowDown size={15} /></button></div>
          {!confirmDelete ? <button type="button" onClick={() => setConfirmDelete(true)} className="inline-flex items-center gap-1 rounded-control px-2 py-1.5 text-xs text-danger hover:bg-danger-surface"><Trash2 size={14} />删除视图</button> : <span className="flex items-center gap-2 text-xs"><span>确定删除？</span><button type="button" onClick={() => void remove(selected)} className="font-medium text-danger">确认</button><button type="button" onClick={() => setConfirmDelete(false)} className="text-muted">取消</button></span>}</div>
      </> : null}
    </section>}
    {error && !creating && !openId && <span role="alert" className="max-w-56 truncate text-xs text-danger" title={error}>{error}</span>}
    {message && <span className="sr-only" role="status">{message}</span>}
    {busy && <span className="sr-only" role="status">正在同步视图…</span>}
  </div>
}
