import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { productionColumnHelpDetails } from './productionColumnHelp'
import type { ProductionTableAccess } from './productionTableEditing'
import type { ProductionListRecord } from './productionWorkspaceTypes'
import type { WorkspaceField } from './workspaceListModel'

export function ProductionColumnHelpTooltip({ field, records, access, wrap = false }: { field: WorkspaceField; records: ProductionListRecord[]; access: ProductionTableAccess; wrap?: boolean }) {
  const id = useId()
  const trigger = useRef<HTMLSpanElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const [position, setPosition] = useState<{ left: number; top?: number; bottom?: number; maxHeight: number } | null>(null)
  const cancelTimer = useCallback(() => { clearTimeout(timer.current) }, [])
  const close = useCallback(() => { cancelTimer(); setPosition(null) }, [cancelTimer])
  const open = () => {
    cancelTimer()
    timer.current = setTimeout(() => {
      const rect = trigger.current?.getBoundingClientRect()
      if (!rect) return
      const below = window.innerHeight - rect.bottom - 14
      const above = rect.top - 14
      const placeAbove = below < 360 && above > below
      setPosition({ left: Math.max(8, Math.min(rect.left, window.innerWidth - 376)), ...(placeAbove ? { bottom: window.innerHeight - rect.top + 6 } : { top: rect.bottom + 6 }), maxHeight: Math.max(0, placeAbove ? above : below) })
    }, 350)
  }
  const leave = () => { cancelTimer(); timer.current = setTimeout(close, 150) }
  useEffect(() => cancelTimer, [cancelTimer])
  useEffect(() => {
    if (!position) return
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') close() }
    const scroll = (event: Event) => { if (!(event.target instanceof Element && event.target.closest('[data-production-column-help]'))) close() }
    window.addEventListener('keydown', escape)
    window.addEventListener('scroll', scroll, true)
    window.addEventListener('resize', close)
    window.addEventListener('pointerdown', close)
    return () => { window.removeEventListener('keydown', escape); window.removeEventListener('scroll', scroll, true); window.removeEventListener('resize', close); window.removeEventListener('pointerdown', close) }
  }, [position, close])
  const help = productionColumnHelpDetails(field, records, access)
  if (!help) return <span className={wrap ? 'whitespace-normal break-words leading-tight' : undefined}>{field.label}</span>
  return <>
    <span ref={trigger} tabIndex={0} aria-label={field.label + '字段说明'} aria-describedby={position ? id : undefined} onMouseEnter={open} onMouseLeave={leave} onFocus={open} onBlur={close} onPointerDown={close} onClick={close} className={`block min-w-0 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-brand ${wrap ? 'whitespace-normal break-words leading-tight' : 'truncate'}`}>{field.label}</span>
    {position && createPortal(<div id={id} role="tooltip" data-production-column-help onMouseEnter={cancelTimer} onMouseLeave={leave} onPointerDown={(event) => event.stopPropagation()} onClick={(event) => event.stopPropagation()} style={position} className="fixed z-[100] w-[368px] max-w-[calc(100vw-16px)] overflow-y-auto rounded-lg border border-border bg-surface p-4 text-left text-xs font-normal leading-relaxed text-ink shadow-lg">
      <div className="mb-3 text-sm font-semibold">{field.label}</div>
      <dl className="space-y-2">{[['字段含义', help.meaning], ['取值说明', help.values], ['编辑权限', help.edit], ['阅读权限', help.read], ['当前身份', help.current]].map(([label, value]) => <div key={label}><dt className="font-semibold text-muted">{label}</dt><dd className="mt-0.5 break-words">{value}</dd></div>)}</dl>
      <p className="mt-3 border-t border-border pt-2 text-muted">未填写或历史缺失显示 —，明确的 0 和“否”保留。点击列名选中列后可按 Ctrl+C 复制；Esc 关闭说明。</p>
    </div>, document.body)}
  </>
}
