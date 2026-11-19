import { useCallback, useEffect, useRef, useState, type MouseEvent } from 'react'
import { Check, Copy, GripVertical, MoreHorizontal, Pencil, Plus, SlidersHorizontal, Star, Trash2 } from 'lucide-react'
import { ApiError, requestJson, requestJsonWithIdempotency } from './apiClient'
import { normalizeProductionView, parseProductionSavedViews, productionRolePreset, productionSavedViewsKey, productionViewStateKey, type ProductionSavedView, type ProductionViewState } from './productionSavedViews'
import { ProductionViewRenameInput } from './ProductionViewRenameInput'
import { ConfirmDialog } from './ConfirmDialog'
import { productionPublicViewBaseline } from './productionPublicColumns'

const endpoint = '/api/production-workspace/personal-views'
type ViewResponse = { views: ProductionSavedView[] }
const errorText = (reason: unknown) => {
  if (!(reason instanceof ApiError)) return '个人视图同步失败，请检查网络后重试。'
  if (reason.status === 401) return '登录状态已失效，请刷新后重试。'
  if (reason.code === 'production_personal_view_duplicate_name') return '视图名称已存在，请换一个名称。'
  if (reason.code === 'production_personal_view_limit') return '个人视图最多 20 个，请先删除不再使用的视图。'
  return '个人视图同步失败，请检查网络后重试。'
}

