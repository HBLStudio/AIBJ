import { ArrowDown, ArrowUp, ChevronDown, RotateCcw, Search, X } from 'lucide-react'
import { useState } from 'react'
import type { WorkspaceColumnFilter, WorkspaceColumnFilterMeta } from './workspaceListModel'
import { displayContractStatus } from './contractStatus'
import { applyWorkspaceStatusFilterDraft, workspaceStatusFilterDraft, type WorkspaceStatusFilterDraft } from './workspaceStatusColumn'
import { UiButton } from './UiButton'

function StatusValuePicker({ label, options, value, displayValue, onChange }: {
  label: string
  options: string[]
  value: WorkspaceStatusFilterDraft
  displayValue: (value: string) => string
  onChange: (next: WorkspaceStatusFilterDraft) => void
}) {
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const mode = value.empty ?? 'values'
  const visible = options.filter((option) => displayValue(option).toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()))
  const visibleSelected = visible.length > 0 && visible.every((option) => value.values.includes(option))
  const summary = value.values.length ? value.values.map(displayValue).join('、') : `全部${label}`
  const toggle = (option: string) => onChange({ values: value.values.includes(option) ? value.values.filter((item) => item !== option) : [...value.values, option] })

  return <section className="space-y-2.5 border-t border-[#edf1f2] pt-3 first:border-t-0 first:pt-0">
    <p className="text-xs font-medium text-[#607078]">{label}</p>
    <div className="grid grid-cols-3 gap-1 rounded-md bg-[#f4f7f7] p-1">
      {([['values', '按选项'], ['empty', '为空'], ['not_empty', '不为空']] as const).map(([nextMode, text]) => <button key={nextMode} type="button" aria-pressed={mode === nextMode} onClick={() => onChange({ values: value.values, empty: nextMode === 'values' ? undefined : nextMode })} className={`h-8 rounded px-1 text-xs font-medium ${mode === nextMode ? 'bg-white text-[#087f68] shadow-sm' : 'text-[#607078] hover:bg-white/75'}`}>{text}</button>)}
    </div>
    {mode === 'values' && <div className="relative">
      <button type="button" aria-haspopup="listbox" aria-expanded={open} aria-label={label} onClick={() => setOpen((current) => !current)} className={`flex h-9 w-full items-center gap-2 rounded-md border px-2.5 text-left text-sm ${open ? 'border-[#6fb9aa] ring-2 ring-[#d9f3eb]' : 'border-[#dce5e6] hover:border-[#9acabc]'}`}>
        <span className={`min-w-0 flex-1 truncate ${value.values.length ? 'text-[#2a3c45]' : 'text-[#607078]'}`}>{summary}</span>
        {value.values.length > 0 && <span className="shrink-0 rounded-full bg-[#eaf8f3] px-1.5 text-[11px] font-medium text-[#087f68]">{value.values.length}</span>}
        <ChevronDown size={14} className={`shrink-0 text-[#8aa19a] transition ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && <div className="mt-1.5 rounded-md border border-[#edf1f2] bg-white p-1 shadow-sm">
        <label className="mb-1 flex h-8 items-center gap-2 rounded border border-[#dce5e6] px-2 text-[#7c8b90]"><Search size={13} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={`搜索${label}`} aria-label={`搜索${label}`} className="min-w-0 flex-1 bg-transparent text-xs text-[#2a3c45] outline-none" /></label>
        <div role="group" aria-label={`${label}候选值`} className="max-h-36 overflow-y-auto">
          <label className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-xs font-semibold text-[#40525b] hover:bg-[#f5f9f7]"><input type="checkbox" checked={visibleSelected} onChange={(event) => onChange({ values: event.target.checked ? [...new Set([...value.values, ...visible])] : value.values.filter((item) => !visible.includes(item)) })} className="size-3.5 accent-[#087f68]" />{search.trim() ? '选择全部搜索结果' : '全选'}</label>
          {visible.map((option) => <label key={option} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm text-[#40525b] hover:bg-[#f5f9f7]"><input type="checkbox" checked={value.values.includes(option)} onChange={() => toggle(option)} className="size-3.5 accent-[#087f68]" />{displayValue(option)}</label>)}
          {visible.length === 0 && <div className="px-2 py-3 text-center text-xs text-[#607078]">没有匹配的候选值</div>}
        </div>
      </div>}
    </div>}
  </section>
}

export function WorkspaceStatusFilterMenu({ workflowField = 'status', filters, sortField, sortDirection, fieldMeta, style, workflowValueLabel, onFilter, onSort, onClose }: {
  workflowField?: string
  filters: WorkspaceColumnFilter[]
  sortField: string
  sortDirection?: 'asc' | 'desc'
  fieldMeta: Map<string, WorkspaceColumnFilterMeta>
  style: { left: number; top: number; maxHeight?: number }
  workflowValueLabel?: (value: string) => string
  onFilter: (field: string, filter: Omit<WorkspaceColumnFilter, 'field'>) => void
  onSort: (field: string, direction: 'asc' | 'desc' | null) => void
  onClose: () => void
}) {
  const fields = [{ id: workflowField, label: '流程状态' }, { id: 'orderStatus', label: '下单状态' }]
  const [sortBy, setSortBy] = useState(sortField === 'orderStatus' ? 'orderStatus' : workflowField)
  const [draft, setDraft] = useState<Record<string, WorkspaceStatusFilterDraft>>(() => Object.fromEntries(fields.map(({ id }) => [id, workspaceStatusFilterDraft(filters, id)])))
  const workflowLabel = workflowValueLabel ?? ((value: string) => value)
  const displayValue = (field: string) => field === 'orderStatus' ? displayContractStatus : workflowLabel
  const rawValues = (field: string) => {
    const selected = filters.find((filter) => filter.field === field)
    const meta = fieldMeta.get(field)
    const label = displayValue(field)
    const rawByLabel = new Map([...(selected?.values ?? []), ...(meta?.options ?? [])].map((value) => [label(value), value]))
    return { meta, label, rawByLabel }
  }
  const update = (field: string, value: WorkspaceStatusFilterDraft) => setDraft((current) => ({ ...current, [field]: value }))
  const apply = () => {
    const next = applyWorkspaceStatusFilterDraft(filters, workflowField, draft)
    for (const field of fields) {
      const filter = next.find((item) => item.field === field.id)
      onFilter(field.id, filter ? { values: filter.values, ...(filter.empty ? { empty: filter.empty } : {}) } : { values: [] })
    }
    onClose()
  }
  const clear = () => {
    for (const field of fields) onFilter(field.id, { values: [] })
    onClose()
  }
  return <section role="dialog" aria-label="状态筛选" data-quote-column-filter-menu style={{ ...style, maxHeight: style.maxHeight }} className="fixed z-[70] flex w-[292px] flex-col overflow-hidden rounded-md border border-[#d4e0df] bg-white text-left font-normal shadow-xl shadow-[#17352b]/15" onClick={(event) => event.stopPropagation()}>
    <div className="flex shrink-0 items-center justify-between border-b border-[#edf1f2] px-3 py-2.5"><span className="text-sm font-semibold text-[#2a3c45]">排序与筛选</span><div className="flex items-center gap-1">{filters.some((filter) => fields.some((field) => field.id === filter.field)) && <button type="button" onClick={clear} className="rounded px-1.5 py-1 text-xs text-[#a94a36] hover:bg-[#fff7f5]">清除</button>}<button type="button" aria-label="关闭状态筛选" onClick={onClose} className="grid size-7 place-items-center rounded text-muted hover:bg-brand-surface hover:text-brand"><X size={15} /></button></div></div>
    <div className="min-h-0 flex-auto overflow-y-auto overflow-x-hidden p-3">
      <label className="block text-xs font-medium text-[#607078]">排序字段<select aria-label="排序字段" value={sortBy} onChange={(event) => setSortBy(event.target.value)} className="mt-1.5 h-9 w-full rounded-md border border-[#dce5e6] bg-white px-2.5 text-sm text-[#2a3c45] outline-none focus:border-[#6fb9aa] focus:ring-2 focus:ring-[#d9f3eb]">{fields.map((field) => <option key={field.id} value={field.id}>{field.label}</option>)}</select></label>
      <div className="mt-2 grid grid-cols-2 gap-1 rounded-md bg-[#f4f7f7] p-1"><button type="button" aria-pressed={sortField === sortBy && sortDirection === 'asc'} onClick={() => { onSort(sortBy, 'asc'); onClose() }} className={`inline-flex h-8 items-center justify-center gap-1.5 rounded text-xs font-medium ${sortField === sortBy && sortDirection === 'asc' ? 'bg-white text-[#087f68] shadow-sm' : 'text-[#607078] hover:bg-white/75'}`}><ArrowUp size={14} />升序</button><button type="button" aria-pressed={sortField === sortBy && sortDirection === 'desc'} onClick={() => { onSort(sortBy, 'desc'); onClose() }} className={`inline-flex h-8 items-center justify-center gap-1.5 rounded text-xs font-medium ${sortField === sortBy && sortDirection === 'desc' ? 'bg-white text-[#087f68] shadow-sm' : 'text-[#607078] hover:bg-white/75'}`}><ArrowDown size={14} />降序</button></div>
      {sortField && <button type="button" onClick={() => { onSort(sortField, null); onClose() }} className="mt-1.5 inline-flex items-center gap-1 px-1.5 py-1 text-xs text-[#607078] hover:text-[#a94a36]"><RotateCcw size={13} />清除排序</button>}
      <div className="my-3 border-t border-[#edf1f2]" />
      <div className="space-y-3">{fields.map((field) => {
        const { meta, label, rawByLabel } = rawValues(field.id)
        const current = draft[field.id] ?? { values: [] }
        return <StatusValuePicker key={field.id} label={field.label} options={meta?.options ?? []} value={current} displayValue={label} onChange={(next) => update(field.id, { ...next, values: next.values.map((value) => rawByLabel.get(label(value)) ?? value) })} />
      })}</div>
    </div>
    <div className="flex shrink-0 items-center justify-end gap-2 border-t border-[#edf1f2] bg-[#fbfcfc] px-3 py-2"><button type="button" onClick={onClose} className="h-8 rounded-md px-2.5 text-xs font-medium text-[#607078] hover:bg-[#f1f5f4]">取消</button><UiButton type="button" onClick={apply} variant="primary" size="sm">应用</UiButton></div>
  </section>
}
