import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { Check, ChevronDown, Search, UserRound } from 'lucide-react'
import { createPortal } from 'react-dom'
import { popupMenuPosition } from './popupMenuPosition'
import { HighlightedText } from './SearchHighlight'

export type PersonIdentity = {
  unionId?: string | null
  name: string
  avatarUrl?: string | null
}

function initials(name: string) {
  return name.trim().slice(0, 1) || '?'
}

function avatarSources(person: PersonIdentity) {
  const sources: string[] = []
  if (person.unionId) sources.push(`/api/users/${encodeURIComponent(person.unionId)}/avatar`)
  if (person.avatarUrl && person.avatarUrl !== sources[0]) sources.push(person.avatarUrl)
  return sources
}

export function PersonAvatar({ person, size = 'sm' }: { person: PersonIdentity; size?: 'xs' | 'sm' | 'md' }) {
  const sizeClass = size === 'md' ? 'size-9 text-sm' : size === 'xs' ? 'size-6 text-[10px]' : 'size-7 text-xs'
  const avatarPx = size === 'md' ? 36 : size === 'xs' ? 24 : 28
  const sources = avatarSources(person)
  const sourceKey = sources.join('\n')
  const [sourceIndex, setSourceIndex] = useState(0)
  useEffect(() => setSourceIndex(0), [sourceKey])
  const avatarSrc = sources[sourceIndex]
  return <span className={`grid shrink-0 place-items-center overflow-hidden rounded-full bg-[#e7ddc8] font-semibold text-[#725d37] ${sizeClass}`} title={person.name}>
    {avatarSrc ? <img src={avatarSrc} alt={`${person.name}头像`} width={avatarPx} height={avatarPx} loading="lazy" decoding="async" onError={() => setSourceIndex((index) => index + 1)} className="size-full object-cover" /> : person.name ? initials(person.name) : <UserRound size={size === 'md' ? 16 : 13} />}
  </span>
}

export function PersonBadge({ person, size = 'sm', highlightField }: { person: PersonIdentity; size?: 'xs' | 'sm' | 'md'; highlightField?: string }) {
  return <span className="inline-flex max-w-full min-w-0 items-center gap-2" title={person.name}>
    <PersonAvatar person={person} size={size} />
    <span className="min-w-0 truncate text-[#40525b]">{person.name ? (highlightField ? <HighlightedText text={person.name} field={highlightField} /> : person.name) : '未分配'}</span>
  </span>
}

type PersonKey = { unionId?: string | null; union_id?: string | null; name?: string }

export function personUnionId(person: PersonKey) {
  const value = person.unionId ?? person.union_id
  return typeof value === 'string' ? value.trim() : ''
}

