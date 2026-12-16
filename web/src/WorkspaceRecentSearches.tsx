import { useEffect, useMemo, useRef, useState } from 'react'
import { History, Search, X } from 'lucide-react'
import { useDocumentDetailAccess } from './documentDetailAccessContext'

function readHistory(key: string) {
  if (!key) return []
  try {
    const entries: unknown = JSON.parse(sessionStorage.getItem(key) ?? '[]')
    return Array.isArray(entries) ? entries.filter((entry): entry is string => typeof entry === 'string' && Boolean(entry.trim())).slice(0, 8) : []
  } catch { return [] }
}

export function useRecentSearches(workspace: string, recordScope: string, searchScope: string) {
  const { currentUser, previewUser, workspaceViewKey } = useDocumentDetailAccess()
  const key = workspace && currentUser && !previewUser
    ? JSON.stringify(['pcm.search.v1', workspaceViewKey, currentUser.roles.map(role => role.code).sort(), workspace, recordScope, searchScope])
    : ''
  const stored = useMemo(() => readHistory(key), [key])
  const [history, setHistory] = useState({ key, entries: stored })
  const entries = history.key === key ? history.entries : stored
  const update = (next: string[]) => {
    if (!key) return
    setHistory({ key, entries: next })
    try {
      if (next.length) sessionStorage.setItem(key, JSON.stringify(next))
      else sessionStorage.removeItem(key)
    } catch { return }
  }
  const remember = (value: string) => {
    const term = value.trim()
    if (!term || term === entries[0] || term.length > 200) return
    update([term, ...entries.filter(entry => entry !== term)].slice(0, 8))
  }
  return { key, entries, update, remember }
}

export function WorkspaceRecentSearches({ history, onChoose, onDismiss }: {
  history: ReturnType<typeof useRecentSearches>
  onChoose: (value: string) => void
  onDismiss: () => void
}) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', outside, true)
    return () => document.removeEventListener('pointerdown', outside, true)
  }, [open])
  if (!history.entries.length) return <Search size={15} aria-hidden="true" className="shrink-0" />
  const remove = (entries: string[]) => {
    history.update(entries)
    if (!entries.length) { setOpen(false); onDismiss() }
    else trigger.current?.focus({ preventScroll: true })
  }
  return <div ref={root} className="relative shrink-0" onKeyDown={event => {
    if (open && event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation(); setOpen(false); onDismiss()
    }
    if (open && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault()
      const choices = Array.from(panel.current?.querySelectorAll<HTMLButtonElement>('[data-search-term]') ?? [])
      const current = choices.findIndex(button => button === document.activeElement)
      const index = event.key === 'ArrowDown' ? (current + 1) % choices.length : current < 1 ? choices.length - 1 : current - 1
      choices[index]?.focus({ preventScroll: true })
      choices[index]?.scrollIntoView({ block: 'nearest' })
    }
  }} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false) }}>
    <button type="button" ref={trigger} aria-label="最近搜索" title="最近搜索（当前范围）" aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen(value => !value)} className="grid h-7 w-5 place-items-center rounded text-brand hover:bg-brand-surface"><History size={15} /></button>
    {open && <div ref={panel} role="dialog" aria-label="最近搜索" className="ui-menu absolute -left-12 top-full z-40 mt-2 w-72 max-w-[calc(100vw-40px)] rounded-lg border border-border bg-surface p-1.5 text-sm shadow-popover">
      <div className="flex items-center justify-between px-2 py-1 text-xs text-muted"><span>最近搜索 · 当前范围</span><button type="button" className="rounded p-1 text-brand hover:bg-brand-surface" onClick={() => remove([])}>清空记录</button></div>
      <div className="max-h-[min(256px,35vh)] overflow-y-auto overscroll-contain">
        {history.entries.map(term => <div className="flex items-center rounded-control hover:bg-surface-muted" key={term}>
          <button type="button" data-search-term title={term} className="min-w-0 flex-1 truncate px-2 py-1.5 text-left text-ink" onClick={() => { setOpen(false); history.remember(term); onChoose(term) }}>{term}</button>
          <button type="button" aria-label={'删除搜索记录：' + term} className="grid size-7 shrink-0 place-items-center rounded hover:text-danger" onClick={() => remove(history.entries.filter(entry => entry !== term))}><X size={14} /></button>
        </div>)}
      </div>
    </div>}
  </div>
}
