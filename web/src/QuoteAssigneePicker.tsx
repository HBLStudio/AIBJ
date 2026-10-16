import { useEffect, useRef, useState } from 'react'
import { Check, ChevronDown } from 'lucide-react'
import { PersonAvatar, QuoteReviewCountMark, uniqueAssignees } from './PersonBadge'

export type QuoteAssigneeOption = { unionId: string; name: string; avatarUrl?: string | null; quoteReviewCount?: number }

function defaultBadge(unionId: string, defaultUnionId?: string) {
  if (!defaultUnionId || unionId !== defaultUnionId) return null
  return <span className="rounded bg-[#fff4d9] px-1.5 py-0.5 text-[11px] font-medium text-[#9a6a18]">默认</span>
}

export function QuoteAssigneePicker({
  value,
  options,
  defaultUnionId = '',
  onChange,
  disabled = false,
  triggerAriaLabel,
  listAriaLabel = '选择报价员',
}: {
  value: string
  options: QuoteAssigneeOption[]
  defaultUnionId?: string
  onChange: (value: string) => void
  disabled?: boolean
  triggerAriaLabel?: string
  listAriaLabel?: string
}) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const people = uniqueAssignees(options, [value, defaultUnionId])
  const selected = people.find((user) => user.unionId === value)
  useEffect(() => {
    if (!open) return
    const close = (event: MouseEvent) => { if (!rootRef.current?.contains(event.target as Node)) setOpen(false) }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false) }
    window.addEventListener('mousedown', close)
    window.addEventListener('keydown', escape)
    return () => { window.removeEventListener('mousedown', close); window.removeEventListener('keydown', escape) }
  }, [open])
  return <div ref={rootRef} className="relative mt-1.5">
    <button type="button" aria-label={triggerAriaLabel} aria-haspopup="listbox" aria-expanded={open} disabled={disabled || !people.length} onClick={() => setOpen((current) => !current)} className="flex h-10 w-full items-center gap-2 rounded-md border border-[#dce5e6] bg-white px-3 text-left text-sm text-[#40525b] hover:border-[#6fb9aa] disabled:cursor-not-allowed disabled:opacity-50">
      {selected ? <><PersonAvatar person={selected} size="xs" /><span className="min-w-0 flex-1 truncate">{selected.name}</span><QuoteReviewCountMark count={selected.quoteReviewCount} />{defaultBadge(selected.unionId, defaultUnionId)}</> : <span className="flex-1 text-[#607078]">请选择报价员</span>}
      <ChevronDown size={14} className="ml-auto shrink-0 text-[#607078]" />
    </button>
    {open && <div role="listbox" aria-label={listAriaLabel} className="mt-1 max-h-52 overflow-y-auto rounded-md border border-[#d7e0df] bg-white p-1 shadow-inner shadow-[#17352b]/5">
      {people.map((user) => <button type="button" role="option" aria-selected={user.unionId === value} key={user.unionId || user.name} onClick={() => { onChange(user.unionId); setOpen(false) }} className={`flex w-full items-center gap-2 rounded px-2.5 py-2 text-left text-sm ${user.unionId === value ? 'bg-[#edf8f3] text-[#087f68]' : 'text-[#40525b] hover:bg-[#f2f8f5]'}`}>
        <PersonAvatar person={user} size="sm" />
        <span className="min-w-0 flex-1 truncate">{user.name}</span>
        <QuoteReviewCountMark count={user.quoteReviewCount} />
        {defaultBadge(user.unionId, defaultUnionId)}
        {user.unionId === value && <Check size={14} className="shrink-0 text-[#087f68]" />}
      </button>)}
      {!people.length && <p className="px-2.5 py-4 text-center text-xs text-[#607078]">暂无可选报价员</p>}
    </div>}
  </div>
}
