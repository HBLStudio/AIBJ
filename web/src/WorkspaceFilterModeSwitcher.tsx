import { Check, ChevronDown, SlidersHorizontal, TableProperties } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { WorkspaceFilterInteractionMode } from './workspaceFilterMode'

export function WorkspaceFilterModeSwitcher({
  mode,
  onChange,
  compact = false,
}: {
  mode: WorkspaceFilterInteractionMode
  onChange: (mode: WorkspaceFilterInteractionMode) => void
  compact?: boolean
}) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const label = mode === 'header' ? '表头排序' : '多维表格排序'

  useEffect(() => {
    if (!open) return
    const close = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.isComposing && event.keyCode !== 229) {
        event.preventDefault()
        setOpen(false)
      }
    }
    document.addEventListener('pointerdown', close, true)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', close, true)
      document.removeEventListener('keydown', escape)
    }
  }, [open])

  const choose = (next: WorkspaceFilterInteractionMode) => {
    onChange(next)
    setOpen(false)
  }

  return (
    <div ref={rootRef} data-workspace-filter-interaction-mode={mode} className="relative min-w-0 shrink">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="切换筛选和排序方式"
        title={`当前方式：${label}。点击切换`}
        onClick={() => setOpen((current) => !current)}
        className={`inline-flex w-full min-w-0 ${compact ? 'h-8 px-2' : 'h-9 px-2.5'} items-center gap-1.5 rounded-control border text-[13px] transition-colors ${open ? 'border-[#8fc8b9] bg-[#f4fcf8] text-[#087f68]' : 'border-border bg-surface text-muted hover:border-border-strong hover:text-brand'}`}
      >
        {mode === 'header' ? <TableProperties size={14} className="shrink-0" aria-hidden="true" /> : <SlidersHorizontal size={14} className="shrink-0" aria-hidden="true" />}
        <span className="truncate">{label}</span>
        <ChevronDown size={12} className={`shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
      </button>
      {open && (
        <div role="menu" aria-label="筛选和排序方式" className="ui-menu absolute left-0 top-[calc(100%+6px)] z-[90] w-[220px] rounded-lg border border-[#d4e0df] bg-white p-1.5 text-left shadow-xl shadow-[#17352b]/15">
          <button type="button" role="menuitemradio" aria-checked={mode === 'multidimensional'} onClick={() => choose('multidimensional')} className={`flex w-full items-start gap-2 rounded-md px-2.5 py-2 text-left ${mode === 'multidimensional' ? 'bg-[#edf8f4] text-[#087f68]' : 'text-[#40525b] hover:bg-[#f5f9f7]'}`}>
            <SlidersHorizontal size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span className="min-w-0 flex-1"><span className="block text-[13px] font-medium">多维表格排序</span><span className="mt-0.5 block text-[11px] leading-4 text-[#8a989d]">在工具栏集中设置筛选和多级排序</span></span>
            {mode === 'multidimensional' && <Check size={14} className="mt-0.5 shrink-0" aria-hidden="true" />}
          </button>
          <button type="button" role="menuitemradio" aria-checked={mode === 'header'} onClick={() => choose('header')} className={`flex w-full items-start gap-2 rounded-md px-2.5 py-2 text-left ${mode === 'header' ? 'bg-[#edf8f4] text-[#087f68]' : 'text-[#40525b] hover:bg-[#f5f9f7]'}`}>
            <TableProperties size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span className="min-w-0 flex-1"><span className="block text-[13px] font-medium">表头排序</span><span className="mt-0.5 block text-[11px] leading-4 text-[#8a989d]">在每个字段表头打开筛选和排序</span></span>
            {mode === 'header' && <Check size={14} className="mt-0.5 shrink-0" aria-hidden="true" />}
          </button>
        </div>
      )}
    </div>
  )
}