export function uniquePeople<T extends PersonKey>(people: T[]): T[] {
  const seen = new Set<string>()
  return people.filter((person) => {
    const key = personUnionId(person)
    if (!key) return true
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

export function uniqueAssignees<T extends PersonKey>(people: T[], preferredUnionIds: string[] = []): T[] {
  const preferred = new Set(preferredUnionIds.map((id) => id.trim()).filter(Boolean))
  const unnamed: T[] = []
  const byName = new Map<string, T>()
  for (const person of uniquePeople(people)) {
    const name = typeof person.name === 'string' ? person.name.trim() : ''
    if (!name) {
      unnamed.push(person)
      continue
    }
    const current = byName.get(name)
    if (!current) {
      byName.set(name, person)
      continue
    }
    const currentId = personUnionId(current)
    const nextId = personUnionId(person)
    if (preferred.has(nextId) && !preferred.has(currentId)) byName.set(name, person)
    else if (!currentId && nextId) byName.set(name, person)
  }
  return [...byName.values(), ...unnamed]
}

export function quoteReviewCountLabel(count?: number | null) {
  const n = typeof count === 'number' && Number.isFinite(count) && count >= 0 ? Math.trunc(count) : 0
  return `审核中 ${n}`
}

export function QuoteReviewCountMark({ count }: { count?: number | null }) {
  return <span className="shrink-0 tabular-nums text-[11px] text-[#607078]">{quoteReviewCountLabel(count)}</span>
}

export function PersonPicker({
  value,
  options,
  onChange,
  ariaLabel,
  emptyLabel = '全部业务员',
  disabled = false,
  compact = false,
  size = 'default',
  zIndex = 80,
  selectedPerson,
  clearLabel,
}: {
  value: string
  options: PersonIdentity[]
  onChange: (value: string) => void
  ariaLabel: string
  emptyLabel?: string
  disabled?: boolean
  compact?: boolean
  size?: 'default' | 'detail' | 'cell'
  zIndex?: number
  selectedPerson?: PersonIdentity
  clearLabel?: string
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [menuStyle, setMenuStyle] = useState<CSSProperties>({})
  const rootRef = useRef<HTMLDivElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const people = useMemo(() => uniquePeople(options), [options])
  const selected = people.find((person) => person.unionId === value) ?? (selectedPerson?.unionId === value ? selectedPerson : undefined)
  useEffect(() => {
    if (!open) return
    const close = (event: MouseEvent) => {
      const target = event.target as Node
      if (!rootRef.current?.contains(target) && !menuRef.current?.contains(target)) setOpen(false)
    }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false) }
    window.addEventListener('mousedown', close)
    window.addEventListener('keydown', escape)
    return () => { window.removeEventListener('mousedown', close); window.removeEventListener('keydown', escape) }
  }, [open])
  useEffect(() => { if (!open) setQuery('') }, [open])
  useLayoutEffect(() => {
    if (!open || !rootRef.current) return
    const updatePosition = () => {
      const rect = rootRef.current?.getBoundingClientRect()
      if (!rect) return
      const width = Math.max(rect.width, 220)
      const position = popupMenuPosition(rect, { width: window.innerWidth, height: window.innerHeight }, { menuWidth: width, preferredHeight: 256, gap: 6 })
      setMenuStyle({
        position: 'fixed',
        left: position.left,
        width,
        maxHeight: position.maxHeight,
        zIndex,
        ...(position.placement === 'below' ? { top: position.top } : { bottom: position.bottom }),
      })
    }
    updatePosition()
    window.addEventListener('resize', updatePosition)
    window.addEventListener('scroll', updatePosition, true)
    return () => {
      window.removeEventListener('resize', updatePosition)
      window.removeEventListener('scroll', updatePosition, true)
    }
  }, [open, query, people, zIndex])
  const filtered = people.filter((person) => !query.trim() || person.name.toLowerCase().includes(query.trim().toLowerCase()))
  const triggerClass = compact
    ? 'flex h-8 w-full items-center gap-2 rounded-md border border-[#dce5e6] bg-white px-2 text-left text-xs text-[#40525b] hover:border-[#8fbcb0] disabled:cursor-not-allowed disabled:bg-[#f8fafb] disabled:opacity-50'
    : size === 'cell'
      ? 'flex h-8 w-full min-w-0 items-center gap-1.5 rounded border border-emerald-600/50 bg-white px-2 text-left text-xs text-ink outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-50'
    : size === 'detail'
      ? 'flex h-11 w-full items-center gap-2 rounded-lg border border-[#cbdad5] bg-white px-3 text-left text-sm text-[#30434a] outline-none hover:border-[#087f68] focus:ring-2 focus:ring-[#087f68]/10 disabled:cursor-not-allowed disabled:opacity-50'
      : 'flex h-9 w-full items-center gap-2 rounded-md border border-[#dce5e6] bg-white px-2 text-left text-sm text-[#40525b] hover:border-[#8fbcb0] disabled:cursor-not-allowed disabled:opacity-50'
  const menu = open ? createPortal(<div ref={menuRef} role="listbox" aria-label={ariaLabel} style={menuStyle} className="max-h-64 overflow-y-auto rounded-md border border-[#d7e0df] bg-white p-1 shadow-xl shadow-[#17352b]/10">
    <label className="m-1 flex h-8 items-center gap-1.5 rounded border border-[#dce5e6] px-2 text-[#607078]"><Search size={14} /><input autoFocus value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索人员" aria-label="搜索人员" className="min-w-0 flex-1 bg-transparent text-xs text-[#40525b] outline-none" /></label>
    {!clearLabel && <button type="button" role="option" aria-selected={!value} onClick={() => { onChange(''); setOpen(false) }} className="flex w-full items-center gap-2 rounded px-2 py-2 text-left text-sm text-[#607078] hover:bg-[#f2f8f5]">{emptyLabel}{!value && <Check size={14} className="ml-auto text-[#087f68]" />}</button>}
    {filtered.map((person) => <button type="button" role="option" aria-selected={person.unionId === value} key={person.unionId ?? person.name} onClick={() => { onChange(person.unionId ?? ''); setOpen(false) }} className="flex w-full items-center gap-2 rounded px-2 py-2 text-left text-sm text-[#40525b] hover:bg-[#f2f8f5]"><PersonBadge person={person} size="xs" />{person.unionId === value && <Check size={14} className="ml-auto text-[#087f68]" />}</button>)}
    {!filtered.length && <p className="px-2 py-3 text-center text-xs text-[#607078]">未找到人员</p>}
    {clearLabel && value && <div className="mt-1 border-t border-[#dce5e6] pt-1"><button type="button" role="option" aria-selected={false} onClick={() => { onChange(''); setOpen(false) }} className="flex w-full items-center rounded px-2 py-2 text-left text-xs text-danger hover:bg-danger-surface">{clearLabel}</button></div>}
  </div>, document.body) : null
  return <div ref={rootRef} className={size === 'cell' ? 'relative min-w-0 w-full' : compact ? 'relative w-44' : 'relative min-w-36'}>
    <button type="button" aria-haspopup="listbox" aria-expanded={open} aria-label={ariaLabel} disabled={disabled} onClick={() => { if (!disabled) setOpen((current) => !current) }} className={triggerClass}>
      {selected ? <PersonBadge person={selected} size="xs" /> : <span className="flex-1 text-[#607078]">{emptyLabel}</span>}<ChevronDown size={14} className="ml-auto shrink-0 text-[#607078]" />
    </button>
    {menu}
  </div>
}
