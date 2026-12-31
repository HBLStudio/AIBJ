import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { Check, CircleDashed, RotateCw, X, type LucideIcon } from 'lucide-react'
import type { ProductionListRecord, ProductionDetail } from './productionWorkspaceTypes'
import { findProductionRowTask, type ProductionRowTask } from './productionRowAction'
import { requestJson } from './apiClient'
import { readableProductionOrderError } from './productionOrderErrors'
import ProductionListActionDialog from './ProductionListActionDialog'
import { UiButton } from './UiButton'
import { WorkspaceActionButton } from './WorkspaceActionButton'

type QueueItem = { id: string; record?: ProductionListRecord; task?: ProductionRowTask; error?: string; completed?: boolean }

function ProductionSelectedActionQueue({ ids, action, label, onClose, onSaved, onSubmitted }: {
  ids: string[]; action: string; label: string; onClose: () => void; onSaved: () => Promise<unknown>; onSubmitted?: (id: string) => void
}) {
  const title = useId()
  const dialog = useRef<HTMLElement>(null)
  const [items, setItems] = useState<QueueItem[]>(() => ids.map(id => ({ id })))
  const completedIds = useRef(new Set<string>())
  const [activeItem, setActiveItem] = useState<QueueItem | null>(null)
  const [loading, setLoading] = useState(true)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let active = true
    const controller = new AbortController()
    setLoading(true)
    setItems(current => current.map(item => item.completed ? item : { id: item.id, record: item.record }))
    void (async () => {
      for (const id of ids) {
        if (!active) return
        if (completedIds.current.has(id)) continue
        try {
          const record = await requestJson<ProductionDetail>('/api/production-workspace/' + encodeURIComponent(id), { signal: controller.signal })
          if (!active) return
          const task = findProductionRowTask(record, action)
          setItems(current => current.map(item => item.id === id ? task ? { ...item, record, task } : { ...item, record, error: '当前环节或权限不适用于此操作。' } : item))
        } catch (error) {
          if (active) setItems(current => current.map(item => item.id === id ? { ...item, error: readableProductionOrderError(error, '读取失败，请重试。') } : item))
        }
      }
      if (active) setLoading(false)
    })()
    return () => { active = false; controller.abort() }
  }, [action, ids, attempt])
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    dialog.current?.focus()
    return () => { if (previous?.isConnected) previous.focus() }
  }, [])
  const trap = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === 'Escape' && !activeItem) { event.preventDefault(); onClose(); return }
    if (event.key !== 'Tab') return
    const controls = [...event.currentTarget.querySelectorAll<HTMLElement>('button:not([disabled])')].filter(element => element.getClientRects().length)
    if (!controls.length) { event.preventDefault(); return }
    if (event.shiftKey && (document.activeElement === controls[0] || document.activeElement === dialog.current)) { event.preventDefault(); controls.at(-1)?.focus() }
    else if (!event.shiftKey && document.activeElement === controls.at(-1)) { event.preventDefault(); controls[0]?.focus() }
  }
  const pending = items.filter(item => item.task && !item.completed)
  const completed = items.filter(item => item.completed).length
  return <>{createPortal(<div className="ui-overlay fixed inset-0 z-[90] grid place-items-center p-3 sm:p-5" inert={Boolean(activeItem)} aria-hidden={activeItem ? true : undefined} onClick={event => { if (event.target === event.currentTarget && !activeItem) onClose() }}>
    <section ref={dialog} role="dialog" aria-modal="true" aria-labelledby={title} tabIndex={-1} onKeyDown={trap} className="flex max-h-[88dvh] w-full max-w-2xl flex-col overflow-hidden rounded-panel border border-border bg-surface shadow-panel outline-none">
      <header className="flex shrink-0 items-center justify-between gap-3 border-b border-border px-4 py-3 sm:px-5"><div><h2 id={title} className="font-semibold text-ink">{label}</h2><p className="mt-1 text-xs text-muted">逐条核对已勾选的 {ids.length} 条生产单，包含其他页</p></div><UiButton aria-label={'关闭' + label} onClick={onClose}><X size={16} /></UiButton></header>
      <div className="min-h-0 space-y-2 overflow-y-auto p-3 sm:p-4">
        {items.map(item => <article key={item.id} className="flex flex-wrap items-center gap-3 rounded-control border border-border p-3">
          <span className={'grid size-8 shrink-0 place-items-center rounded-full ' + (item.completed ? 'bg-brand-surface text-brand' : item.task ? 'bg-surface-muted text-muted' : 'bg-danger-surface text-danger')}>{item.completed ? <Check size={16} /> : <CircleDashed size={16} />}</span>
          <div className="min-w-0 flex-1"><p className="break-all text-sm font-medium text-ink">{item.record?.businessId || '生产单'}{item.record?.sku ? ' · ' + item.record.sku : ''}</p><p className="mt-1 text-xs text-muted">{item.completed ? '已办理' : item.task?.label || item.error || (loading ? '正在核对…' : '暂不可办理')}</p></div>
          {item.task && !item.completed && <UiButton size="sm" disabled={loading} onClick={() => setActiveItem(item)}>单独办理</UiButton>}
          {!item.task && item.error && !loading && <span role="status" className="text-xs text-danger">不符合</span>}
        </article>)}
      </div>
      <footer className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-3"><span className="text-xs text-muted">{loading ? '正在读取最新状态…' : '可办理 ' + pending.length + ' 条 · 已办理 ' + completed + ' 条'}</span><div className="flex gap-2">{items.some(item => item.error && !item.task) && <UiButton disabled={loading} onClick={() => setAttempt(value => value + 1)}><RotateCw size={14} />重新核对</UiButton>}<UiButton onClick={onClose}>关闭</UiButton></div></footer>
    </section>
  </div>, document.body)}
    {activeItem?.record && activeItem.task && <ProductionListActionDialog record={activeItem.record} task={activeItem.task} onClose={() => { setActiveItem(null); requestAnimationFrame(() => dialog.current?.focus()) }} onSubmitted={() => {
      completedIds.current.add(activeItem.id)
      setItems(current => current.map(item => item.id === activeItem.id ? { ...item, completed: true } : item))
      onSubmitted?.(activeItem.id)
    }} onSaved={onSaved} />}
  </>
}

export function ProductionSelectedActionButton({ selectedIds, action, label, disabled, icon, onRequestOpen, onSaved, onSubmitted }: {
  selectedIds: Set<string>; action: string; label: string; disabled: boolean; icon?: LucideIcon
  onRequestOpen: (run: () => void) => void; onSaved: () => Promise<unknown>; onSubmitted?: (id: string) => void
}) {
  const [ids, setIds] = useState<string[] | null>(null)
  return <>
    <WorkspaceActionButton icon={icon} disabled={disabled || !selectedIds.size} title={selectedIds.size ? '逐条核对已勾选生产单' : '请先勾选生产单'} onClick={() => {
      const snapshot = [...selectedIds]
      onRequestOpen(() => setIds(snapshot))
    }}>{label}</WorkspaceActionButton>
    {ids && <ProductionSelectedActionQueue ids={ids} action={action} label={label} onClose={() => setIds(null)} onSaved={onSaved} onSubmitted={onSubmitted} />}
  </>
}
