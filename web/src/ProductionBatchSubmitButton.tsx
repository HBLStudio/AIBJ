import { lazy, Suspense, useEffect, useId, useRef, useState } from 'react'
import { ChevronDown, RotateCcw, Send } from 'lucide-react'
import type { ProductionBatchSubmitMode } from './productionBatchSubmit'
import { uiButtonClass } from './UiButton'
import { WorkspaceActionButton } from './WorkspaceActionButton'
import { useWorkspaceActionMenu } from './workspaceActionMenuContext'

const ProductionBatchSubmitDialog = lazy(() => import('./ProductionBatchSubmitDialog'))

export function ProductionBatchSubmitButton({ selectedIds, disabled, onRequestOpen, onSaved }: {
  selectedIds: Set<string>; disabled: boolean; onRequestOpen: (run: () => void) => void; onSaved: () => Promise<unknown>
}) {
  const [batch, setBatch] = useState<{ ids: string[]; mode: ProductionBatchSubmitMode } | null>(null)
  const actionMenu = useWorkspaceActionMenu()
  const [menuOpen, setMenuOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const menuId = useId()
  // Keep unconfirmed attempts when the checklist closes; confirmed success starts a new round next time.
  const resubmissionAttempts = useRef(new Map<string, string>())
  useEffect(() => {
    if (!menuOpen) return
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setMenuOpen(false)
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [menuOpen])
  const blocked = disabled || !selectedIds.size || selectedIds.size > 100
  const open = (mode: ProductionBatchSubmitMode) => {
    const ids = [...selectedIds]
    setMenuOpen(false)
    // Toolbar cleanup runs after this click; retain the complete selection before saving drafts.
    onRequestOpen(() => setBatch({ ids, mode }))
  }
  const focusMenu = () => requestAnimationFrame(() => menu.current?.querySelector<HTMLButtonElement>('button')?.focus())
  const close = () => {
    setBatch(null)
    requestAnimationFrame(() => (root.current?.querySelector<HTMLButtonElement>('button:not(:disabled)') ?? root.current)?.focus())
  }
  return <div ref={root} data-production-batch-submit tabIndex={-1} className={actionMenu ? undefined : 'relative inline-flex outline-none'} onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) setMenuOpen(false)
  }} onKeyDown={event => {
    if (menuOpen && event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setMenuOpen(false); toggle.current?.focus() }
    if (menuOpen && ['ArrowDown', 'ArrowUp'].includes(event.key)) { event.preventDefault(); focusMenu() }
  }}>
    <WorkspaceActionButton icon={Send} className="rounded-r-none" disabled={blocked} title={selectedIds.size > 100 ? '一次最多提交 100 条生产单' : '提交全部已勾选生产单的当前环节'} onClick={() => open('submit')}>批量提交</WorkspaceActionButton>
    {actionMenu ? <WorkspaceActionButton icon={RotateCcw} disabled={blocked} onClick={() => open('resubmit')}>批量重新提交</WorkspaceActionButton> : <button ref={toggle} type="button" data-production-action-menu-toggle className={uiButtonClass('secondary', 'rounded-l-none border-l-0 px-2')} disabled={blocked} aria-label="批量提交更多操作" aria-haspopup="menu" aria-expanded={menuOpen} aria-controls={menuOpen ? menuId : undefined} onClick={event => {
      event.stopPropagation()
      setMenuOpen(value => !value)
      if (!menuOpen) focusMenu()
    }} onKeyDown={event => {
      if (['ArrowDown', 'ArrowUp'].includes(event.key)) { event.preventDefault(); setMenuOpen(true); focusMenu() }
    }}><ChevronDown size={14} aria-hidden="true" /></button>}
    {menuOpen && <div ref={menu} id={menuId} role="menu" aria-label="批量提交更多操作" className="absolute left-0 top-[calc(100%+4px)] z-30 min-w-44 rounded-control border border-border bg-surface py-1 shadow-panel">
      <button type="button" role="menuitem" className="flex w-full items-center gap-2 whitespace-nowrap px-3 py-2 text-left text-sm text-ink hover:bg-brand-surface" onClick={() => open('resubmit')}><RotateCcw size={14} aria-hidden="true" />批量再次提交</button>
    </div>}
    {batch && <Suspense fallback={<div role="status" className="fixed bottom-5 right-5 z-50 rounded-control border bg-surface p-4 shadow-panel">正在加载提交清单…</div>}><ProductionBatchSubmitDialog ids={batch.ids} mode={batch.mode} resubmissionAttempts={resubmissionAttempts.current} onClose={close} onSaved={onSaved} /></Suspense>}
  </div>
}
