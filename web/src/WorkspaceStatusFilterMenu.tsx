import { useState } from 'react'
import { X } from 'lucide-react'
import { QuoteListColumnFilterMenu } from './QuoteListColumnFilter'
import { displayContractStatus } from './contractStatus'
import type { WorkspaceColumnFilter, WorkspaceColumnFilterMeta } from './workspaceListModel'

export function WorkspaceStatusFilterMenu({ workflowField = 'status', filters, sortField, fieldMeta, style, workflowValueLabel, onFilter, onSort, onClose }: {
  workflowField?: string
  filters: WorkspaceColumnFilter[]
  sortField: string
  fieldMeta: Map<string, WorkspaceColumnFilterMeta>
  style: { left: number; top: number; maxHeight?: number }
  workflowValueLabel?: (value: string) => string
  onFilter: (field: string, filter: Omit<WorkspaceColumnFilter, 'field'>) => void
  onSort: (field: string, direction: 'asc' | 'desc' | null) => void
  onClose: () => void
}) {
  const [active, setActive] = useState(() => sortField === 'orderStatus' || filters.some((filter) => filter.field === 'orderStatus') && !filters.some((filter) => filter.field === workflowField) ? 'orderStatus' : workflowField)
  const fields = [{ id: workflowField, label: '流程状态' }, { id: 'orderStatus', label: '下单状态' }]
  const meta = fieldMeta.get(active)
  const selected = filters.find((filter) => filter.field === active)
  const label = active === 'orderStatus' ? displayContractStatus : workflowValueLabel ?? ((value: string) => value)
  const rawByLabel = new Map([...(selected?.values ?? []), ...(meta?.options ?? [])].map((value) => [label(value), value]))
  return <section role="dialog" aria-label="状态筛选" data-quote-column-filter-menu style={style} className="fixed z-[70] flex w-[292px] flex-col overflow-hidden rounded-md border border-[#d4e0df] bg-white text-left font-normal shadow-xl shadow-[#17352b]/15" onClick={(event) => event.stopPropagation()}>
    <div className="flex shrink-0 items-center justify-between border-b border-[#edf1f2] px-3 py-2.5">
      <span className="text-sm font-semibold text-[#2a3c45]">状态 · 排序与筛选</span>
      <button type="button" aria-label="关闭状态筛选" onClick={onClose} className="grid size-7 place-items-center rounded text-muted hover:bg-brand-surface hover:text-brand"><X size={15} /></button>
    </div>
    <div className="grid shrink-0 grid-cols-2 gap-1 border-b border-[#edf1f2] bg-[#fbfcfc] px-3 py-2">
      {fields.map((field) => <button key={field.id} type="button" aria-pressed={active === field.id} onClick={() => setActive(field.id)} className={`relative h-9 rounded px-2 text-sm ${active === field.id ? 'bg-white font-medium text-brand shadow-sm' : 'text-muted hover:bg-white'}`}>
        {field.label}{filters.some((filter) => filter.field === field.id) || sortField === field.id ? <span className="absolute right-2 top-1.5 size-1.5 rounded-full bg-brand" aria-hidden="true" /> : null}
      </button>)}
    </div>
    <QuoteListColumnFilterMenu key={active} embedded field={active}
      meta={meta ? { ...meta, options: meta.options.map(label) } : undefined}
      selectedFilter={selected ? { ...selected, values: selected.values.map(label) } : undefined}
      sortField={sortField}
      onFilter={(filter) => onFilter(active, { ...filter, values: filter.values.map((value) => rawByLabel.get(value) ?? value) })}
      onSort={(direction) => onSort(active, direction)}
      onClose={onClose}
    />
  </section>
}
