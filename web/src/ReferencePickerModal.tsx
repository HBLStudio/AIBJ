import { useDetailErrorNotification } from './DetailErrorNotifications'
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { ChevronLeft, ChevronRight, Filter, RotateCcw, Search, X } from 'lucide-react'
import { bindImageHover, useImagePreview } from './ImagePreview'
import type { ReferenceTableRecord } from './ReferenceTableModal'
import { applyReferenceColumnFilter, type ReferenceColumnFilter } from './quote-detail-model'
import { ReferenceTableColumnSettings, type ReferenceTableView } from './ReferenceTableColumnSettings'
import type { ReferenceTableFilter, ReferenceTableFilterField } from './ReferenceTableFilters'
import { columnFilterValueLabel, QuoteListColumnFilterMenu, type QuoteListColumnDateOperator, type QuoteListColumnNumberOperator } from './QuoteListColumnFilter'
import { formatReferenceFieldValue, isReferenceDateOperator, isReferenceNumberOperator, referenceColumnFilterType } from '../../shared/reference-field-types'
import { columnFilterMenuStyle } from './WorkspaceListControls'
import { confirmReferenceRowSelection, handleReferencePickerRowClick, handleReferencePickerRowDoubleClick, selectedReferenceRecords, togglePageReferenceSelection, toggleReferenceSelection } from './referencePickerSelection'
import { PICKER_INDEX_COL_WIDTH, pickerColumnWidth, pickerFrozenColumns, pickerTableMinWidth } from './referencePickerTable'
import { useFocusSearchOnFind } from './focusSearchShortcut'
import { WORKSPACE_CHECKBOX_COL_WIDTH, workspaceStickyClass, workspaceStickyStyle, workspaceStickyTone } from './workspaceStickyColumns'

type Props = {
  label: string
  category: string
  records: ReferenceTableRecord[]
  page: number
  pageSize: number
  total: number
  columns: string[]
  availableColumns: string[]
  filterFields: ReferenceTableFilterField[]
  hiddenColumns: string[]
  canConfigure: boolean
  columnFilters: ReferenceColumnFilter[]
  sortField: string
  sortDirection: 'asc' | 'desc'
  cascadeFilters?: ReferenceTableFilter[]
  showCascade?: boolean
  hideFilters?: boolean
  search: string
  loading: boolean
  error: string | null
  replace: boolean
  title?: string
  onSearchChange: (value: string) => void
  onPageChange: (page: number) => void
  onSelect: (records: ReferenceTableRecord[]) => void
  onColumnFiltersChange: (filters: ReferenceColumnFilter[]) => void
  onSortChange: (field: string, direction: 'asc' | 'desc') => void
  onReload: () => void
  onCascadeFiltersChange?: (filters: ReferenceTableFilter[]) => void
  onViewSaved: (view: ReferenceTableView) => void
  onClose: () => void
}

export function ColumnFilterMenu({ field, filterField, selectedFilter, sortField, onFilter, onSort, onClose, style }: {
  field: string
  filterField: ReferenceTableFilterField | undefined
  selectedFilter: ReferenceColumnFilter | undefined
  sortField: string
  onFilter: (filter: { values: string[]; empty?: 'empty' | 'not_empty'; operator?: QuoteListColumnNumberOperator | QuoteListColumnDateOperator }) => void
  onSort: (direction: 'asc' | 'desc' | null) => void
  onClose: () => void
  style?: CSSProperties
}) {
  const type = referenceColumnFilterType(field, filterField?.type)
  const left = Number(style?.left ?? 8)
  const top = Number(style?.top ?? 8)
  const maxHeight = typeof style?.maxHeight === 'number' ? style.maxHeight : undefined
  return <QuoteListColumnFilterMenu
    field={field}
    meta={{ field, type, options: filterField?.options ?? [] }}
    selectedFilter={selectedFilter}
    sortField={sortField}
    style={{ left, top, ...(maxHeight != null ? { maxHeight } : {}) }}
    onFilter={(filter) => onFilter({
      values: filter.values,
      ...(filter.empty ? { empty: filter.empty } : {}),
      ...(isReferenceNumberOperator(filter.operator) || isReferenceDateOperator(filter.operator) ? { operator: filter.operator } : {}),
    })}
    onSort={onSort}
    onClose={onClose}
  />
}

