import { useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'

export const PRODUCTION_COMPACT_ACTION_WIDTH = 100

export function useProductionActionColumn(unionId?: string | null) {
  const key = 'aibj.production-actions-expanded.v1:' + encodeURIComponent(unionId || 'anonymous')
  const read = () => { try { return localStorage.getItem(key) === 'true' } catch { return false } }
  const [state, setState] = useState(() => ({ key, expanded: read() }))
  const expanded = state.key === key ? state.expanded : read()
  const toggle = () => {
    const next = !expanded
    setState({ key, expanded: next })
    try { localStorage.setItem(key, String(next)) } catch { /* The switch still works without browser storage. */ }
  }
  return { expanded, toggle }
}

export function ProductionActionColumnToggle({ expanded, onToggle }: { expanded: boolean; onToggle: () => void }) {
  const Icon = expanded ? ChevronRight : ChevronLeft
  return <button type="button" aria-label={expanded ? '收起操作列' : '展开操作列'} aria-expanded={expanded} title={expanded ? '收起后仅显示提交和历史记录' : '展开显示全部操作'} onClick={(event) => { event.stopPropagation(); onToggle() }} onDoubleClick={(event) => event.stopPropagation()} className="inline-flex min-h-8 items-center justify-center gap-1 rounded px-1 text-xs text-[#526770] hover:bg-[#e8f5ef] focus-visible:outline-2 focus-visible:outline-[#087f68]">
    <span>操作</span><Icon size={14} aria-hidden="true" />
  </button>
}
