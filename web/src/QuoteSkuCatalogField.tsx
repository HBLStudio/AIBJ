import { useEffect, useRef, useState } from 'react'
import { K_GOLD_PLAIN_CHAIN_TABLE } from '../../shared/reference-config'
import type { KGoldPlainChainSnapshot } from '../../shared/k-gold-plain-chain'
import { requestJson } from './apiClient'
import { readableApiError } from './errorMessages'
import { pricingInputClass } from './quotePricingFields'
import type { ReferenceColumnFilter } from './quote-detail-model'
import { catalogMaterialFromPickerRecord, kGoldPlainChainSnapshotFromPickerRecord } from './quoteSkuCatalog'
import { ReferencePickerModal } from './ReferencePickerModal'
import type { ReferenceTableRecord } from './ReferenceTableModal'
import type { ReferenceTableView } from './ReferenceTableColumnSettings'
import type { ReferenceTableFilter, ReferenceTableFilterField } from './ReferenceTableFilters'

type CatalogPickerState = {
  records: ReferenceTableRecord[]
  page: number
  pageSize: number
  total: number
  columns: string[]
  availableColumns: string[]
  filterFields: ReferenceTableFilterField[]
  hiddenColumns: string[]
  columnFilters: ReferenceColumnFilter[]
  sortField: string
  sortDirection: 'asc' | 'desc'
  cascadeFilters: ReferenceTableFilter[]
  refreshKey: number
  search: string
  loading: boolean
  error: string | null
}

const emptyPicker = (): CatalogPickerState => ({
  records: [],
  page: 1,
  pageSize: 30,
  total: 0,
  columns: [],
  availableColumns: [],
  filterFields: [],
  hiddenColumns: [],
  columnFilters: [],
  sortField: '',
  sortDirection: 'asc',
  cascadeFilters: [],
  refreshKey: 0,
  search: '',
  loading: true,
  error: null,
})

