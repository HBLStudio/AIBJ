import { useEffect, useRef, useState } from 'react'
import { formatMoneyNumber } from '../../shared/decimal'
import { laborFeeTotalAmount, laborFeeTotalItems } from '../../shared/labor-fee-total'
import type { QuoteCalculation } from '../../shared/quote-calculation'

const COLUMN_COUNT = 2

export function LaborFeeTotalTrigger({ calculation }: { calculation: QuoteCalculation | null }) {
  const items = laborFeeTotalItems(calculation)
  const total = laborFeeTotalAmount(calculation)
  const signature = items.map((item) => `${item.key}:${item.amount}`).join('|')
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(() => new Set())
  const dragStateRef = useRef<{ startIndex: number; moved: boolean } | null>(null)

  useEffect(() => {
    setSelectedKeys(new Set())
    dragStateRef.current = null
  }, [signature])

  useEffect(() => {
    const clearDrag = () => { dragStateRef.current = null }
    window.addEventListener('pointerup', clearDrag)
    window.addEventListener('pointercancel', clearDrag)
    return () => {
      window.removeEventListener('pointerup', clearDrag)
      window.removeEventListener('pointercancel', clearDrag)
    }
  }, [])

  const selectRange = (startIndex: number, endIndex: number) => {
    const startRow = Math.floor(startIndex / COLUMN_COUNT)
    const startColumn = startIndex % COLUMN_COUNT
    const endRow = Math.floor(endIndex / COLUMN_COUNT)
    const endColumn = endIndex % COLUMN_COUNT
    const next = new Set<string>()
    for (let row = Math.min(startRow, endRow); row <= Math.max(startRow, endRow); row += 1) {
      for (let column = Math.min(startColumn, endColumn); column <= Math.max(startColumn, endColumn); column += 1) {
        const cell = items[row * COLUMN_COUNT + column]
        if (cell) next.add(cell.key)
      }
    }
    setSelectedKeys(next)
  }

  const toggleCell = (index: number) => {
    const cell = items[index]
    if (!cell) return
    setSelectedKeys((current) => {
      const next = new Set(current)
      if (next.has(cell.key)) next.delete(cell.key)
      else next.add(cell.key)
      return next
    })
  }

  const rootRef = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const selectedItems = items.filter((item) => selectedKeys.has(item.key))
  const selectedTotal = selectedItems.reduce((sum, item) => sum + item.amount, 0)

  return (
    <div
      ref={rootRef}
      className="relative hover:z-[41] focus-within:z-[41]"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocusCapture={() => setOpen(true)}
      onBlurCapture={(event) => {
        const next = event.relatedTarget
        if (next instanceof Node && rootRef.current?.contains(next)) return
        setOpen(false)
      }}
    >
      <button
        type="button"
        data-labor-fee-total
        aria-label="查看总工费并选择金额"
        aria-describedby="labor-fee-total-detail"
        aria-expanded={open}
        title="查看总工费并框选金额"
        className="inline-flex items-center gap-2 rounded-md border border-[#9bd6c4] bg-[#f0fdf8] px-2.5 py-1.5 text-[13px] text-[#047857] outline-none transition hover:-translate-y-px hover:border-[#0f9f75] hover:bg-[#dcfce7] hover:shadow-[0_2px_8px_rgba(15,159,117,0.16)] focus-visible:shadow-[0_0_0_3px_rgba(15,159,117,0.18)]"
      >
        <span>总工费</span>
        <strong className="text-sm tabular-nums text-[#047857]">{formatMoneyNumber(total)} 元</strong>
      </button>
      <div
        id="labor-fee-total-detail"
        role="tooltip"
        hidden={!open}
        className={`absolute right-0 top-full z-40 w-[min(22.5rem,calc(100vw-2rem))] pt-2 text-left ${open ? '' : 'pointer-events-none'}`}
      >
        <div className="rounded-lg border border-[#dce5e6] bg-white p-3.5 shadow-lg">
          <strong className="block text-sm font-semibold text-[#1f2937]">工费合计</strong>
          <div className="mt-2.5 grid max-h-[260px] grid-cols-2 gap-1 overflow-y-auto" role="grid" aria-label="总工费分项">
            {items.map((item, index) => (
              <button
                key={item.key}
                type="button"
                role="gridcell"
                aria-selected={selectedKeys.has(item.key)}
                className={`flex min-w-0 select-none items-center justify-between gap-2 rounded border px-2 py-1.5 text-left text-[13px] leading-snug ${selectedKeys.has(item.key) ? 'border-[#2563eb] bg-[#dbeafe] shadow-[inset_0_0_0_1px_rgba(37,99,235,0.12)]' : 'border-transparent bg-[#f8fafb] hover:border-[#93c5fd] hover:bg-[#eff6ff]'}`}
                onPointerDown={(event) => {
                  if (event.button !== 0) return
                  event.preventDefault()
                  dragStateRef.current = { startIndex: index, moved: false }
                }}
                onPointerEnter={() => {
                  const drag = dragStateRef.current
                  if (!drag || drag.startIndex === index) return
                  drag.moved = true
                  selectRange(drag.startIndex, index)
                }}
                onPointerUp={() => {
                  const drag = dragStateRef.current
                  if (!drag) return
                  if (!drag.moved) toggleCell(index)
                  dragStateRef.current = null
                }}
                onKeyDown={(event) => {
                  if (event.key !== 'Enter' && event.key !== ' ') return
                  event.preventDefault()
                  toggleCell(index)
                }}
              >
                <span className="min-w-0 truncate text-[#607078]">{item.label}</span>
                <strong className="shrink-0 tabular-nums text-[#1f2937]">{formatMoneyNumber(item.amount)} 元</strong>
              </button>
            ))}
          </div>
          <div className="mt-2.5 flex items-center justify-between gap-2.5 border-t border-[#dce5e6] pt-2.5 text-xs text-[#607078]" aria-live="polite">
            <span>已选 {selectedItems.length} 项</span>
            <strong className="text-[13px] tabular-nums text-[#0f766e]">合计 {formatMoneyNumber(selectedTotal)} 元</strong>
          </div>
        </div>
      </div>
    </div>
  )
}
