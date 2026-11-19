import { useState } from 'react'
import { X } from 'lucide-react'
import {
  QuoteListColumnFilterMenu,
  type QuoteListColumnDateOperator,
  type QuoteListColumnFilter,
  type QuoteListColumnFilterMeta,
  type QuoteListColumnNumberOperator,
  type QuoteListColumnTextOperator,
} from './QuoteListColumnFilter'

export const QUOTE_PROGRESS_FILTER_FIELDS = [
  { field: 'salesperson', label: '业务员' },
  { field: 'quoter', label: '报价员' },
  { field: 'status', label: '流程状态' },
  { field: 'submittedAt', label: '创建时间' },
  { field: 'reviewSubmittedAt', label: '业务提交时间' },
  { field: 'approvedAt', label: '审核通过时间' },
] as const

export type QuoteProgressFilterField = (typeof QUOTE_PROGRESS_FILTER_FIELDS)[number]['field']

type ProgressFilterValue = {
  values: string[]
  secondaryValues?: string[]
  empty?: 'empty' | 'not_empty'
  operator?: QuoteListColumnDateOperator | QuoteListColumnNumberOperator | QuoteListColumnTextOperator
}

export function isQuoteProgressFilterField(field: string): field is QuoteProgressFilterField {
  return QUOTE_PROGRESS_FILTER_FIELDS.some((item) => item.field === field)
}

export function quoteProgressFilterActive(filters: Array<{ field: string }>, sortField: string) {
  return filters.some((filter) => isQuoteProgressFilterField(filter.field)) || isQuoteProgressFilterField(sortField)
}

function initialProgressFilterField(filters: Array<{ field: string }>, sortField: string): QuoteProgressFilterField {
  if (isQuoteProgressFilterField(sortField)) return sortField
  const filtered = QUOTE_PROGRESS_FILTER_FIELDS.find((item) => filters.some((filter) => filter.field === item.field))
  return filtered?.field ?? 'salesperson'
}

export function QuoteProgressFilterMenu({
  filters,
  sortField,
  fieldMeta,
  style,
  onFilter,
  onSort,
  onClearAll,
  onClose,
}: {
  filters: QuoteListColumnFilter[]
  sortField: string
  fieldMeta: Map<string, QuoteListColumnFilterMeta>
  style: { left: number; top: number; maxHeight?: number }
  onFilter: (field: QuoteProgressFilterField, filter: ProgressFilterValue) => void
  onSort: (field: QuoteProgressFilterField, direction: 'asc' | 'desc' | null) => void
  onClearAll: () => void
  onClose: () => void
}) {
  const [activeField, setActiveField] = useState<QuoteProgressFilterField>(() => initialProgressFilterField(filters, sortField))
  const selectedFilter = filters.find((filter) => filter.field === activeField)
  const hasAny = quoteProgressFilterActive(filters, sortField)

  return (
    <section
      role="dialog"
      aria-label="流程进度筛选"
      data-quote-column-filter-menu
      data-quote-progress-filter-menu
      style={style}
      className="fixed z-[70] flex w-[360px] flex-col overflow-hidden rounded-md border border-[#d4e0df] bg-white text-left font-normal shadow-xl shadow-[#17352b]/15"
      onClick={(event) => event.stopPropagation()}
    >
      <div className="flex shrink-0 items-center justify-between border-b border-[#edf1f2] px-3 py-2.5">
        <span className="text-sm font-semibold text-[#2a3c45]">流程进度 · 排序与筛选</span>
        <span className="flex items-center gap-1">
          {selectedFilter ? (
            <button type="button" onClick={() => { onFilter(activeField, { values: [] }); onClose() }} className="inline-flex items-center gap-1 rounded px-1.5 py-1 text-xs text-[#a94a36] hover:bg-[#fff7f5]">
              <X size={13} />清除当前
            </button>
          ) : null}
          {hasAny ? (
            <button type="button" onClick={() => { onClearAll(); onClose() }} className="inline-flex items-center gap-1 rounded px-1.5 py-1 text-xs text-[#a94a36] hover:bg-[#fff7f5]">
              清除全部
            </button>
          ) : null}
        </span>
      </div>
      <div className="shrink-0 grid grid-cols-3 gap-1 border-b border-[#edf1f2] bg-[#fbfcfc] px-3 py-2">
        {QUOTE_PROGRESS_FILTER_FIELDS.map((item) => {
          const active = activeField === item.field
          const marked = filters.some((filter) => filter.field === item.field) || sortField === item.field
          return (
            <button
              key={item.field}
              type="button"
              aria-pressed={active}
              onClick={() => setActiveField(item.field)}
              className={`relative h-8 rounded px-1 text-[11px] font-medium leading-4 ${active ? 'bg-white text-[#087f68] shadow-sm' : 'text-[#607078] hover:bg-white/80'}`}
            >
              {item.label}
              {marked ? <span className="absolute top-1 right-1 size-1.5 rounded-full bg-[#087f68]" aria-hidden="true" /> : null}
            </button>
          )
        })}
      </div>
      <QuoteListColumnFilterMenu
        key={activeField}
        embedded
        field={activeField}
        meta={fieldMeta.get(activeField)}
        selectedFilter={selectedFilter}
        sortField={sortField}
        onFilter={(filter) => onFilter(activeField, filter)}
        onSort={(direction) => onSort(activeField, direction)}
        onClose={onClose}
      />
    </section>
  )
}
