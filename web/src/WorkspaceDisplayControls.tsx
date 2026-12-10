import { useEffect, useId, useRef, useState } from 'react'
import { SlidersHorizontal } from 'lucide-react'
import { setListDensity, setListHorizontalScrollbarPosition, setListPageVerticalScroll, useOperationSettings } from './operationSettings'
import type { WorkspaceListDensity } from './workspaceListDensity'

const heights: Array<{ value: WorkspaceListDensity; label: string }> = [
  { value: 'compact', label: '低' },
  { value: 'standard', label: '中' },
  { value: 'comfortable', label: '高' },
]

export function WorkspaceDisplayControls({ showRowHeight = true }: { showRowHeight?: boolean }) {
  const settings = useOperationSettings()
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const panelId = useId()

  useEffect(() => {
    if (!open) return
    rootRef.current?.querySelector<HTMLInputElement>('input:checked')?.focus()
    const outside = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229) return
      event.preventDefault()
      setOpen(false)
      triggerRef.current?.focus()
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('keydown', escape)
    }
  }, [open])

  return <div ref={rootRef} className="relative shrink-0">
    <button ref={triggerRef} type="button" title="显示设置" aria-haspopup="dialog" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen((value) => !value)} className={`inline-flex h-9 items-center gap-1.5 rounded-control border bg-white px-3 text-[13px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${open ? 'border-brand bg-brand-surface text-brand' : 'border-border text-ink hover:border-border-strong hover:bg-brand-surface hover:text-brand'}`}>
      <SlidersHorizontal size={15} />显示设置
    </button>
    {open && <section id={panelId} role="dialog" aria-label="列表显示设置" className="ui-menu absolute left-0 top-[calc(100%+8px)] z-30 w-72 max-w-[calc(100vw-56px)] space-y-4 overflow-y-auto overscroll-contain rounded-lg border border-border bg-white p-4 shadow-xl shadow-brand-ink/10 md:left-auto md:right-0" style={{ maxHeight: `max(100px, calc(100dvh - ${(triggerRef.current?.getBoundingClientRect().bottom ?? 0) + 20}px))` }}>
      {showRowHeight && <fieldset><legend className="mb-2 text-xs font-medium text-muted">行高</legend><div className="grid grid-cols-3 gap-1.5">
        {heights.map(({ value, label }) => <DisplayOption key={value} name={`${panelId}-height`} label={label} checked={settings.listDensity === value} onChange={() => setListDensity(value)} />)}
      </div></fieldset>}
      {<fieldset><legend className="mb-2 text-xs font-medium text-muted">滚动方式</legend><div className="grid grid-cols-2 gap-1.5">
        <DisplayOption name={`${panelId}-scroll`} label="整页" checked={settings.listPageVerticalScroll} onChange={() => setListPageVerticalScroll(true)} />
        <DisplayOption name={`${panelId}-scroll`} label="列表" checked={!settings.listPageVerticalScroll} onChange={() => setListPageVerticalScroll(false)} />
      </div></fieldset>}
      {settings.listPageVerticalScroll && <fieldset><legend className="mb-2 text-xs font-medium text-muted">横向滚动条位置</legend><div className="grid grid-cols-2 gap-1.5">
        <DisplayOption name={`${panelId}-horizontal`} label="顶部" checked={settings.listHorizontalScrollbarPosition === 'top'} onChange={() => setListHorizontalScrollbarPosition('top')} />
        <DisplayOption name={`${panelId}-horizontal`} label="底部" checked={settings.listHorizontalScrollbarPosition === 'bottom'} onChange={() => setListHorizontalScrollbarPosition('bottom')} />
      </div></fieldset>}
    </section>}
  </div>
}

function DisplayOption({ name, label, checked, onChange }: { name: string; label: string; checked: boolean; onChange: () => void }) {
  return <label className={`relative cursor-pointer rounded-control border px-3 py-2 text-center text-sm transition focus-within:ring-2 focus-within:ring-brand ${checked ? 'border-brand bg-brand-surface font-medium text-brand' : 'border-border text-muted hover:border-brand/40'}`}>
    <input type="radio" name={name} aria-label={label} checked={checked} onChange={onChange} className="absolute inset-0 size-full cursor-pointer opacity-0" />{label}
  </label>
}
