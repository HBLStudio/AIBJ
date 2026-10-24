import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { Calendar, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react'
import { popupMenuPosition } from './popupMenuPosition'
import { currentShanghaiMonth, parseMonthValue, shiftMonthValue, toMonthValue } from './monthFieldModel'

export function MonthField({ label, value, onChange, disabled = false, autoFocus = false }: {
  label: string
  value: string
  onChange: (value: string) => void
  disabled?: boolean
  autoFocus?: boolean
}) {
  const popupId = useId()
  const today = currentShanghaiMonth()
  const selected = parseMonthValue(value)
  const [open, setOpen] = useState(false)
  const [focusedMonth, setFocusedMonth] = useState(value || today)
  const [popupStyle, setPopupStyle] = useState<CSSProperties>({})
  const wrapperRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const popupRef = useRef<HTMLDivElement>(null)
  const monthRefs = useRef(new Map<string, HTMLButtonElement>())
  const viewYear = parseMonthValue(focusedMonth)?.year ?? Number(today.slice(0, 4))
  const close = useCallback(() => {
    setOpen(false)
    triggerRef.current?.focus()
  }, [])
  const choose = (next: string) => { onChange(next); close() }

  useLayoutEffect(() => {
    if (!open || disabled) return
    const position = () => {
      const rect = wrapperRef.current?.getBoundingClientRect()
      if (!rect) return
      const width = Math.min(288, window.innerWidth - 24)
      const next = popupMenuPosition(rect, { width: window.innerWidth, height: window.innerHeight }, { menuWidth: width, preferredHeight: 280, gap: 6, margin: 12 })
      setPopupStyle({ position: 'fixed', width, left: next.left, maxHeight: next.maxHeight, overflowY: 'auto', zIndex: 160, ...(next.placement === 'below' ? { top: next.top } : { bottom: next.bottom }) })
    }
    position()
    window.addEventListener('resize', position)
    window.addEventListener('scroll', position, true)
    return () => { window.removeEventListener('resize', position); window.removeEventListener('scroll', position, true) }
  }, [open, disabled])

  useEffect(() => {
    if (!open || disabled) return
    const frame = requestAnimationFrame(() => monthRefs.current.get(focusedMonth)?.focus())
    return () => cancelAnimationFrame(frame)
  }, [open, disabled, focusedMonth])

  useEffect(() => {
    if (!open || disabled) return
    const outside = (event: Event) => {
      const target = event.target as Node
      if (!wrapperRef.current?.contains(target) && !popupRef.current?.contains(target)) setOpen(false)
    }
    const keydown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      close()
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    document.addEventListener('keydown', keydown, true)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
      document.removeEventListener('keydown', keydown, true)
    }
  }, [open, disabled, close])

  const navigate = (event: KeyboardEvent<HTMLButtonElement>, month: number) => {
    const offsets: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -4, ArrowDown: 4, PageUp: -12, PageDown: 12, Home: -(month - 1) % 4, End: 3 - (month - 1) % 4 }
    const offset = offsets[event.key]
    if (offset == null) return
    event.preventDefault()
    setFocusedMonth(shiftMonthValue(toMonthValue(viewYear, month), offset))
  }

  return <div ref={wrapperRef} className="relative min-w-0">
    <button ref={triggerRef} type="button" aria-label={label} aria-haspopup="dialog" aria-expanded={open && !disabled} aria-controls={open && !disabled ? popupId : undefined} autoFocus={autoFocus} disabled={disabled}
      onClick={() => { setFocusedMonth(selected ? value : today); setOpen((current) => !current) }}
      className="flex h-9 w-full items-center gap-2.5 rounded-md border border-[#dce5e6] bg-white px-3 text-sm text-[#2a3c45] outline-none transition hover:border-[#8fbcb0] focus-visible:border-[#79b8a7] focus-visible:ring-2 focus-visible:ring-[#d9f1e8] disabled:cursor-not-allowed disabled:opacity-50">
      <Calendar size={16} className="shrink-0 text-[#84978f]" aria-hidden="true" />
      <span className={`flex-1 text-left ${selected ? 'tabular-nums' : 'text-[#8a999f]'}`}>{selected ? `${selected.year}年${selected.month}月` : '请选择月份'}</span>
      <ChevronDown size={15} className={`shrink-0 text-[#84978f] transition ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
    </button>
    {open && !disabled && createPortal(<div id={popupId} ref={popupRef} role="dialog" aria-label={`${label}选择`} style={popupStyle}
      onKeyDown={(event) => {
        if (event.key !== 'Tab') return
        const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button')).filter((button) => !button.disabled && button.tabIndex >= 0)
        if (event.target === (event.shiftKey ? buttons[0] : buttons.at(-1))) { setOpen(false); triggerRef.current?.focus() }
      }}
      className="rounded-xl border border-[#dce5e6] bg-white p-3 shadow-xl shadow-[#17352b]/15">
      <div className="mb-3 flex items-center justify-between">
        <button type="button" aria-label="上一年" title="上一年" disabled={viewYear === 1} onClick={() => setFocusedMonth(shiftMonthValue(focusedMonth, -12))} className="grid size-8 place-items-center rounded-md text-[#607078] outline-none hover:bg-[#eef8f5] hover:text-[#087f68] focus-visible:ring-2 focus-visible:ring-[#79b8a7] disabled:opacity-30"><ChevronLeft size={17} /></button>
        <strong aria-live="polite" className="text-sm font-semibold tabular-nums text-[#2a3c45]">{viewYear}年</strong>
        <button type="button" aria-label="下一年" title="下一年" disabled={viewYear === 9999} onClick={() => setFocusedMonth(shiftMonthValue(focusedMonth, 12))} className="grid size-8 place-items-center rounded-md text-[#607078] outline-none hover:bg-[#eef8f5] hover:text-[#087f68] focus-visible:ring-2 focus-visible:ring-[#79b8a7] disabled:opacity-30"><ChevronRight size={17} /></button>
      </div>
      <div role="grid" aria-label={`${viewYear}年月份`} className="space-y-2">
        {[0, 4, 8].map((start) => <div role="row" key={start} className="grid grid-cols-4 gap-2">{Array.from({ length: 4 }, (_, index) => start + index + 1).map((month) => {
          const monthValue = toMonthValue(viewYear, month)
          const active = monthValue === value
          return <button key={month} ref={(node) => { if (node) monthRefs.current.set(monthValue, node); else monthRefs.current.delete(monthValue) }} type="button" role="gridcell" aria-label={`${viewYear}年${month}月`} aria-selected={active} aria-current={monthValue === today ? 'date' : undefined} tabIndex={monthValue === focusedMonth ? 0 : -1}
            onClick={() => choose(monthValue)} onKeyDown={(event) => navigate(event, month)}
            className={`h-10 rounded-lg text-sm outline-none transition focus-visible:ring-2 focus-visible:ring-[#79b8a7] focus-visible:ring-offset-2 ${active ? 'bg-[#087f68] font-semibold text-white hover:bg-[#066b58]' : 'text-[#40525b] hover:bg-[#edf6ef] hover:text-[#087f68]'} ${monthValue === today && !active ? 'ring-1 ring-inset ring-[#8fbcb0]' : ''}`}>{month}月</button>
        })}</div>)}
      </div>
      <footer className="mt-3 flex items-center justify-between border-t border-[#edf1f2] pt-2 text-xs">
        <button type="button" disabled={!value} onClick={() => choose('')} className="rounded-md px-2 py-1.5 text-[#607078] outline-none hover:bg-[#f4f7f6] hover:text-[#a94a36] focus-visible:ring-2 focus-visible:ring-[#79b8a7] disabled:opacity-40">清除</button>
        <button type="button" onClick={() => choose(today)} className="rounded-md px-2 py-1.5 font-medium text-[#087f68] outline-none hover:bg-[#eef8f5] focus-visible:ring-2 focus-visible:ring-[#79b8a7]">本月</button>
      </footer>
    </div>, document.body)}
  </div>
}