export function ProductionPersonalViews({ unionId, roleCodes, current, hasUnsaved, selectedId, onApply, onRequestChange, onPublicSelect, onActiveChange, shouldApplyDefault }: {
  unionId?: string | null; roleCodes: string[]; current: ProductionViewState; hasUnsaved: boolean
  selectedId: string | null
  onRequestChange?: (run: () => void) => void
  onApply: (state: ProductionViewState) => void; onPublicSelect: () => void; onActiveChange: (id: string | null) => void; shouldApplyDefault: boolean
}) {
  const cacheKey = productionSavedViewsKey(unionId)
  const [views, setViews] = useState<ProductionSavedView[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [openId, setOpenId] = useState<string | null>(null)
  const [renameId, setRenameId] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  const [draft, setDraft] = useState(current)
  const [openAfterCreate, setOpenAfterCreate] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState<ProductionSavedView | null>(null)
  const [panelLeft, setPanelLeft] = useState(0)
  const dragged = useRef<string | null>(null)
  const interacted = useRef(false)
  const defaultApplied = useRef(false)
  const root = useRef<HTMLDivElement>(null)
  const applyRef = useRef(onApply)
  const currentRef = useRef(current)
  const dirtyRef = useRef(hasUnsaved)
  const initialSelection = useRef({ key: cacheKey, id: selectedId })
  const publicSelectRef = useRef(onPublicSelect)
  const mutationPending = useRef(false)
  applyRef.current = onApply; currentRef.current = current; dirtyRef.current = hasUnsaved; publicSelectRef.current = onPublicSelect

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
    onActiveChange(initialSelection.current.key === cacheKey ? initialSelection.current.id : null); setOpenId(null); setRenameId(null); setCreating(false); setError(''); setMessage(''); setLoading(true)
    try { setViews(parseProductionSavedViews(localStorage.getItem(cacheKey))) } catch { setViews([]) }
    void (async () => {
      try {
        const items = await fetchList()
        if (!alive) return
        setList(items)
        const restoredId = initialSelection.current.key === cacheKey ? initialSelection.current.id : null
        if (restoredId && !items.some((item) => item.id === restoredId)) {
          onActiveChange(null); publicSelectRef.current()
        }
        const defaultView = items.find((item) => item.isDefault)
        if (shouldApplyDefault && defaultView && !defaultApplied.current && !interacted.current && !dirtyRef.current) {
          defaultApplied.current = true; onActiveChange(defaultView.id); applyRef.current(normalizeProductionView(defaultView.state))
        }
      } catch (reason) { if (alive) setError(errorText(reason)) }
      finally { if (alive) setLoading(false) }
    })()
    return () => { alive = false }
  }, [cacheKey, shouldApplyDefault, unionId, onActiveChange, fetchList, setList])

  useEffect(() => {
    if (!creating && !openId) return
    const close = (event: PointerEvent) => { if (event.target instanceof Node && !root.current?.contains(event.target)) { setCreating(false); setOpenId(null); setConfirmDelete(null) } }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { setCreating(false); setOpenId(null); setConfirmDelete(null) } }
    document.addEventListener('pointerdown', close); document.addEventListener('keydown', escape)
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', escape) }
  }, [creating, openId])

  const create = async () => {
    if (mutationPending.current) return
    const label = name.trim()
    if (!label) return setError('请先填写视图名称。')
    if (views.some((item) => item.name.toLocaleLowerCase() === label.toLocaleLowerCase())) return setError('视图名称已存在，请换一个名称。')
    if (views.length >= 20) return setError('个人视图最多 20 个，请先删除不再使用的视图。')
    mutationPending.current = true; setBusy(true); setError('')
    const id = crypto.randomUUID()
    try {
      const response = await requestJsonWithIdempotency<{ view: ProductionSavedView }>(endpoint, { method: 'POST', headers: { 'content-type': 'application/json', 'Idempotency-Key': 'production-view-' + id }, body: JSON.stringify({ id, name: label, state: normalizeProductionView(draft) }) })
      setList([...views, response.view]); setName(''); setCreating(false); setMessage('已创建「' + label + '」')
      const apply = () => { onActiveChange(response.view.id); applyRef.current(normalizeProductionView(response.view.state)) }
      if (openAfterCreate) { if (onRequestChange) onRequestChange(apply); else if (!dirtyRef.current) apply() }
      else if (!dirtyRef.current && productionViewStateKey(draft) === productionViewStateKey(currentRef.current)) apply()
    } catch (reason) { setError(errorText(reason)) } finally { mutationPending.current = false; setBusy(false) }
  }
  const update = async (id: string, changes: { name?: string; state?: ProductionViewState; isDefault?: boolean }) => {
    if (mutationPending.current) return false
    mutationPending.current = true; setBusy(true); setError('')
    try {
      const response = await requestJson<{ view: ProductionSavedView }>(endpoint + '/' + encodeURIComponent(id), { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(changes) })
      setList(views.map((item) => ({ ...item, ...(changes.isDefault ? { isDefault: false } : {}), ...(item.id === id ? response.view : {}) })))
      setMessage(changes.isDefault ? '已设为默认视图' : '个人视图已更新'); return true
    } catch (reason) { setError(errorText(reason)); return false } finally { mutationPending.current = false; setBusy(false) }
  }
  const remove = async (item: ProductionSavedView) => {
    if (mutationPending.current) return
    mutationPending.current = true; setBusy(true); setError('')
    try {
      const response = await requestJson<ViewResponse>(endpoint + '/' + encodeURIComponent(item.id), { method: 'DELETE' })
      setList(parseProductionSavedViews(JSON.stringify(response.views ?? [])))
      if (selectedId === item.id) { onActiveChange(null); onPublicSelect() }
      setOpenId(null); setConfirmDelete(null); setMessage('已删除「' + item.name + '」')
    } catch (reason) { setError(errorText(reason)) } finally { mutationPending.current = false; setBusy(false) }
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
  const managed = views.find((item) => item.id === openId)
  const selected = views.find((item) => item.id === selectedId)
  const baseline = selected?.state ?? productionPublicViewBaseline(current)
  const hasViewChanges = !loading && productionViewStateKey(current) !== productionViewStateKey(baseline)
  useEffect(() => {
    if (!hasViewChanges || !selectedId) return
    root.current?.querySelector<HTMLElement>('[data-personal-view-item="' + CSS.escape(selectedId) + '"] [aria-label="未保存的视图调整"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [hasViewChanges, selectedId])
  const rename = async (item: ProductionSavedView, value: string) => {
    const label = value.trim()
    if (!label) { setError('请输入视图名称。'); return false }
    if (views.some((view) => view.id !== item.id && view.name.toLocaleLowerCase() === label.toLocaleLowerCase())) { setError('视图名称已存在，请换一个名称。'); return false }
    if (label === item.name) { setError(''); return true }
    return update(item.id, { name: label })
  }
  const presets = roleCodes.includes('order_follower') && !roleCodes.includes('sales')
    ? [{ role: 'order_follower' as const, label: '跟单常用' }, { role: 'sales' as const, label: '业务常用' }]
    : [{ role: 'sales' as const, label: '业务常用' }, { role: 'order_follower' as const, label: '跟单常用' }]
  const commonPresets = [
    { role: 'sales' as const, label: '业务维护', hint: '订单资料、生产要求、跟单安排与确认图片' },
    { role: 'order_follower' as const, label: '跟单维护', hint: '供应商、跟单要求、CAD 与工费进度' },
    { role: 'handoff' as const, label: '交付核对', hint: '订单数量、下单状态、产品影像与确认结果' },
  ]
  const menuItemClass = 'flex min-h-9 w-full items-center gap-2.5 rounded-control px-2.5 py-2 text-left text-sm transition-colors hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-50'
  const placePanel = (event: MouseEvent<HTMLButtonElement>, panelWidth = 360) => {
    const bounds = root.current?.getBoundingClientRect()
    if (!bounds) return
    const width = Math.min(panelWidth, window.innerWidth - 32)
    const left = Math.max(16, Math.min(event.currentTarget.getBoundingClientRect().left, window.innerWidth - width - 16))
    setPanelLeft(left - bounds.left)
  }

  const saveNotice = hasViewChanges && <div role="group" aria-label="未保存的视图调整" className="mx-1 flex max-w-full shrink-0 flex-wrap items-center gap-x-2 gap-y-1 rounded-control bg-emerald-50 px-2.5 py-1.5 text-xs text-emerald-800">
      <span role="status" className="inline-flex min-w-0 items-center gap-1 whitespace-nowrap"><SlidersHorizontal size={14} aria-hidden="true" />视图有未保存调整</span>
      <button type="button" disabled={busy || hasUnsaved} title={hasUnsaved ? '请先保存或取消业务数据修改' : '还原本次视图调整，不修改业务数据'} onClick={() => { onApply(normalizeProductionView(baseline)); setError('') }} className="rounded px-1 py-0.5 font-medium hover:bg-emerald-100 disabled:opacity-50">清除</button>
      <button type="button" disabled={busy || hasUnsaved} title={hasUnsaved ? '请先保存或取消业务数据修改' : selected ? '保存到「' + selected.name + '」' : '另存为个人视图'} onClick={(event) => {
        if (selected) void update(selected.id, { state: normalizeProductionView(current) })
        else { placePanel(event); setDraft(normalizeProductionView(current)); setName(''); setOpenAfterCreate(false); setCreating(true); setOpenId(null); setError('') }
      }} className="rounded px-1 py-0.5 font-medium hover:bg-emerald-100 disabled:opacity-50">{busy ? '保存中…' : selected ? '保存个人视图' : '另存为视图'}</button>
      {hasUnsaved && <span className="basis-full text-muted">请先保存或取消业务数据修改</span>}
    </div>

  return <div ref={root} className="relative flex min-w-0 flex-1 flex-wrap items-center gap-2">
    <span role="separator" aria-orientation="vertical" className="mx-1 h-6 shrink-0 border-l border-border-strong" />
    <div role="group" aria-label="个人视图" className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto py-0.5">
      {views.map((item) => <div key={item.id} draggable={!busy && !renameId} data-personal-view-item={item.id}
        onDragStart={(event) => { dragged.current = item.id; event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', item.id) }} onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => { event.preventDefault(); const id = dragged.current || event.dataTransfer.getData('text/plain'); dragged.current = null; void reorder(id, item.id) }} onDragEnd={() => { dragged.current = null }}
        className={'group inline-flex min-h-9 shrink-0 items-center rounded-control text-sm transition-colors ' + (selectedId === item.id ? 'bg-emerald-50 font-medium text-emerald-800 ring-1 ring-emerald-600/30' : 'text-emerald-800 hover:bg-emerald-50')}>
        {renameId === item.id ? <ProductionViewRenameInput name={item.name} onSave={(value) => rename(item, value)} onFinish={(restoreFocus) => { setRenameId(null); setError(''); if (restoreFocus) requestAnimationFrame(() => root.current?.querySelector<HTMLButtonElement>('[data-personal-view="' + item.id + '"]')?.focus({ preventScroll: true })) }} /> : <button type="button" disabled={busy} data-personal-view={item.id} aria-pressed={selectedId === item.id} title={item.isDefault ? item.name + '（默认视图）' : item.name}
          onClick={() => { interacted.current = true; const apply = () => { onActiveChange(item.id); setOpenId(null); onApply(normalizeProductionView(item.state)); setError(''); setMessage('已打开「' + item.name + '」') }; if (onRequestChange) onRequestChange(apply); else if (!hasUnsaved) apply() }}
          className="inline-flex h-9 min-w-0 items-center gap-1.5 rounded-l-control px-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-inset">
          <span title="拖拽排序" className="inline-flex shrink-0 cursor-grab active:cursor-grabbing"><GripVertical size={13} className="text-emerald-700/50" aria-hidden="true" /></span><span className="max-w-40 truncate">{item.name}</span>{item.isDefault && <Star size={13} className="shrink-0 fill-emerald-600 text-emerald-600" aria-label="默认视图" />}
        </button>}
        <button type="button" disabled={busy} aria-label={'更多视图操作：' + item.name} title="视图操作" aria-haspopup="dialog" aria-expanded={openId === item.id}
          onClick={(event) => { placePanel(event, 248); interacted.current = true; setOpenId(openId === item.id ? null : item.id); setCreating(false); setName(item.name); setConfirmDelete(null); setError('') }}
          className="mr-1 grid size-7 shrink-0 place-items-center rounded text-emerald-800/70 hover:bg-emerald-100 hover:text-emerald-900 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus group-hover:opacity-100 group-focus-within:opacity-100">
          <MoreHorizontal size={16} aria-hidden="true" />
        </button>
        {selectedId === item.id && saveNotice}
      </div>)}
      {loading && !views.length && <span role="status" className="px-2 text-xs text-muted">正在同步个人视图…</span>}
      <button type="button" aria-label="选择常用字段模板" onClick={(event) => { placePanel(event); interacted.current = true; const preset = commonPresets[roleCodes.includes('order_follower') && !roleCodes.includes('sales') ? 1 : 0]; setDraft(productionRolePreset(preset.role)); setName(preset.label); setOpenAfterCreate(true); setCreating(true); setOpenId(null); setError('') }} className="inline-flex h-9 shrink-0 items-center gap-1 rounded-control px-2 text-sm text-emerald-700 hover:bg-emerald-50"><SlidersHorizontal size={15} />常用视图</button>
      <button type="button" aria-label="创建个人视图" title="创建个人视图" onClick={(event) => { placePanel(event); interacted.current = true; setName(''); setDraft(normalizeProductionView(current)); setOpenAfterCreate(false); setCreating(!creating); setOpenId(null); setError('') }} className="inline-flex h-9 shrink-0 items-center gap-1 rounded-control border border-dashed border-emerald-600/40 px-3 text-sm text-emerald-700 hover:bg-emerald-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"><Plus size={15} />新建视图</button>
    </div>

    {!selected && saveNotice}
    {(creating || (openId && managed)) && <section role="dialog" aria-label={creating ? '创建个人视图' : '管理个人视图：' + managed!.name} style={{ left: panelLeft }} className={'ui-menu absolute top-[calc(100%+8px)] z-40 rounded-panel border border-border bg-surface shadow-xl ' + (creating ? 'w-[min(360px,calc(100vw-32px))] space-y-3 p-3' : 'w-[min(248px,calc(100vw-32px))] p-1.5')}>
      {error && <p role="alert" className="rounded-control bg-danger-surface px-2.5 py-2 text-xs text-danger">{error}</p>}
      {creating ? <>
        <div><h3 className="text-sm font-semibold text-ink-strong">创建个人视图</h3><p className="mt-1 text-xs text-muted">保存列、冻结、列宽、筛选、排序和分页偏好，不包含业务数据。</p></div>
        <label className="block text-xs text-muted">名称<input autoFocus maxLength={40} value={name} onChange={(event) => setName(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) void create() }} className="mt-1 h-9 w-full rounded-control border border-border px-2 text-sm text-ink-strong" /></label>
        {openAfterCreate ? <div className="space-y-1.5"><p className="text-xs text-muted">选择常用起点，创建后打开。保留原布局和已有个人视图，字段仍按当前权限显示。</p>{commonPresets.map((preset) => <button key={preset.role} type="button" aria-pressed={productionViewStateKey(draft) === productionViewStateKey(productionRolePreset(preset.role))} onClick={() => { setDraft(productionRolePreset(preset.role)); setName(preset.label) }} className="block w-full rounded-control border border-border p-2 text-left text-sm aria-pressed:border-emerald-600 aria-pressed:bg-emerald-50"><span className="font-medium">{preset.label}</span><span className="mt-0.5 block text-xs text-muted">{preset.hint}</span></button>)}</div> : <div className="flex flex-wrap gap-1.5">{presets.map((preset) => <button key={preset.role} type="button" onClick={() => { setDraft(productionRolePreset(preset.role)); if (!name.trim()) setName(preset.label) }} className="rounded-control bg-surface-muted px-2 py-1.5 text-xs hover:bg-emerald-50">{preset.label}模板</button>)}<button type="button" onClick={() => { setDraft(productionRolePreset('all')); if (!name.trim()) setName('全部字段') }} className="rounded-control bg-surface-muted px-2 py-1.5 text-xs hover:bg-emerald-50">全部字段</button></div>}
        <div className="flex justify-end gap-2"><button type="button" onClick={() => setCreating(false)} className="rounded-control px-3 py-2 text-sm text-muted">取消</button><button type="button" disabled={busy} onClick={() => void create()} className="inline-flex items-center gap-1 rounded-control bg-emerald-700 px-3 py-2 text-sm text-white disabled:opacity-50"><Check size={15} />创建视图</button></div>
      </> : managed ? <>
        <div className="mb-1 border-b border-border px-2.5 py-2"><h3 title={managed.name} className="truncate text-xs font-semibold text-muted">{managed.name}</h3></div>
        <div className="space-y-0.5">
          <button type="button" disabled={busy} onClick={() => { setRenameId(managed.id); setOpenId(null); setError('') }} className={menuItemClass}><Pencil size={15} className="shrink-0 text-muted" />重命名</button>
          <button type="button" disabled={busy || views.length >= 20} onClick={(event) => { placePanel(event); setDraft(normalizeProductionView(managed.state)); setName((managed.name + ' 副本').slice(0, 40)); setOpenAfterCreate(false); setCreating(true); setOpenId(null); setError('') }} className={menuItemClass}><Copy size={15} className="shrink-0 text-muted" />复制视图</button>
          <button type="button" disabled={busy} onClick={() => void update(managed.id, { isDefault: !managed.isDefault })} className={menuItemClass}><Star size={15} className="shrink-0 text-muted" />{managed.isDefault ? '取消默认视图' : '设为默认视图'}</button>
        </div>
        <div className="mt-1 border-t border-border pt-1">
          <button type="button" disabled={busy} onClick={() => { setConfirmDelete(managed); setOpenId(null); setError('') }} className={menuItemClass + ' text-danger hover:bg-danger-surface'}><Trash2 size={15} className="shrink-0" />删除视图</button>
        </div>
      </> : null}
    </section>}
    {confirmDelete && <ConfirmDialog title="删除个人视图" message={'确认删除「' + confirmDelete.name + '」？仅删除视图配置，不会删除生产单。'}
      confirmLabel="确认删除" variant="danger" busy={busy} error={error} onCancel={() => { setConfirmDelete(null); setError('') }}
      onConfirm={() => {
        const item = confirmDelete
        if (selectedId === item.id && hasUnsaved && onRequestChange) { setConfirmDelete(null); onRequestChange(() => { setConfirmDelete(item); void remove(item) }) }
        else void remove(item)
      }} />}
    {error && !creating && !openId && !confirmDelete && <span role="alert" className="max-w-56 truncate text-xs text-danger" title={error}>{error}</span>}
    {message && <span className="sr-only" role="status">{message}</span>}
    {busy && <span className="sr-only" role="status">正在同步视图…</span>}
  </div>
}
