import { useEffect, useRef, useState } from 'react'
import { ArrowDownWideNarrow, ChevronDown, Filter, X } from 'lucide-react'
import type { WorkspaceColumnFilter, WorkspaceSort } from './workspaceListModel'

type Props = {
  filters: WorkspaceColumnFilter[]
  sort: WorkspaceSort | null
  group?: string | null
  height?: 'standard' | 'compact'
  fieldLabel: (field: string) => string
  valueLabel: (filter: WorkspaceColumnFilter) => string
  onRemoveFilter: (field: string) => void
  onClearSort: () => void
  onClearGroup?: () => void
  onClearAll: () => void
}

export function WorkspaceListConditions({ filters, sort, group, height = 'standard', fieldLabel, valueLabel, onRemoveFilter, onClearSort, onClearGroup, onClearAll }: Props) {
  const [open, setOpen] = useState(false)
  const [visibleLimit, setVisibleLimit] = useState(1)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLElement>(null)
  const items = [
    ...filters.map(filter => ({ key: filter.field, kind: '筛选', label: `${fieldLabel(filter.field)}：${valueLabel(filter)}`, removeLabel: `清除${fieldLabel(filter.field)}：${valueLabel(filter)}`, remove: () => onRemoveFilter(filter.field) })),
    ...(sort ? [{ key: '__sort', kind: '排序', label: `${fieldLabel(sort.field)}：${sort.direction === 'asc' ? '升序' : '降序'}`, removeLabel: `清除${fieldLabel(sort.field)}排序`, remove: onClearSort }] : []),
    ...(group && onClearGroup ? [{ key: '__group', kind: '分组', label: `分组：${fieldLabel(group)}`, removeLabel: `清除${fieldLabel(group)}分组`, remove: onClearGroup }] : []),
  ]
  const expanded = open && items.length > 0

  useEffect(() => {
    if (!root.current) return
    const observer = new ResizeObserver(([entry]) => setVisibleLimit(entry.contentRect.width >= 380 ? 2 : 1))
    observer.observe(root.current)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (!expanded) return
    panel.current?.focus({ preventScroll: true })
    const close = (event: PointerEvent | FocusEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      setOpen(false)
      trigger.current?.focus({ preventScroll: true })
    }
    document.addEventListener('pointerdown', close, true)
    document.addEventListener('focusin', close)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', close, true)
      document.removeEventListener('focusin', close)
      document.removeEventListener('keydown', escape)
    }
  }, [expanded])

  return <div ref={root} role="group" tabIndex={-1} aria-label="已应用筛选和排序" className={`relative flex ${height === 'compact' ? 'h-9' : 'h-10'} min-w-0 items-center gap-1.5 rounded-control border border-border bg-surface px-2 text-[13px] outline-none`}>
    <Filter size={14} aria-hidden="true" className={items.length ? 'shrink-0 text-brand' : 'shrink-0 text-muted'} />
    {items.length === 0 ? <span className="min-w-0 truncate text-muted">暂无筛选或排序</span> : <>
      <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
        {items.slice(0, visibleLimit).map(item => <button key={item.key} data-condition-summary type="button" title={item.removeLabel} aria-label={item.removeLabel} onClick={() => { item.remove(); if (items.length === 1) { setOpen(false); root.current?.focus() } }} className="inline-flex h-7 min-w-0 flex-1 items-center gap-1 rounded border border-brand/20 bg-brand-surface px-1.5 text-brand hover:bg-brand-surface-hover focus-visible:outline-2 focus-visible:outline-brand">
          {item.kind === '排序' && <ArrowDownWideNarrow size={12} className="shrink-0" aria-hidden="true" />}
          <span className="min-w-0 truncate">{item.label}</span><X size={12} className="shrink-0" aria-hidden="true" />
        </button>)}
      </div>
      <button ref={trigger} type="button" aria-label={`查看全部${items.length}项条件`} aria-haspopup="dialog" aria-expanded={expanded} onClick={() => setOpen(!expanded)} className="inline-flex h-7 shrink-0 items-center gap-0.5 rounded px-1 text-brand hover:bg-brand-surface focus-visible:outline-2 focus-visible:outline-brand">
        {items.length > visibleLimit ? `更多 +${items.length - visibleLimit}` : `条件 ${items.length}`}<ChevronDown size={13} aria-hidden="true" />
      </button>
    </>}
    {expanded && <section ref={panel} role="dialog" tabIndex={-1} aria-label="筛选和排序条件" className="ui-menu absolute left-0 top-[calc(100%+8px)] z-30 w-[min(420px,calc(100vw-48px))] rounded-lg border border-border bg-surface p-3 text-ink shadow-xl outline-none">
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="font-medium">筛选和排序 <span className="text-xs font-normal text-muted">共 {items.length} 项</span></span>
        <button type="button" onClick={() => { onClearAll(); setOpen(false); root.current?.focus() }} className="rounded px-2 py-1 text-xs text-danger hover:bg-danger/5">清除全部</button>
      </div>
      <div className="max-h-[min(360px,50vh)] space-y-1 overflow-y-auto overscroll-contain">
        {items.map(item => <div key={item.key} className="flex items-start gap-2 rounded bg-surface-muted px-2 py-2">
          <span className="mt-0.5 shrink-0 rounded bg-surface px-1 py-0.5 text-[11px] text-muted">{item.kind}</span>
          <span className="min-w-0 flex-1 whitespace-pre-wrap break-words [overflow-wrap:anywhere] leading-6">{item.label}</span>
          <button type="button" title={item.removeLabel} aria-label={item.removeLabel} onClick={() => { panel.current?.focus(); item.remove(); if (items.length === 1) { setOpen(false); root.current?.focus() } }} className="grid size-7 shrink-0 place-items-center rounded text-muted hover:bg-surface hover:text-danger"><X size={14} aria-hidden="true" /></button>
        </div>)}
      </div>
    </section>}
  </div>
}
