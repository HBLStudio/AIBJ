import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import { createPortal } from 'react-dom'
import { ChevronRight, Search, X } from 'lucide-react'
import { RANK_LIMIT, UNASSIGNED_RANK_COLOR, isUnassignedRankName, topRanked, type OverviewRankItem } from './businessOverviewModel'
import { PersonBadge } from './PersonBadge'

type RankedItem = OverviewRankItem & { rank: number }

export function RankRows({
  items,
  peak,
  color,
  showPeople,
}: {
  items: RankedItem[]
  peak: number
  color: string
  showPeople?: boolean
}) {
  return <ol className="space-y-2.5">
    {items.map((item) => {
      const unassigned = isUnassignedRankName(item.name)
      const barColor = unassigned ? UNASSIGNED_RANK_COLOR : color
      return <li key={`${item.unionId ?? item.name}:${item.rank}`} data-unassigned={unassigned ? 'true' : undefined} className="grid grid-cols-[1.75rem_minmax(0,1fr)_2.75rem] items-center gap-2 text-sm">
        <span className="text-xs tabular-nums text-[#607078]">{item.rank}</span>
        <div className="min-w-0">
          {unassigned
            ? <span className="block truncate text-[#607078]" title={item.name}>{item.name}</span>
            : showPeople
              ? <PersonBadge person={{ unionId: item.unionId, name: item.name, avatarUrl: item.avatarUrl }} size="xs" />
              : <span className="block truncate text-[#40525b]" title={item.name}>{item.name}</span>}
          <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-[#eef3f3]">
            <span className="block h-full rounded-full" style={{ width: `${(item.total / peak) * 100}%`, background: barColor }} />
          </span>
        </div>
        <span className={`text-right font-semibold tabular-nums ${unassigned ? 'text-[#607078]' : 'text-[#263c43]'}`}>{item.total}</span>
      </li>
    })}
  </ol>
}

function stopPortalBubble(event: { stopPropagation: () => void }) {
  event.stopPropagation()
}

export function RankDialog({
  title,
  items,
  color,
  showPeople,
  onClose,
}: {
  title: string
  items: OverviewRankItem[]
  color: string
  showPeople?: boolean
  onClose: () => void
}) {
  const dialogRef = useRef<HTMLElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const openerRef = useRef<Element | null>(null)
  const [query, setQuery] = useState('')
  const peak = Math.max(1, ...items.map((item) => item.total))
  const ranked = useMemo(() => items.map((item, index) => ({ ...item, rank: index + 1 })), [items])
  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (!needle) return ranked
    return ranked.filter((item) => item.name.toLowerCase().includes(needle))
  }, [query, ranked])
  const showSearch = items.length > RANK_LIMIT

  useEffect(() => {
    openerRef.current = document.activeElement
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    ;(showSearch ? searchRef.current : closeRef.current)?.focus()
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        onClose()
        return
      }
      if (event.key !== 'Tab' || !dialogRef.current) return
      const focusable = [...dialogRef.current.querySelectorAll<HTMLElement>('button, input')].filter((node) => !node.hasAttribute('disabled'))
      if (focusable.length === 0) return
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.body.style.overflow = previousOverflow
      if (openerRef.current instanceof HTMLElement) openerRef.current.focus()
    }
  }, [onClose, showSearch])

  const dismiss = (event: MouseEvent) => {
    event.stopPropagation()
    onClose()
  }

  return createPortal(
    <div
      className="ui-overlay fixed inset-0 z-[120] grid place-items-center p-4"
      role="presentation"
      onMouseDown={stopPortalBubble}
      onClick={(event) => { event.stopPropagation(); if (event.target === event.currentTarget) onClose() }}
    >
      <section
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="overview-rank-dialog-title"
        aria-describedby="overview-rank-dialog-count"
        className="ui-dialog flex max-h-[min(720px,calc(100vh-32px))] w-full max-w-[520px] flex-col overflow-hidden rounded-xl border border-[#dce5e6] bg-white shadow-2xl shadow-[#17352b]/20"
        style={{ borderTopColor: color, borderTopWidth: 3 }}
        onMouseDown={stopPortalBubble}
        onClick={stopPortalBubble}
      >
        <header className="flex items-center justify-between gap-3 border-b border-[#edf1f2] px-5 py-4">
          <div className="min-w-0">
            <h2 id="overview-rank-dialog-title" className="truncate text-base font-semibold text-[#263c43]">{title}</h2>
            <p id="overview-rank-dialog-count" className="mt-0.5 text-xs tabular-nums text-[#607078]">
              {query.trim() ? `共 ${items.length} 项 · 显示 ${visible.length} 项` : `共 ${items.length} 项`}
            </p>
          </div>
          <button ref={closeRef} type="button" aria-label="关闭" title="关闭" onClick={dismiss} className="grid size-8 shrink-0 place-items-center rounded-md text-[#607078] hover:bg-[#f3f6f5]"><X size={17} /></button>
        </header>
        {showSearch ? <div className="border-b border-[#edf1f2] px-5 py-3">
          <label className="flex items-center gap-2 rounded-md border border-[#dce5e6] bg-[#fbfcfc] px-3 py-2 focus-within:border-[#6fb9aa]">
            <Search size={14} className="shrink-0 text-[#607078]" />
            <input
              ref={searchRef}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              aria-label={`${title}筛选`}
              placeholder="筛选名称"
              className="min-w-0 flex-1 bg-transparent text-sm text-[#263c43] outline-none"
            />
          </label>
        </div> : null}
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {visible.length === 0 ? <p className="py-8 text-center text-sm text-[#607078]">没有匹配</p> : <RankRows items={visible} peak={peak} color={color} showPeople={showPeople} />}
        </div>
      </section>
    </div>,
    document.body,
  )
}

export function RankList({
  title,
  items,
  color,
  showPeople,
}: {
  title: string
  items: OverviewRankItem[]
  color: string
  showPeople?: boolean
}) {
  const [open, setOpen] = useState(false)
  const ranked = topRanked(items).map((item, index) => ({ ...item, rank: index + 1 }))
  const peak = Math.max(1, ...items.map((item) => item.total))
  const canOpen = items.length > 0

  return <section aria-label={title} className={`relative isolate rounded-lg border border-[#dce5e6] bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.035)] ${canOpen ? 'hover:border-[#b7c9c6] hover:shadow-sm' : ''}`}>
    {canOpen ? <button
      type="button"
      className="absolute inset-0 z-0 cursor-pointer rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#087f68]"
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-label={`查看全部${title}`}
      onClick={() => setOpen(true)}
    /> : null}
    <div className="relative z-10 pointer-events-none">
      <div className="flex items-center gap-2">
        <h2 className="min-w-0 flex-1 truncate text-sm font-semibold text-[#263c43]">{title}</h2>
        {items.length > RANK_LIMIT ? <span className="text-xs tabular-nums text-[#607078]">{items.length}</span> : null}
        {canOpen ? <ChevronRight size={16} className="shrink-0 text-[#c0cbce]" /> : null}
      </div>
      {ranked.length === 0 ? null : <div className="mt-3"><RankRows items={ranked} peak={peak} color={color} showPeople={showPeople} /></div>}
    </div>
    {open ? <RankDialog title={title} items={items} color={color} showPeople={showPeople} onClose={() => setOpen(false)} /> : null}
  </section>
}
