import { Check, Copy, GripVertical, LayoutGrid, MoreHorizontal, Pencil, Plus, SlidersHorizontal, Star, Table2, Trash2 } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { DataWorkspaceNamedView, DataWorkspaceViewKind } from './dataWorkspaceViewStore'
import { popupMenuPosition } from './popupMenuPosition'
import { ProductionViewRenameInput } from './ProductionViewRenameInput'
import { DataWorkspaceViewDeleteConfirm } from './DataWorkspaceViewDeleteConfirm'

type Props = {
  views: DataWorkspaceNamedView[]; activeViewId: string; canEdit: boolean; busy: boolean; loading: boolean; hasChanges: boolean; savedMessage: string | null; syncError: string | null
  onSelect: (id: string) => void; onAdd: (name: string, kind: DataWorkspaceViewKind) => Promise<boolean>
  onRename: (id: string, name: string) => Promise<boolean>; onDuplicate: (id: string) => Promise<boolean>
  onDelete: (id: string) => Promise<boolean>; onKindChange: (id: string, kind: DataWorkspaceViewKind) => Promise<boolean>
  onDefault: (id: string) => Promise<boolean>; onReorder: (from: string, to: string) => Promise<boolean>
  onSave: () => Promise<boolean>; onRestore: () => void
}
export function DataWorkspaceViews(props: Props) {
  const { views, activeViewId, canEdit, busy, loading, hasChanges, savedMessage, onSelect, onAdd, onRename, onDuplicate, onDelete, onKindChange, onDefault, onReorder, onSave, onRestore } = props
  const [menuId, setMenuId] = useState<string | null>(null)
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  const [kind, setKind] = useState<DataWorkspaceViewKind>('table')
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)
  const [switchTo, setSwitchTo] = useState<string | null>(null)
  const [menuPos, setMenuPos] = useState<ReturnType<typeof popupMenuPosition> | null>(null)
  const menu = useRef<HTMLDivElement>(null), trigger = useRef<HTMLButtonElement | null>(null), dragged = useRef<string | null>(null)
  const opened = creating || !!menuId || !!switchTo
  const close = () => { setCreating(false); setMenuId(null); setSwitchTo(null) }
  const width = creating || switchTo ? 340 : 240
  useLayoutEffect(() => {
    if (!opened || !trigger.current) { setMenuPos(null); return }
    setMenuPos(popupMenuPosition(trigger.current.getBoundingClientRect(), { width: window.innerWidth, height: window.innerHeight }, { menuWidth: Math.min(width, window.innerWidth - 32), preferredHeight: 360 }))
  }, [opened, menuId, creating, switchTo, width])
  useEffect(() => {
    if (!opened) return
    const outside = (event: PointerEvent) => {
      const target = event.target
      if (!(target instanceof Node) || menu.current?.contains(target) || (target instanceof Element && target.closest('[data-view-popup-trigger]'))) return
      if (!busy) close()
    }
    const keydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) { event.preventDefault(); close(); trigger.current?.focus() }
      if (event.key === 'Tab' && menu.current) {
        const focusable = [...menu.current.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), select:not([disabled])')]
        const first = focusable[0], last = focusable.at(-1)
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
      }
    }
    const dismiss = () => { if (!busy) close() }
    document.addEventListener('pointerdown', outside, true); document.addEventListener('keydown', keydown)
    window.addEventListener('resize', dismiss)
    return () => { document.removeEventListener('pointerdown', outside, true); document.removeEventListener('keydown', keydown); window.removeEventListener('resize', dismiss) }
  }, [opened, busy])
  useEffect(() => { if (opened && menuPos) menu.current?.querySelector<HTMLElement>('input,button:not([disabled])')?.focus() }, [opened, menuPos])
  const managed = views.find((item) => item.id === menuId)
  const itemClass = 'flex min-h-9 w-full items-center gap-2.5 rounded-control px-2.5 py-2 text-left text-sm hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-50'
  const select = (id: string, button: HTMLButtonElement) => {
    if (id === activeViewId) return
    if (hasChanges) { trigger.current = button; setSwitchTo(id); setMenuId(null); setCreating(false) }
    else onSelect(id)
  }
  return <div className="flex w-full min-w-0 max-w-full basis-full flex-wrap items-center gap-2 xl:w-auto xl:flex-1 xl:basis-auto">
    <div role="tablist" aria-label="公共视图" className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto py-1">
      {views.map((view, index) => <div key={view.id} data-public-view-item={view.id} draggable={canEdit && !busy && !loading && !renamingId && view.revision !== 0}
        onDragStart={(event) => { dragged.current = view.id; event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', view.id) }}
        onDragOver={(event) => { if (canEdit) event.preventDefault() }} onDragEnd={() => { dragged.current = null }}
        onDrop={(event) => { event.preventDefault(); const source = dragged.current || event.dataTransfer.getData('text/plain'); dragged.current = null; if (source && canEdit) void onReorder(source, view.id) }}
        className={'group inline-flex min-h-9 shrink-0 items-center rounded-control text-sm ' + (view.id === activeViewId ? 'bg-brand-surface font-medium text-brand-ink ring-1 ring-brand/20' : 'text-muted hover:bg-surface-muted')}>
        {canEdit && <button type="button" title="拖拽排序" aria-label={'调整' + view.name + '视图顺序；可用左右箭头移动'} disabled={busy || loading || view.revision === 0} draggable={!busy && !loading && view.revision !== 0}
          onKeyDown={(event) => {
            const target = event.key === 'ArrowLeft' ? views[index - 1] : event.key === 'ArrowRight' ? views[index + 1] : null
            if (target) { event.preventDefault(); void onReorder(view.id, target.id) }
          }} className="ml-1 grid size-6 shrink-0 cursor-grab place-items-center rounded text-muted hover:bg-brand-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus active:cursor-grabbing"><GripVertical size={13} aria-hidden="true" /></button>}
        {renamingId === view.id ? <ProductionViewRenameInput name={view.name} onSave={(value) => onRename(view.id, value)} onFinish={() => setRenamingId(null)} /> : <button type="button" role="tab" aria-selected={view.id === activeViewId} aria-label={view.name} title={view.name + (view.isDefault ? '（默认视图）' : '')} disabled={busy || loading}
          onClick={(event) => select(view.id, event.currentTarget)} onDoubleClick={() => { if (canEdit && !busy && view.revision !== 0) setRenamingId(view.id) }}
          className="inline-flex h-9 max-w-44 items-center gap-1.5 rounded-control px-2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus">
          {view.kind === 'kanban' ? <LayoutGrid size={14} className="shrink-0" /> : <Table2 size={14} className="shrink-0" />}<span className="truncate">{view.name}</span>
          {view.isDefault && <Star size={13} className="shrink-0 fill-emerald-600 text-emerald-600" aria-label="默认视图" />}
        </button>}
        {canEdit && view.revision !== 0 && <button type="button" data-view-popup-trigger disabled={busy || loading} aria-label={'更多视图操作：' + view.name} title="视图操作" aria-haspopup="dialog" aria-expanded={menuId === view.id}
          onClick={(event) => { trigger.current = event.currentTarget; setMenuId(menuId === view.id ? null : view.id); setCreating(false); setSwitchTo(null); setConfirmDelete(null) }} className="mr-1 grid size-7 shrink-0 place-items-center rounded hover:bg-brand-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"><MoreHorizontal size={16} /></button>}
      </div>)}
      {loading && <span role="status" className="whitespace-nowrap px-2 text-xs text-muted">正在同步公共视图…</span>}
      {canEdit && <button type="button" data-view-popup-trigger disabled={busy || loading} aria-label="创建公共视图" title="创建公共视图" onClick={(event) => { trigger.current = event.currentTarget; setCreating(!creating); setMenuId(null); setSwitchTo(null); setName(''); setKind('table') }} className="inline-flex h-9 shrink-0 items-center gap-1 rounded-control border border-dashed border-border-strong px-3 text-sm text-brand hover:bg-brand-surface disabled:opacity-50"><Plus size={15} />新建视图</button>}
    </div>
    {hasChanges && <div role="group" aria-label="未保存的视图调整" className="flex max-w-full flex-wrap items-center gap-2 rounded-control bg-emerald-50 px-2.5 py-1.5 text-xs text-emerald-800">
      <span role="status" className="inline-flex items-center gap-1"><SlidersHorizontal size={14} />{canEdit ? '视图有未保存调整' : '临时调整，仅当前页面生效'}</span>
      <button type="button" disabled={busy} onClick={onRestore} className="rounded px-1 py-0.5 font-medium hover:bg-emerald-100">还原</button>
      {canEdit && <button type="button" disabled={busy || loading} onClick={() => void onSave()} className="inline-flex min-h-8 items-center gap-1.5 rounded-control bg-emerald-700 px-3 py-1.5 font-medium text-white shadow-sm hover:bg-emerald-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-50"><Check size={14} />{busy ? '正在保存…' : '保存视图设置'}</button>}
    </div>}
    {savedMessage && !hasChanges && <p role="status" className="rounded-control bg-emerald-50 px-2.5 py-1.5 text-xs text-emerald-800">{savedMessage}</p>}
    {opened && menuPos && createPortal(<section ref={menu} role="dialog" aria-label={creating ? '创建公共视图' : switchTo ? '切换视图' : '管理公共视图：' + (managed?.name ?? '')}
      style={{ left: menuPos.left, width: Math.min(width, window.innerWidth - 32), maxHeight: menuPos.maxHeight, ...(menuPos.placement === 'below' ? { top: menuPos.top } : { bottom: menuPos.bottom }) }}
      className="fixed z-50 overflow-y-auto rounded-panel border border-border bg-surface p-2 shadow-xl">
      {creating ? <div className="space-y-3 p-1">
        <div><h3 className="text-sm font-semibold">创建公共视图</h3><p className="mt-1 text-xs text-muted">保存当前搜索、筛选、排序、分组、重复判断和字段配置，所有可查看此表的人共享。</p></div>
        <label className="block text-xs text-muted">名称<input autoFocus aria-label="公共视图名称" maxLength={40} value={name} onChange={(event) => setName(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing && name.trim() && !busy) void onAdd(name, kind).then((ok) => { if (ok) close() }) }} className="mt-1 h-9 w-full rounded-control border border-border px-2 text-sm text-ink-strong" /></label>
        <label className="block text-xs text-muted">类型<select aria-label="视图类型" value={kind} onChange={(event) => setKind(event.target.value as DataWorkspaceViewKind)} className="mt-1 h-9 w-full rounded-control border border-border px-2 text-sm text-ink-strong"><option value="table">表格</option><option value="kanban">看板</option></select></label>
        <div className="flex justify-end gap-2"><button type="button" disabled={busy} onClick={close} className="rounded-control px-3 py-2 text-sm text-muted">取消</button><button type="button" disabled={busy || !name.trim()} onClick={() => void onAdd(name, kind).then((ok) => { if (ok) close() })} className="inline-flex items-center gap-1 rounded-control bg-emerald-700 px-3 py-2 text-sm text-white disabled:opacity-50"><Check size={15} />{busy ? '创建中…' : '创建视图'}</button></div>
      </div> : switchTo ? <div className="space-y-3 p-1">
        <h3 className="text-sm font-semibold">当前视图有未保存调整</h3><p className="text-xs text-muted">可以先保存到公共视图，或放弃本次调整后切换。</p>
        <div className="flex flex-wrap justify-end gap-2"><button type="button" disabled={busy} onClick={close} className={itemClass}>取消</button>
          <button type="button" disabled={busy} onClick={() => { onSelect(switchTo); close() }} className={itemClass}>放弃调整并切换</button>
          {canEdit && <button type="button" disabled={busy} onClick={() => void onSave().then((ok) => { if (ok) { onSelect(switchTo); close() } })} className={itemClass}>保存并切换</button>}
        </div>
      </div> : managed ? <>
        <div className="mb-1 border-b border-border px-2.5 py-2"><h3 className="truncate text-xs font-semibold text-muted">{managed.name}</h3></div>
        <button type="button" disabled={busy} onClick={() => { setRenamingId(managed.id); close() }} className={itemClass}><Pencil size={15} />重命名</button>
        <button type="button" disabled={busy} onClick={() => void onDuplicate(managed.id).then((ok) => { if (ok) close() })} className={itemClass}><Copy size={15} />复制视图</button>
        <button type="button" disabled={busy || managed.isDefault} onClick={() => void onDefault(managed.id).then((ok) => { if (ok) close() })} className={itemClass}><Star size={15} />{managed.isDefault ? '已是默认视图' : '设为默认视图'}</button>
        <button type="button" disabled={busy} onClick={() => void onKindChange(managed.id, managed.kind === 'table' ? 'kanban' : 'table').then((ok) => { if (ok) close() })} className={itemClass}>{managed.kind === 'table' ? <LayoutGrid size={15} /> : <Table2 size={15} />}{managed.kind === 'table' ? '改为看板' : '改为表格'}</button>
        <button type="button" disabled={busy || views.length <= 1} title={views.length <= 1 ? '至少保留一个视图' : '删除公共视图'} onClick={() => { setConfirmDelete(managed.id); close() }} className={itemClass + ' text-danger'}><Trash2 size={15} />删除视图</button>
      </> : null}
    </section>, document.body)}
    {confirmDelete && views.some((item) => item.id === confirmDelete) && <DataWorkspaceViewDeleteConfirm view={views.find((item) => item.id === confirmDelete)!} busy={busy} error={props.syncError} onCancel={() => setConfirmDelete(null)} onConfirm={() => {
      void onDelete(confirmDelete).then((ok) => { if (ok) setConfirmDelete(null) })
    }} />}
  </div>
}
