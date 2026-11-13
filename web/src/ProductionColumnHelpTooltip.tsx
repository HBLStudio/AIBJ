import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { CircleHelp, LockKeyhole, Pencil, UsersRound, Workflow } from 'lucide-react'
import { productionColumnHelpSummary } from './productionColumnHelpSummary'
import type { ProductionTableAccess } from './productionTableEditing'
import type { ProductionListRecord } from './productionWorkspaceTypes'
import type { WorkspaceField } from './workspaceListModel'

function HelpBadge({ children, muted = false }: { children: string; muted?: boolean }) {
  return <span data-help-badge className={`inline-flex max-w-full items-center rounded border px-2 py-0.5 text-[13px] leading-5 ${muted ? 'border-border bg-canvas text-muted' : 'border-brand/20 bg-brand/5 text-brand'}`}>{children}</span>
}

export function ProductionColumnHelpTooltip({ field, access, wrap = false }: { field: WorkspaceField; records: ProductionListRecord[]; access: ProductionTableAccess; wrap?: boolean }) {
  const id = useId()
  const trigger = useRef<HTMLSpanElement>(null)
  const card = useRef<HTMLDivElement>(null)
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
      const placeAbove = below < 400 && above > below
      setPosition({ left: Math.max(8, Math.min(rect.left, window.innerWidth - 376)), ...(placeAbove ? { bottom: window.innerHeight - rect.top + 6 } : { top: rect.bottom + 6 }), maxHeight: Math.max(0, window.innerHeight - 16) })
    }, 350)
  }
  const leave = () => { cancelTimer(); timer.current = setTimeout(close, 150) }
  useLayoutEffect(() => {
    if (!position || !card.current) return
    const rect = card.current.getBoundingClientRect()
    const top = Math.max(8, Math.min(rect.top, window.innerHeight - rect.height - 8))
    const anchor = trigger.current?.getBoundingClientRect()
    let left = position.left
    if (anchor && top < anchor.bottom && top + rect.height > anchor.top) {
      // If neither vertical side fits, move beside the label so it stays clickable.
      if (anchor.right + rect.width + 16 <= window.innerWidth) left = anchor.right + 8
      else if (anchor.left - rect.width - 8 >= 8) left = anchor.left - rect.width - 8
    }
    if (Math.abs(top - rect.top) > 0.5 || Math.abs(left - rect.left) > 0.5) setPosition({ left, top, maxHeight: position.maxHeight })
  }, [position])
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
  const baseHelp = productionColumnHelpSummary(field.id)
  const scopedEditor = access.roleCodes.includes('workspace_editor') && (baseHelp?.owner === 'sales' ? access.permissions?.editSalesFields : access.permissions?.editFollowerFields)
  const help = scopedEditor ? productionColumnHelpSummary(field.id, true) : baseHelp
  if (!help) return <span className={wrap ? 'whitespace-normal break-words leading-tight' : undefined}>{field.label}</span>
  return <>
    <span ref={trigger} tabIndex={0} aria-label={field.label + '字段说明'} aria-describedby={position ? id : undefined} onMouseEnter={open} onMouseLeave={leave} onFocus={open} onBlur={close} onPointerDown={close} onClick={close} className={`block min-w-0 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-brand ${wrap ? 'whitespace-normal break-words leading-tight' : 'truncate'}`}>{field.label}</span>
    {position && createPortal(<div ref={card} id={id} role="tooltip" data-production-column-help onMouseEnter={cancelTimer} onMouseLeave={leave} onPointerDown={(event) => event.stopPropagation()} onClick={(event) => event.stopPropagation()} style={position} className="fixed z-[100] w-[368px] max-w-[calc(100vw-16px)] overflow-y-auto rounded-lg border border-border bg-surface text-left text-[13px] font-normal leading-5 text-ink shadow-lg">
      <div className={`production-header-${help.owner} flex items-center justify-between gap-3 border-b border-border px-4 py-3`}>
        <span className="text-sm font-semibold">{field.label}</span>
        <span className="inline-flex items-center gap-1 text-xs">{help.owner === 'readonly' ? <LockKeyhole aria-hidden="true" size={14} /> : <Pencil aria-hidden="true" size={14} />}{help.owner === 'readonly' ? '列表只读' : '可编辑'}</span>
      </div>
      <dl className="divide-y divide-border px-4">
        <div className="py-3">
          <dt className="mb-1 flex items-center gap-1.5 text-xs text-muted"><CircleHelp aria-hidden="true" size={14} />字段含义</dt>
          <dd className="break-words">{help.meaning}</dd>
        </div>
        <div className="py-3">
          <dt className="mb-1.5 flex items-center gap-1.5 text-xs text-muted"><UsersRound aria-hidden="true" size={14} />谁可编辑</dt>
          <dd>
            <div className="flex flex-wrap gap-1.5">{help.editors.map((editor) => <HelpBadge key={editor} muted={help.owner === 'readonly'}>{editor}</HelpBadge>)}</div>
            {help.permission && <p className="mt-1.5 text-xs text-muted">{help.permission}</p>}
          </dd>
        </div>
        <div className="py-3">
          <dt className="mb-1.5 flex items-center gap-1.5 text-xs text-muted"><Workflow aria-hidden="true" size={14} />可编辑状态</dt>
          <dd className="space-y-2">
            {help.stages.map((stage, index) => <div key={index}>
              {stage.label && <div className="mb-1 text-xs text-muted">{stage.label}</div>}
              <div className="flex flex-wrap gap-1.5">{stage.states.map((state) => <HelpBadge key={state} muted={help.owner === 'readonly'}>{state}</HelpBadge>)}</div>
            </div>)}
            {help.conditions.length > 0 && <div className="flex flex-wrap gap-1.5 border-t border-dashed border-border pt-2">{help.conditions.map((condition) => <HelpBadge key={condition} muted>{condition}</HelpBadge>)}</div>}
          </dd>
        </div>
      </dl>
    </div>, document.body)}
  </>
}
