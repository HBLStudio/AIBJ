import { ChevronDown, ChevronRight } from 'lucide-react'
import { DATA_WORKSPACE_ROW_HEIGHT } from './dataWorkspaceFill'
import { dataWorkspaceGroupLabel } from './dataWorkspaceGroup'

export function DataWorkspaceGroupHeader({
  groupKey,
  parts,
  count,
  collapsed,
  colSpan,
  onToggle,
}: {
  groupKey: string
  parts: string[]
  count: number
  collapsed: boolean
  colSpan: number
  onToggle: () => void
}) {
  const label = parts.length > 0 ? parts.map((part) => part || '空').join(' / ') : dataWorkspaceGroupLabel(groupKey)
  const showChips = parts.length > 1
  return (
    <tr className="bg-surface-muted" style={{ height: DATA_WORKSPACE_ROW_HEIGHT }}>
      <td colSpan={colSpan} className="border-b border-r border-border-subtle px-2.5">
        <button
          type="button"
          title={label}
          aria-expanded={!collapsed}
          aria-label={`${collapsed ? '展开' : '折叠'}分组${label}`}
          onClick={onToggle}
          className="inline-flex max-w-full items-center gap-1.5 text-sm font-medium text-ink"
        >
          {collapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
          {showChips ? (
            <span className="flex min-w-0 items-center gap-1 overflow-hidden">
              {parts.map((part, index) => (
                <span key={`${index}:${part}`} className="max-w-28 truncate rounded border border-[#d7e4e0] bg-white px-1.5 text-xs leading-5 text-ink">
                  {part || '空'}
                </span>
              ))}
            </span>
          ) : (
            <span className="min-w-0 truncate">{label}</span>
          )}
          <span className="shrink-0 text-xs font-normal text-muted">{count}</span>
        </button>
      </td>
    </tr>
  )
}
