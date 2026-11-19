import { useId } from 'react'
import { SlidersHorizontal, TableProperties } from 'lucide-react'
import type { WorkspaceFilterInteractionMode } from './workspaceFilterMode'

export function WorkspaceFilterModeSettings({ mode, onChange }: {
  mode: WorkspaceFilterInteractionMode
  onChange: (mode: WorkspaceFilterInteractionMode) => void
}) {
  const name = useId()
  return <fieldset>
    <legend className="mb-2 text-xs font-medium text-muted">筛选排序方式</legend>
    <div className="space-y-1.5">
      {([
        { value: 'header', label: '表头筛选排序', description: '在字段表头设置筛选和排序', Icon: TableProperties },
        { value: 'multidimensional', label: '多维表格筛选排序', description: '在工具栏集中设置筛选和多级排序', Icon: SlidersHorizontal },
      ] as const).map(({ value, label, description, Icon }) => <label key={value} className={`relative flex cursor-pointer items-start gap-2 rounded-control border px-2.5 py-2 focus-within:ring-2 focus-within:ring-brand ${mode === value ? 'border-brand bg-brand-surface text-brand' : 'border-border text-muted hover:border-brand/40'}`}>
        <input type="radio" name={name} aria-label={label} checked={mode === value} onChange={() => onChange(value)} className="mt-0.5 shrink-0 accent-[#087f68]" />
        <Icon size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
        <span className="min-w-0"><span className="block text-[13px] font-medium leading-5">{label}</span><span className="mt-0.5 block text-xs leading-4 text-muted">{description}</span></span>
      </label>)}
    </div>
  </fieldset>
}