export function ReferencePickerModal({ label, category, records, page, pageSize, total, columns, availableColumns, filterFields, hiddenColumns, canConfigure, columnFilters, sortField, cascadeFilters = [], showCascade = false, hideFilters = false, search, loading, error, replace, title, onSearchChange, onPageChange, onSelect, onColumnFiltersChange, onSortChange, onReload, onCascadeFiltersChange, onViewSaved, onClose }: Props) {
  const notificationErrors = useDetailErrorNotification(error, '参考资料加载失败')
  const preview = useImagePreview()
  const [openFilter, setOpenFilter] = useState<{ column: string; rect: DOMRect } | null>(null)
  const [brokenImages, setBrokenImages] = useState<Set<string>>(new Set())
  const [selectedRecords, setSelectedRecords] = useState<Map<string, ReferenceTableRecord>>(() => new Map())
  const dialogRef = useRef<HTMLElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  useFocusSearchOnFind(searchRef)
  const previousFocusRef = useRef<HTMLElement | null>(null)
  const onCloseRef = useRef(onClose)
  const tableColumns = columns.filter((column) => (
    category !== '胚底费表' || column !== '款式'
  ) && (
    category !== '其他费表' || column !== '金属材质'
  ))
  const totalPages = Math.max(1, Math.ceil(total / pageSize))
  const cascadeFields = filterFields.filter((field) => field.type === 'select')
  const openFilterStyle = openFilter ? columnFilterMenuStyle(openFilter.rect) : undefined
  const openFilterMeta = openFilter ? filterFields.find((item) => item.label === openFilter.column) : undefined
  const multiSelect = !replace
  const frozenColumns = pickerFrozenColumns(multiSelect)
  const tableMinWidth = pickerTableMinWidth(tableColumns, multiSelect)
  const selectedCount = selectedRecords.size
  const selectedOnPage = records.filter((record) => selectedRecords.has(record.businessId)).length
  const allPageSelected = records.length > 0 && selectedOnPage === records.length
  const somePageSelected = selectedOnPage > 0 && !allPageSelected
  const confirmAdd = () => {
    const recordsToAdd = selectedReferenceRecords(selectedRecords)
    if (recordsToAdd.length === 0) return
    onSelect(recordsToAdd)
  }

  useEffect(() => { onCloseRef.current = onClose }, [onClose])
  useEffect(() => {
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    searchRef.current?.focus()
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target instanceof HTMLElement ? event.target : null
      const filterMenu = target?.closest<HTMLElement>('[data-reference-filter-menu]')
      const imageDialog = target?.closest<HTMLElement>('[role="dialog"][aria-label="图片预览"]')
      if (imageDialog) return
      if (event.key === 'Escape') {
        if (filterMenu) {
          event.preventDefault()
          setOpenFilter(null)
        } else {
          event.preventDefault()
          onCloseRef.current()
        }
        return
      }
      if (event.key !== 'Tab') return
      const scope = filterMenu ?? dialogRef.current
      const focusable = Array.from(scope?.querySelectorAll<HTMLElement>('button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])') ?? [])
      if (!focusable.length) {
        event.preventDefault()
        return
      }
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (event.shiftKey ? document.activeElement === first : document.activeElement === last) {
        event.preventDefault()
        ;(event.shiftKey ? last : first).focus()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
      const previousFocus = previousFocusRef.current
      if (previousFocus?.isConnected) previousFocus.focus()
      previousFocusRef.current = null
    }
  }, [])

  return createPortal((
    <div className="ui-overlay fixed inset-0 z-[60] flex items-center justify-center p-4" role="presentation">
      <section ref={dialogRef} data-reference-picker-dialog role="dialog" aria-modal="true" aria-labelledby="reference-picker-title" className="ui-dialog flex max-h-[min(800px,calc(100vh-32px))] w-full max-w-[1240px] flex-col overflow-hidden rounded-xl border border-[#dce5e6] bg-white shadow-2xl">
        <header className="flex items-center justify-between border-b border-[#e5ebec] px-5 py-4">
          <div>
            <h2 id="reference-picker-title" className="text-base font-semibold text-[#1f3038]">{title ?? `${replace ? "替换" : "添加"}${label}`}</h2>
            <p className="mt-1 text-xs text-[#607078]">{category}</p>
          </div>
          <div className="flex items-center gap-2">{canConfigure && <ReferenceTableColumnSettings category={category} columns={availableColumns} hiddenColumns={hiddenColumns} onSaved={onViewSaved} />}<button type="button" aria-label="关闭参考表选择" title="关闭" onClick={onClose} className="grid size-9 place-items-center rounded-md border border-[#dce5e6] text-[#607078] hover:bg-[#f4f7f6]"><X size={17} /></button></div>
        </header>
        <div className="border-b border-[#edf1f2] px-5 py-3"><div className="flex flex-wrap items-center gap-3">
          <label className="relative block max-w-xl flex-1">
            <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#607078]" />
            <input ref={searchRef} value={search} onChange={(event) => onSearchChange(event.target.value)} placeholder="输入关键词，空格分隔" aria-label="搜索参考记录" className="h-10 w-full rounded-md border border-[#dce5e6] bg-[#f8fafb] pl-9 pr-3 text-sm text-[#2a3c45] outline-none focus:border-[#8fbcb0] focus:ring-2 focus:ring-[#d8eee7]" />
          </label>
          {!hideFilters && showCascade && cascadeFields.length > 0 && onCascadeFiltersChange && <div className="flex flex-wrap items-center gap-2" aria-label="级联筛选">
            {cascadeFilters.map((selected, index) => <button key={selected.field} type="button" title="点击移除此条件及后续条件" onClick={() => onCascadeFiltersChange(cascadeFilters.slice(0, index))} className="inline-flex h-9 items-center rounded-md border border-[#b9d8cf] bg-[#eef8f5] px-2.5 text-sm text-[#087f68]">{selected.field}：{selected.value}</button>)}
            {cascadeFields[cascadeFilters.length] && <select aria-label={`选择${cascadeFields[cascadeFilters.length]!.label}`} value="" onChange={(event) => { if (event.target.value) onCascadeFiltersChange([...cascadeFilters, { field: cascadeFields[cascadeFilters.length]!.label, value: event.target.value }]) }} className="h-9 min-w-36 rounded-md border border-[#b9d8cf] bg-white px-2 text-sm text-[#40525b] outline-none focus:border-[#087f68]">
              <option value="">选择{cascadeFields[cascadeFilters.length]!.label}</option>
              {cascadeFields[cascadeFilters.length]!.options.map((option) => <option key={option} value={option}>{option}</option>)}
            </select>}
            {cascadeFilters.length > 0 && <button type="button" aria-label="重置级联筛选" title="重置级联筛选" onClick={() => onCascadeFiltersChange([])} className="grid size-9 place-items-center rounded-md border border-[#dce5e6] text-[#607078] hover:bg-[#f4f7f6]"><RotateCcw size={15} /></button>}
          </div>}
        </div>
        {columnFilters.length > 0 && <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-[#607078]" aria-label="已应用列筛选"><span>已应用筛选：</span>{columnFilters.map((columnFilter) => { const type = referenceColumnFilterType(columnFilter.field, filterFields.find((item) => item.label === columnFilter.field)?.type); const filterLabel = `${columnFilter.field}：${columnFilterValueLabel(columnFilter, type)}`; return <button key={columnFilter.field} type="button" title={`清除${filterLabel}`} onClick={() => onColumnFiltersChange(columnFilters.filter((item) => item.field !== columnFilter.field))} className="inline-flex items-center gap-1 rounded border border-[#b9d8cf] bg-[#eef8f5] px-2 py-1 text-[#087f68]">{filterLabel}<X size={12} /></button> })}<button type="button" onClick={() => onColumnFiltersChange([])} className="rounded px-1.5 py-1 text-[#a94a36] hover:bg-[#fff7f5]">清除筛选</button></div>}
        </div>
        <div data-reference-picker-scroll className="min-h-0 flex-1 overflow-auto" onScroll={() => setOpenFilter(null)}>
          {loading && records.length === 0 && <div className="px-5 py-12 text-center text-sm text-[#607078]">正在搜索参考表...</div>}
          {!loading && error && <div role={notificationErrors ? undefined : "alert"} className="m-5 flex items-center justify-between gap-3 rounded-md border border-[#f4c8be] bg-[#fff7f5] px-3 py-3 text-sm text-[#a94a36]">{!notificationErrors && <span className="min-w-0">{error}</span>}<button type="button" onClick={onReload} title="重试加载参考表" aria-label="重试加载参考表" className="inline-grid size-8 shrink-0 place-items-center rounded-md border border-[#e6aa9c] bg-white hover:bg-[#fff7f5]"><RotateCcw size={14} /></button></div>}
          {!loading && !error && records.length === 0 && <div className="m-5 rounded-md border border-dashed border-[#dce5e6] px-4 py-12 text-center text-sm text-[#607078]"><p>没有匹配的参考记录</p><div className="mt-3 flex justify-center gap-2"><button type="button" onClick={() => onColumnFiltersChange([])} disabled={columnFilters.length === 0} className="h-8 rounded border border-[#dce5e6] px-2 text-xs text-[#607078] hover:bg-[#f4f7f6] disabled:cursor-not-allowed disabled:opacity-50">清除筛选</button><button type="button" onClick={onReload} className="h-8 rounded border border-[#dce5e6] px-2 text-xs text-[#607078] hover:bg-[#f4f7f6]">重新加载</button></div></div>}
          {!error && records.length > 0 && (
            <table className={`w-full table-fixed border-separate border-spacing-0 text-left text-[13px] text-[#40525b] transition-opacity ${loading ? 'opacity-55' : 'opacity-100'}`} style={{ minWidth: tableMinWidth }}>
              <colgroup>
                {multiSelect && <col style={{ width: WORKSPACE_CHECKBOX_COL_WIDTH }} />}
                <col style={{ width: PICKER_INDEX_COL_WIDTH }} />
                {tableColumns.map((column) => <col key={column} style={{ width: pickerColumnWidth(column) }} />)}
              </colgroup>
              <thead>
                <tr>
                  {multiSelect && <th scope="col" style={workspaceStickyStyle(frozenColumns.lefts.get('__checkbox'))} className={`${workspaceStickyClass({ header: true, last: frozenColumns.lastFrozenId === '__checkbox' })} h-[42px] overflow-hidden border-b border-[#dce5e6] px-2 text-center`}><input type="checkbox" aria-label="全选当前页参考记录" checked={allPageSelected} ref={(element) => { if (element) element.indeterminate = somePageSelected }} disabled={records.length === 0} onChange={() => setSelectedRecords((current) => togglePageReferenceSelection(current, records))} className="size-4 accent-[#087f68]" /></th>}
                  <th scope="col" style={workspaceStickyStyle(frozenColumns.lefts.get('__index'))} className={`${workspaceStickyClass({ header: true, last: frozenColumns.lastFrozenId === '__index' })} h-[42px] overflow-hidden whitespace-nowrap border-b border-[#dce5e6] px-2 text-center text-xs font-[650] text-[#607078]`}>序号</th>
                  {tableColumns.map((column) => {
                    const selectedFilter = columnFilters.find((item) => item.field === column)
                    const active = Boolean(selectedFilter) || sortField === column
                    return <th key={column} scope="col" className="sticky top-0 z-[3] h-[42px] whitespace-nowrap border-b border-[#dce5e6] bg-[#f8fafb] px-3 py-2 text-xs font-semibold text-[#607078]"><div className="inline-flex items-center gap-[5px]"><span>{column}</span><button type="button" aria-label={`筛选${column}`} title={`筛选${column}`} onClick={(event) => { const rect = event.currentTarget.getBoundingClientRect(); setOpenFilter((current) => current?.column === column ? null : { column, rect }) }} className={`grid size-7 shrink-0 place-items-center rounded ${active ? 'bg-[#eaf8f3] text-[#087f68]' : 'text-[#8a979d] hover:bg-[#eef8f5] hover:text-[#087f68]'}`}><Filter size={13} /></button></div></th>
                  })}
                </tr>
              </thead>
              <tbody>
                {records.map((record, index) => {
                  const values = new Map(record.fields.map((field) => [field.label, field.value]))
                  const isSelected = multiSelect && selectedRecords.has(record.businessId)
                  const stickyTone = workspaceStickyTone({ selected: isSelected })
                  const toggleRow = () => setSelectedRecords((current) => toggleReferenceSelection(current, record))
                  const confirmRow = () => {
                    const recordsToAdd = confirmReferenceRowSelection(selectedRecords, record)
                    if (recordsToAdd.length === 0) return
                    onSelect(recordsToAdd)
                  }
                  return <tr key={record.businessId} tabIndex={0} aria-label={`选择${record.businessId}`} aria-selected={multiSelect ? isSelected : undefined} title={multiSelect ? "点击勾选此记录，双击选中并添加" : "点击选择此记录"} onClick={(event) => handleReferencePickerRowClick(event, { onToggle: toggleRow, onConfirm: confirmRow }, multiSelect)} onDoubleClick={() => handleReferencePickerRowDoubleClick(multiSelect, confirmRow)} onKeyDown={(event) => { if (event.target !== event.currentTarget || (event.key !== 'Enter' && event.key !== ' ')) return; event.preventDefault(); if (multiSelect) toggleRow(); else confirmRow() }} className={`group cursor-pointer text-[#40525b] outline-none hover:bg-[#f8fbfa] focus-visible:bg-[#eef8f5] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#087f68] ${isSelected ? "bg-[#eef8f5]" : ""}`}>
                    {multiSelect && <td style={workspaceStickyStyle(frozenColumns.lefts.get('__checkbox'))} className={`${workspaceStickyClass({ last: frozenColumns.lastFrozenId === '__checkbox', tone: stickyTone })} overflow-hidden border-b border-[#edf1f2] px-2 text-center align-middle`} onClick={(event) => { event.stopPropagation(); if ((event.detail ?? 1) > 1) return; toggleRow() }}><input type="checkbox" checked={isSelected} aria-label={`勾选${record.businessId}`} onClick={(event) => { event.stopPropagation(); if ((event.detail ?? 1) > 1) event.preventDefault() }} onChange={() => toggleRow()} className="size-4 accent-[#087f68]" /></td>}
                    <td style={workspaceStickyStyle(frozenColumns.lefts.get('__index'))} className={`${workspaceStickyClass({ last: frozenColumns.lastFrozenId === '__index', tone: stickyTone })} overflow-hidden border-b border-[#edf1f2] px-2 py-3 text-center align-middle tabular-nums text-[#607078]`}>{(page - 1) * pageSize + index + 1}</td>
                    {tableColumns.map((column) => {
                      const images = record.images.filter((image) => image.label === column)
                      const image = images[0]
                      return <td key={column} className="overflow-hidden border-b border-[#edf1f2] px-3 py-3 align-top">
                        {image ? <button type="button" aria-label={`查看${image.name}`} onClick={(event) => { event.stopPropagation(); preview.open(images, 0) }} onDoubleClick={(event) => event.stopPropagation()} {...(brokenImages.has(image.url) ? {} : bindImageHover(preview, image))} className="grid size-12 cursor-zoom-in place-items-center overflow-hidden rounded-md border border-[#dce5e6] bg-[#f8fafb]">{brokenImages.has(image.url) ? <span className="px-1 text-center text-[10px] text-[#9a722d]">图片不可用</span> : <img src={image.url} alt={image.name} width={48} height={48} loading="lazy" decoding="async" className="size-full object-cover" onError={() => setBrokenImages((current) => new Set(current).add(image.url))} />}</button> : <span className="whitespace-pre-line break-words">{formatReferenceFieldValue(column, values.get(column)) || '—'}</span>}
                      </td>
                    })}
                  </tr>
                })}
              </tbody>
            </table>
          )}
        </div>
        {(multiSelect || (!error && total > 0)) && (
          <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-[#edf1f2] px-5 py-3 text-xs text-[#607078]">
            <div className="flex items-center gap-2">
              {!error && total > 0 ? <>
                <span>共 {total} 条 · 第 {page} / {totalPages} 页</span>
                <button type="button" aria-label="上一页" disabled={page <= 1} onClick={() => onPageChange(page - 1)} className="grid size-8 place-items-center rounded-md border border-[#dce5e6] bg-white hover:bg-[#f4f7f6] disabled:cursor-not-allowed disabled:opacity-50"><ChevronLeft size={14} /></button>
                <button type="button" aria-label="下一页" disabled={page >= totalPages} onClick={() => onPageChange(page + 1)} className="grid size-8 place-items-center rounded-md border border-[#dce5e6] bg-white hover:bg-[#f4f7f6] disabled:cursor-not-allowed disabled:opacity-50"><ChevronRight size={14} /></button>
              </> : <span>{selectedCount > 0 ? `已选 ${selectedCount} 条不在当前结果中` : "没有可添加的参考记录"}</span>}
            </div>
            {multiSelect && (
              <div className="flex items-center gap-3">
                <span>已选 {selectedCount} 条</span>
                <button type="button" disabled={selectedCount === 0} aria-label="添加已选参考记录" onClick={confirmAdd} className="inline-flex h-9 items-center rounded-md border border-[#b9d8cf] bg-[#eef8f5] px-3 text-sm font-semibold text-[#087f68] disabled:cursor-not-allowed disabled:opacity-50">添加{selectedCount > 0 ? ` ${selectedCount} 项` : ""}</button>
              </div>
            )}
          </footer>
        )}
      </section>
      {openFilter && createPortal(<div data-reference-filter-menu><ColumnFilterMenu field={openFilter.column} filterField={openFilterMeta} selectedFilter={columnFilters.find((item) => item.field === openFilter.column)} sortField={sortField} style={openFilterStyle} onFilter={(filter) => onColumnFiltersChange(applyReferenceColumnFilter(columnFilters, openFilter.column, filter))} onSort={(direction) => onSortChange(direction ? openFilter.column : '', direction ?? 'asc')} onClose={() => setOpenFilter(null)} /></div>, document.body)}
    </div>
  ), document.body)
}
