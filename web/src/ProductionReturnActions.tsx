import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { CornerUpLeft } from 'lucide-react'
import type { ProductionRowTask } from './productionRowAction'

export function ProductionReturnActions({ recordLabel, returnTask, withdrawalTask, blockedReason, onAction }: { recordLabel: string; returnTask: ProductionRowTask | null; withdrawalTask: ProductionRowTask | null; blockedReason?: string; onAction: (task: ProductionRowTask) => void }) {
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null)
  const both = Boolean(returnTask && withdrawalTask)
  const disabled = Boolean(blockedReason) || (!returnTask && !withdrawalTask)
  const open = Boolean(position && both && !disabled)
  useLayoutEffect(() => {
    if (!open) return
    const anchor = trigger.current?.getBoundingClientRect()
    const panel = menu.current?.getBoundingClientRect()
    if (anchor && panel) setPosition({
      left: Math.max(8, Math.min(anchor.right - panel.width, window.innerWidth - panel.width - 8)),
      top: Math.max(8, Math.min(window.innerHeight - panel.height - 8, anchor.bottom + panel.height + 14 <= window.innerHeight ? anchor.bottom + 6 : anchor.top - panel.height - 6)),
    })
    menu.current?.querySelector<HTMLButtonElement>('button')?.focus()
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !menu.current?.contains(event.target) && !trigger.current?.contains(event.target)) setPosition(null)
    }
    const close = () => setPosition(null)
    document.addEventListener('pointerdown', outside)
    window.addEventListener('resize', close)
    window.addEventListener('scroll', close, true)
    return () => {
      document.removeEventListener('pointerdown', outside)
      window.removeEventListener('resize', close)
      window.removeEventListener('scroll', close, true)
    }
  }, [open])
  const choose = (task: ProductionRowTask) => {
    setPosition(null)
    trigger.current?.focus()
    onAction(task)
  }
  const navigate = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') { event.preventDefault(); setPosition(null); trigger.current?.focus(); return }
    if (event.key === 'Tab') { setPosition(null); trigger.current?.focus(); return }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button')]
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length
    buttons[next]?.focus()
  }
  return <>
    <button ref={trigger} type="button" aria-label={'退回或撤回 ' + recordLabel} aria-haspopup={both ? 'menu' : undefined} aria-expanded={both ? open : undefined} aria-controls={open ? id : undefined} title={blockedReason || (both ? '退回或撤回' : withdrawalTask?.label || returnTask?.label) || '当前流程没有可退回或撤回的操作'} disabled={disabled} onClick={(event) => {
      event.stopPropagation()
      if (!both) { const task = withdrawalTask || returnTask; if (task) choose(task); return }
      const rect = event.currentTarget.getBoundingClientRect()
      setPosition(open ? null : { left: Math.max(8, Math.min(rect.right - 280, window.innerWidth - 288)), top: Math.max(8, rect.bottom + 166 <= window.innerHeight ? rect.bottom + 6 : rect.top - 166) })
    }} onDoubleClick={(event) => event.stopPropagation()} className="grid size-8 shrink-0 place-items-center rounded text-[#b7791f] enabled:hover:bg-[#fff6e6] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#b7791f] disabled:cursor-not-allowed disabled:text-[#9ca7ad]"><CornerUpLeft size={16} aria-hidden="true" /></button>
    {open && createPortal(<div ref={menu} id={id} role="menu" aria-label="退回或撤回" style={position!} onKeyDown={navigate} onPointerDown={(event) => event.stopPropagation()} onClick={(event) => event.stopPropagation()} className="fixed z-[110] max-h-[calc(100dvh-16px)] w-[280px] max-w-[calc(100vw-16px)] overflow-y-auto rounded-panel border border-border bg-surface p-1.5 text-left shadow-panel">
      <button role="menuitem" type="button" onClick={() => { if (returnTask) choose(returnTask) }} className="block w-full rounded-control px-3 py-2 text-left text-sm text-ink hover:bg-surface-muted focus-visible:bg-surface-muted focus-visible:outline-none"><span className="font-medium">退回到前置环节</span><span className="mt-1 block text-xs leading-5 text-muted">选择已完成的前置节点，保留工费及合同记录。</span></button>
      <button role="menuitem" type="button" onClick={() => { if (withdrawalTask) choose(withdrawalTask) }} className="block w-full rounded-control px-3 py-2 text-left text-sm text-ink hover:bg-surface-muted focus-visible:bg-surface-muted focus-visible:outline-none"><span className="font-medium">撤回工费审核</span><span className="mt-1 block text-xs leading-5 text-muted">老板送审前撤回到跟单确认供应商，并通知报价员。</span></button>
    </div>, document.body)}
  </>
}