export function QuoteSkuCatalogField({
  quoteId,
  value,
  canEdit,
  canPick,
  canConfigure,
  onChange,
  onSelectCatalog,
}: {
  quoteId: string
  value: string
  canEdit: boolean
  canPick: boolean
  canConfigure: boolean
  onChange: (value: string) => void
  onSelectCatalog: (snapshot: KGoldPlainChainSnapshot, material: string) => void
}) {
  const [picker, setPicker] = useState<CatalogPickerState | null>(null)
  const requestRef = useRef(0)
  const pickerOpen = Boolean(picker)
  const pickerPage = picker?.page ?? 1
  const pickerSearch = picker?.search ?? ''
  const pickerCascadeFilters = picker?.cascadeFilters
  const pickerColumnFilters = picker?.columnFilters
  const pickerSortField = picker?.sortField ?? ''
  const pickerSortDirection = picker?.sortDirection ?? 'asc'
  const pickerRefreshKey = picker?.refreshKey ?? 0

  useEffect(() => {
    if (!canPick) setPicker(null)
  }, [canPick])

  useEffect(() => {
    if (!pickerOpen) return
    const requestId = ++requestRef.current
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams({
        page: String(pickerPage),
        pageSize: '30',
        ...(pickerSearch.trim() ? { search: pickerSearch.trim() } : {}),
        ...(pickerCascadeFilters?.length ? { filters: JSON.stringify(pickerCascadeFilters) } : {}),
        ...(pickerColumnFilters?.length ? { columnFilters: JSON.stringify(pickerColumnFilters) } : {}),
        ...(pickerSortField ? { sortField: pickerSortField, sortDirection: pickerSortDirection } : {}),
      })
      requestJson<{
        records?: ReferenceTableRecord[]
        page?: number
        pageSize?: number
        total?: number
        columns?: string[]
        availableColumns?: string[]
        filterFields?: ReferenceTableFilterField[]
        hiddenColumns?: string[]
      }>(`/api/quotes/${encodeURIComponent(quoteId)}/references/${encodeURIComponent(K_GOLD_PLAIN_CHAIN_TABLE)}?${params}`, { signal: controller.signal })
        .then((body) => {
          if (requestId !== requestRef.current) return
          setPicker((current) => current ? {
            ...current,
            records: body.records ?? [],
            page: body.page ?? current.page,
            pageSize: body.pageSize ?? current.pageSize,
            total: body.total ?? 0,
            columns: body.columns?.length ? body.columns : current.columns,
            availableColumns: body.availableColumns?.length ? body.availableColumns : current.availableColumns,
            filterFields: body.filterFields?.length ? body.filterFields : current.filterFields,
            hiddenColumns: body.hiddenColumns ?? [],
            loading: false,
            error: null,
          } : current)
        })
        .catch((error) => {
          if (error instanceof DOMException && error.name === 'AbortError') return
          if (requestId === requestRef.current)
            setPicker((current) => current ? { ...current, loading: false, error: readableApiError(error, '加载上架款K金素链失败，请稍后重试。') } : current)
        })
    }, 220)
    return () => { window.clearTimeout(timer); controller.abort() }
  }, [pickerCascadeFilters, pickerColumnFilters, pickerOpen, pickerPage, pickerRefreshKey, pickerSearch, pickerSortDirection, pickerSortField, quoteId])

  const openPicker = () => {
    if (!canPick) return
    setPicker(emptyPicker())
  }

  const selectRecords = (records: ReferenceTableRecord[]) => {
    const record = records[0]
    if (!record) return
    const snapshot = kGoldPlainChainSnapshotFromPickerRecord(record)
    if (!snapshot) {
      setPicker((current) => current ? { ...current, error: '所选记录缺少 SKU，请选择其他行。' } : current)
      return
    }
    onChange(snapshot.sku)
    onSelectCatalog(snapshot, catalogMaterialFromPickerRecord(record))
    setPicker(null)
  }

  const onViewSaved = (view: ReferenceTableView) => setPicker((current) => current ? {
    ...current,
    availableColumns: view.columnOrder,
    hiddenColumns: view.hiddenColumns,
    columns: view.columnOrder.filter((column) => !view.hiddenColumns.includes(column)),
  } : current)

  return <>
    <label className="block">
      <span className="mb-1.5 block text-sm font-medium text-[#40525b]">SKU</span>
      <div className="flex gap-1.5">
        <input readOnly={!canEdit} maxLength={200} aria-label="SKU" value={value} onChange={(event) => onChange(event.target.value)} className={pricingInputClass(canEdit)} />
        {canPick && <button type="button" aria-label="选择上架款K金素链" title="选择上架款K金素链" onClick={openPicker} className="inline-flex h-10 shrink-0 items-center rounded-md border border-[#b9d8cf] px-3 text-sm font-semibold text-[#087f68] hover:bg-[#eef8f5]">选择</button>}
      </div>
    </label>
    {picker && <ReferencePickerModal
      title="选择上架款K金素链"
      label="上架款K金素链"
      category={K_GOLD_PLAIN_CHAIN_TABLE}
      replace
      records={picker.records}
      page={picker.page}
      pageSize={picker.pageSize}
      total={picker.total}
      columns={picker.columns}
      availableColumns={picker.availableColumns}
      filterFields={picker.filterFields}
      hiddenColumns={picker.hiddenColumns}
      canConfigure={canConfigure}
      columnFilters={picker.columnFilters}
      sortField={picker.sortField}
      sortDirection={picker.sortDirection}
      cascadeFilters={picker.cascadeFilters}
      showCascade
      search={picker.search}
      loading={picker.loading}
      error={picker.error}
      onSearchChange={(search) => setPicker((current) => current ? { ...current, search, page: 1 } : current)}
      onPageChange={(page) => setPicker((current) => current ? { ...current, page } : current)}
      onColumnFiltersChange={(columnFilters) => setPicker((current) => current ? { ...current, columnFilters, page: 1 } : current)}
      onSortChange={(sortField, sortDirection) => setPicker((current) => current ? { ...current, sortField, sortDirection, page: 1 } : current)}
      onReload={() => setPicker((current) => current ? { ...current, refreshKey: current.refreshKey + 1, loading: true, error: null } : current)}
      onCascadeFiltersChange={(cascadeFilters) => setPicker((current) => current ? { ...current, cascadeFilters, page: 1 } : current)}
      onSelect={selectRecords}
      onViewSaved={onViewSaved}
      onClose={() => setPicker(null)}
    />}
  </>
}
