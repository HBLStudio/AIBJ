import { LoadingStatus } from './LoadingStatus'
import { WorkspaceRecordTableHead } from './WorkspaceRecordTableHead'
import { useWorkspaceListRequest } from './useWorkspaceListRequest'
import { useWorkspaceColumnPersistence } from './useWorkspaceColumnPersistence'
import { createPortal } from 'react-dom'
import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router'
import { CheckCircle2, Gem, Plus, RotateCcw, Send, Truck } from 'lucide-react'
import { requestJson } from './apiClient'
import { readableApiError } from './errorMessages'
import { useListPageVerticalScroll, useSelectOnlyFromCheckboxColumn } from './operationSettings'
import { ProductionStatusFilters } from './ProductionStatusFilters'
import { UiButton } from './UiButton'
import { formatBeijingDateTime } from './dateTime'
import { PersonBadge } from './PersonBadge'
import { StatusBadge } from './StatusBadge'
import { DataWorkspaceSelectTag } from './DataWorkspaceSelectTag'
import { bindImageHover, useImagePreview } from './ImagePreview'
import { ConfirmDialog } from './ConfirmDialog'
import { ProductionChoiceDialog } from './ProductionChoiceDialog'
import { ProductionConfirmOrderDialog } from './ProductionConfirmOrderDialog'
import { ProductionConfirmSupplierDialog } from './ProductionConfirmSupplierDialog'
import { ProductionManualDialog } from './ProductionManualDialog'
import { ProductionColumnFilterMenu } from './ProductionColumnFilterMenu'
import { columnFilterValueLabel } from './QuoteListColumnFilter'
import { productionStatusDisplayLabel } from '../../shared/production-order-workflow'
import {
  applyWorkspaceColumnFilter,
  columnFilterMenuStyle,
  mergeWorkspaceFilterMeta,
  WorkspaceAppliedFilters,
  WorkspaceBatchBar,
  WorkspaceFieldControls,
  WorkspacePagination,
  WorkspaceToolbar,
  workspaceListSearchParams,
  type WorkspaceColumnFilter,
  type WorkspaceSort,
} from './WorkspaceListControls'
import { WorkspaceSelectAllCheckbox, WorkspaceSelectionStatus, useWorkspaceHeaderSelection } from './WorkspaceSelectAllCheckbox'
import { workspaceListIdsUrl } from './workspaceListSelection'
import {
  handleWorkspaceRowClick,
  handleWorkspaceRowKeyDown,
  handleWorkspaceSelectCellClick,
  useResetPageWhenFiltersChange,
  workspaceListFillClasses,
} from './workspaceListViewState'
import {
  defaultProductionColumnOrder,
  defaultProductionVisibleFields,
  productionColumnStorageKey,
  productionFieldById,
  productionFieldValue,
  productionFields,
  productionLeftAlignedFields,
  type ProductionListRecord,
  type ProductionListResponse,
} from './productionWorkspaceTypes'
import { productionViewActions, type ProductionView } from '../../shared/production-order-workflow'
import type { ProductionCategory } from '../../shared/production-workspace-views'

function ProductionListThumb({ record }: { record: ProductionListRecord }) {
  const preview = useImagePreview()
  const name = `${record.sku || '生产单'} 产品图`
  const image = record.image ? { url: record.image, name } : null
  return (
    <div className="mx-auto w-14">
      <div className="relative grid size-14 place-items-center overflow-hidden rounded-md bg-[#eaf8f3] text-[#087f68]">
        {image ? (
          <button type="button" aria-label={`放大查看 ${name}`} onClick={(event) => { event.stopPropagation(); preview.open(image) }} {...bindImageHover(preview, image)} className="size-full cursor-zoom-in">
            <img src={image.url} alt={name} loading="lazy" decoding="async" className="size-full object-cover" />
          </button>
        ) : <Gem size={24} />}
      </div>
    </div>
  )
}

function personCell(person: ProductionListRecord['handler']) {
  if (!person) return <span className="text-[#607078]">未分配</span>
  return <PersonBadge person={{ unionId: person.unionId, name: person.name || person.unionId }} />
}

function productionCell(field: string, record: ProductionListRecord) {
  if (field === 'image') return <ProductionListThumb record={record} />
  if (field === 'mabangOrder') return <span className="block truncate" title={record.mabangOrder || undefined}>{record.mabangOrder || '—'}</span>
  if (field === 'sku') {
    const source = record.skuSource === 'production_order' ? '生产单业务 SKU' : record.skuSource === 'production_payload' ? '生产单业务 SKU（兼容字段）' : record.skuSource === 'related_quote' ? '关联报价的业务 SKU' : '未填写'
    return <span className="block truncate font-medium text-[#40525b]" title={`${record.sku || '未填写'} · 来源：${source}`}>{record.sku || '未填写'}</span>
  }
  if (field === 'productionRequirements') return <p className="line-clamp-3 whitespace-normal leading-5" title={record.productionRequirements}>{record.productionRequirements || '未填写'}</p>
  if (field === 'orderType') return record.orderType ? <DataWorkspaceSelectTag value={record.orderType} /> : '—'
  if (field === 'status') return <StatusBadge status={record.status}>{productionStatusDisplayLabel(record.status, record.orderType)}</StatusBadge>
  if (field === 'orderStatus') return record.relatedQuoteAmbiguous ? <StatusBadge>关联工费记录不唯一</StatusBadge> : record.orderStatus ? <StatusBadge>{record.orderStatus}</StatusBadge> : '—'
  if (field === 'cadResult') return record.cadResult ? <DataWorkspaceSelectTag value={record.cadResult} /> : '—'
  if (field === 'sampleResult') return record.sampleResult ? <DataWorkspaceSelectTag value={record.sampleResult} /> : '—'
  if (field === 'handler') return personCell(record.handler)
  if (field === 'salesperson') return personCell(record.salesperson)
  if (field === 'createMethod') return record.createMethodLabel ? <DataWorkspaceSelectTag value={record.createMethodLabel} /> : '—'
  if (field === 'createdAt') return formatBeijingDateTime(record.createdAt)
  if (field === 'recordId') return <span className="block truncate font-mono text-xs" title={record.feishuRecordId || record.id}>{record.feishuRecordId || record.id}</span>
  return '—'
}

export function ProductionWorkspace({
  canCreateManual,
  canSalesAct = false,
  canFollowAct = false,
}: {
  canCreateManual: boolean
  canSalesAct?: boolean
  canFollowAct?: boolean
}) {
  const navigate = useNavigate()
  const listPageVerticalScroll = useListPageVerticalScroll()
  const selectOnlyFromCheckboxColumn = useSelectOnlyFromCheckboxColumn()
  const listLayout = workspaceListFillClasses(listPageVerticalScroll)
  const [view, setView] = useState<ProductionView>('all')
  const [category, setCategory] = useState<ProductionCategory | ''>('')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(10)
  const [data, setData] = useState<ProductionListResponse | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [createOpen, setCreateOpen] = useState(false)
  const [columnOrder, setColumnOrder] = useState(defaultProductionColumnOrder)
  const [visibleFieldIds, setVisibleFieldIds] = useState(defaultProductionVisibleFields)
  const [filters, setFilters] = useState<WorkspaceColumnFilter[]>([])
  const [sort, setSort] = useState<WorkspaceSort | null>(null)
  const [openMenu, setOpenMenu] = useState<{ field: string; rect: DOMRect } | null>(null)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [cadOpen, setCadOpen] = useState(false)
  const [sampleOpen, setSampleOpen] = useState(false)
  const [voidOpen, setVoidOpen] = useState(false)
  const [orderOpen, setOrderOpen] = useState(false)
  const [remakeOpen, setRemakeOpen] = useState(false)
  const [supplierOpen, setSupplierOpen] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(productionColumnStorageKey) ?? '{}') as { order?: unknown; hidden?: unknown }
      const order = Array.isArray(saved.order) ? saved.order.filter((id): id is string => typeof id === 'string' && productionFieldById.has(id)) : []
      const merged = [...order, ...defaultProductionColumnOrder.filter((id) => !order.includes(id))]
      const hidden = new Set(Array.isArray(saved.hidden) ? saved.hidden.filter((id): id is string => typeof id === 'string') : [])
      setColumnOrder(merged)
      setVisibleFieldIds(merged.filter((id) => !hidden.has(id)))
    } catch { /* invalid local preferences use defaults */ }
  }, [])

  useWorkspaceColumnPersistence(productionColumnStorageKey, columnOrder, visibleFieldIds)

  const resetListPage = useMemo(() => () => { setPage(1); setSelectedIds(new Set()) }, [])
  useResetPageWhenFiltersChange({ query, status: `${view}:${category}`, filters, sort, pageSize }, resetListPage)

  const listParams = workspaceListSearchParams({ page, pageSize, query, status: view, filters, sort })
  listParams.set('view', view)
  if (category) listParams.set('category', category)
  const reload = useWorkspaceListRequest<ProductionListResponse>({
    supplierRosterUpdates: true,
    url: `/api/production-workspace?${listParams}`, onData: setData, setLoading, setError,
    errorMessage: '生产单列表加载失败，请稍后重试。',
  })

  const records = useMemo(() => data?.records ?? [], [data])
  const summary = data?.summary ?? { all: 0, assign: 0, cad_submit: 0, cad: 0, supplier: 0, sample: 0, follow: 0, done: 0, void: 0 }
  const viewActions = productionViewActions(view, { canSales: canSalesAct, canFollow: canFollowAct })
    .filter((action) => data?.permissions ? data.permissions.actions.includes(action) : true)
  const showManualCreate = data?.permissions?.createManual ?? (data ? canCreateManual : false)
  const total = data?.total ?? 0
  const visibleColumns = columnOrder.filter((id) => visibleFieldIds.includes(id)).map((id) => productionFieldById.get(id)!).filter(Boolean)
  const tableMinWidth = 96 + visibleColumns.reduce((sum, field) => sum + (field.width ?? 128), 0)
  const pageIds = useMemo(() => records.map((record) => record.id), [records])
  const idsUrl = useMemo(() => {
    const params = workspaceListSearchParams({ page, pageSize, query, status: view, filters, sort })
    params.set('view', view)
    if (category) params.set('category', category)
    return workspaceListIdsUrl(`/api/production-workspace?${params}`)
  }, [category, filters, page, pageSize, query, sort, view])
  const headerSelection = useWorkspaceHeaderSelection({
    pageIds,
    selectedIds,
    total,
    idsUrl,
    setSelectedIds,
    onError: (message) => setError(message),
  })
  const filterMetaById = useMemo(
    () => mergeWorkspaceFilterMeta(productionFields, data?.columnFilterFields ?? [], (field) => records.map((record) => productionFieldValue(field, record))),
    [data?.columnFilterFields, records],
  )
  const reorder = (source: string, target: string, after: boolean) => setColumnOrder((current) => {
    const next = current.filter((id) => id !== source)
    next.splice(next.indexOf(target) + (after ? 1 : 0), 0, source)
    return next
  })
  const toggleColumn = (id: string) => setVisibleFieldIds((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id])
  const toggleOne = (id: string) => setSelectedIds((current) => {
    const next = new Set(current)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })
  const openFilter = (event: React.MouseEvent<HTMLButtonElement>, field: string) => {
    setOpenMenu({ field, rect: event.currentTarget.getBoundingClientRect() })
  }
  const runBatch = async (body: Record<string, unknown>) => {
    if (!selectedIds.size) return
    setBusy(true)
    try {
      const result = await requestJson<{ results?: Array<{ id: string; ok: boolean; error?: string }> }>('/api/production-workspace/batch', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ids: [...selectedIds], ...body }),
      })
      const failed = (result.results ?? []).filter((item) => !item.ok)
      if (failed.length) setError(`成功 ${(result.results?.length ?? 0) - failed.length} 条，失败 ${failed.length} 条。${failed[0]?.error ? readableApiError({ error: failed[0].error }, failed[0].error) : ''}`)
      else setError(null)
      setSelectedIds(new Set(failed.map((item) => item.id)))
      const params = workspaceListSearchParams({ page, pageSize, query, status: view, filters, sort })
      params.set('view', view)
      if (category) params.set('category', category)
      setData(await requestJson<ProductionListResponse>(`/api/production-workspace?${params}`))
    } catch (cause) {
      setError(readableApiError(cause, '批量操作失败，请稍后重试。'))
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    if (!openMenu) return
    const close = (event: PointerEvent) => {
      if (event.target instanceof Element && event.target.closest('[data-quote-column-filter-menu], [data-quote-column-filter-trigger]')) return
      setOpenMenu(null)
    }
    document.addEventListener('pointerdown', close, true)
    return () => document.removeEventListener('pointerdown', close, true)
  }, [openMenu])

  const menuStyle = openMenu ? columnFilterMenuStyle(openMenu.rect) : null
  const selectedCount = selectedIds.size

  return (
    <div className={listLayout.root}>
      <ProductionStatusFilters summary={summary} categories={data?.categories} view={view} category={category} onChange={(value) => { setView(value); setPage(1); setSelectedIds(new Set()) }} onCategoryChange={(value) => { setCategory(value); setPage(1); setSelectedIds(new Set()) }} />
      <section className={listLayout.section}>
        <div className="shrink-0">
          <WorkspaceToolbar
            placeholder="搜索 SKU、记录 ID 或生产要求；多个关键词用空格分隔"
            query={query}
            onQueryChange={(value) => { setQuery(value); setPage(1) }}
            status={view}
            onStatusChange={() => undefined}
            onReset={() => { setQuery(''); setFilters([]); setSort(null); setPage(1) }}
            action={<WorkspaceFieldControls fields={productionFields} columnOrder={columnOrder} visibleFieldIds={visibleFieldIds} onToggle={toggleColumn} onReorder={reorder} onReset={() => { setColumnOrder(defaultProductionColumnOrder); setVisibleFieldIds(defaultProductionVisibleFields) }} />}
          />
          {(filters.length > 0 || sort) ? (
            <div className="mt-2">
              <WorkspaceAppliedFilters
                filters={filters}
                sort={sort}
                fieldLabel={(field) => productionFieldById.get(field)?.label ?? field}
                valueLabel={(filter) => columnFilterValueLabel(filter.field === 'status' ? { ...filter, values: filter.values.map((value) => productionStatusDisplayLabel(value)) } : filter, filterMetaById.get(filter.field)?.type)}
                onRemoveFilter={(field) => setFilters((current) => current.filter((item) => item.field !== field))}
                onClearSort={() => setSort(null)}
                onClearAll={() => { setFilters([]); setSort(null) }}
              />
            </div>
          ) : null}
          <WorkspaceBatchBar
            label="生产单操作"
            end={showManualCreate ? <UiButton variant="primary" icon={Plus} className="shrink-0 self-end md:self-auto" onClick={() => setCreateOpen(true)}>新建生产单</UiButton> : undefined}
          >
            {viewActions.includes('confirm_order') && <UiButton disabled={!selectedCount || busy} icon={Send} onClick={() => setOrderOpen(true)}>业务指派跟单</UiButton>}
            {viewActions.includes('confirm_cad') && <UiButton disabled={!selectedCount || busy} icon={CheckCircle2} onClick={() => setCadOpen(true)}>业务确认CAD</UiButton>}
            {viewActions.includes('confirm_sample') && <UiButton disabled={!selectedCount || busy} icon={CheckCircle2} onClick={() => setSampleOpen(true)}>业务确认产品</UiButton>}
            {viewActions.includes('void') && <UiButton variant="danger" disabled={!selectedCount || busy} icon={RotateCcw} onClick={() => setVoidOpen(true)}>作废</UiButton>}
            {viewActions.includes('submit_cad') && <UiButton disabled={!selectedCount || busy} icon={Send} onClick={() => void runBatch({ action: 'submit_cad' })}>跟单提交CAD</UiButton>}
            {viewActions.includes('confirm_supplier') && <UiButton disabled={!selectedCount || busy} onClick={() => setSupplierOpen(true)}>跟单确认供应商</UiButton>}
            {viewActions.includes('mark_sample_returned') && <UiButton disabled={!selectedCount || busy} icon={Truck} onClick={() => void runBatch({ action: 'mark_sample_returned' })}>跟单寄回产品</UiButton>}
            {viewActions.includes('submit_sample_photos') && <UiButton disabled={!selectedCount || busy} onClick={() => void runBatch({ action: 'submit_sample_photos' })}>跟单提交产品影像</UiButton>}
            {viewActions.includes('confirm_remake') && <UiButton disabled={!selectedCount || busy} onClick={() => setRemakeOpen(true)}>跟单重做判断</UiButton>}
            {viewActions.includes('confirm_void') && <UiButton variant="danger" disabled={!selectedCount || busy} onClick={() => void runBatch({ action: 'confirm_void' })}>跟单确认作废</UiButton>}
            <WorkspaceSelectionStatus snapshot={headerSelection.snapshot} onClear={headerSelection.clear} />
          </WorkspaceBatchBar>
          {error && <div role="alert" className="mt-3 flex items-center justify-between gap-3 text-sm text-danger"><span>{error}</span><UiButton size="sm" onClick={() => void reload()}>重试</UiButton></div>}
        </div>
        <div className={`mt-2 ${listLayout.tableCard}`}>
          <div className="min-h-0 flex-1 overflow-auto">
            <table className="w-full table-fixed text-[13px]" style={{ minWidth: tableMinWidth }}>
              <colgroup>
                <col style={{ width: 44 }} />
                <col style={{ width: 52 }} />
                {visibleColumns.map((field) => <col key={field.id} style={{ width: field.width ?? 128 }} />)}
              </colgroup>
              <WorkspaceRecordTableHead fields={visibleColumns} checkbox={<WorkspaceSelectAllCheckbox snapshot={headerSelection.snapshot} noun="生产单" total={total} busy={headerSelection.busy} disabled={!records.length} workspace="production" checkboxName="选择当前生产单" onToggle={() => { void headerSelection.cycle() }} />} filters={filters} sort={sort} onOpenFilter={openFilter} />
              <tbody>
                {records.map((record, index) => {
                  const selected = selectedIds.has(record.id)
                  return (
                    <tr
                      key={record.id}
                      tabIndex={0}
                      className={`cursor-pointer text-[#40525b] outline-none hover:bg-[#f8fafb] focus-visible:bg-[#eef8f5] ${selected ? 'bg-[#eef8f5]' : ''}`}
                      onClick={(event) => handleWorkspaceRowClick(event, { onOpen: () => navigate(`/production-orders/${record.id}`), onToggle: () => toggleOne(record.id) }, selectOnlyFromCheckboxColumn)}
                      onKeyDown={(event) => handleWorkspaceRowKeyDown(event, { onOpen: () => navigate(`/production-orders/${record.id}`), onActivate: () => toggleOne(record.id), onMove: () => undefined })}
                    >
                      <td className="h-[80px] px-2 text-center" onClick={(event) => handleWorkspaceSelectCellClick(event, () => toggleOne(record.id))}>
                        <input type="checkbox" aria-label={`选择生产单 ${record.sku || record.feishuRecordId || record.id}`} checked={selected} onChange={() => toggleOne(record.id)} onClick={(event) => event.stopPropagation()} className="size-4 accent-[#087f68]" />
                      </td>
                      <td className="h-[80px] px-2 text-center tabular-nums text-[#607078]">{(page - 1) * pageSize + index + 1}</td>
                      {visibleColumns.map((field) => (
                        <td key={field.id} className={`h-[80px] max-w-0 px-2 align-middle ${productionLeftAlignedFields.has(field.id) ? 'text-left' : 'text-center'} text-sm text-[#607078]`}>{productionCell(field.id, record)}</td>
                      ))}
                    </tr>
                  )
                })}
              </tbody>
            </table>
            {!records.length && <p className="px-4 py-14 text-center text-sm text-[#607078]">{loading ? <LoadingStatus>正在加载生产单...</LoadingStatus> : '当前没有符合条件的生产单。'}</p>}
          </div>
          <WorkspacePagination page={page} pageSize={pageSize} total={total} onPageChange={setPage} onPageSizeChange={(next) => { setPageSize(next); setPage(1) }} />
        </div>
      </section>
      {createOpen && <ProductionManualDialog onClose={() => setCreateOpen(false)} onCreated={(id) => { setCreateOpen(false); navigate(`/production-orders/${id}`) }} />}
      {cadOpen && <ProductionChoiceDialog title="业务确认CAD" options={['可生产', '重画', '作废']} reasonFor={['重画', '作废']} busy={busy} onCancel={() => setCadOpen(false)} onConfirm={async (cadResult, reason) => { setCadOpen(false); await runBatch({ action: 'confirm_cad', cadResult, reason }) }} />}
      {sampleOpen && <ProductionChoiceDialog title="业务确认产品" options={['入库发货', '重新做']} busy={busy} onCancel={() => setSampleOpen(false)} onConfirm={async (sampleResult) => { setSampleOpen(false); await runBatch({ action: 'confirm_sample', sampleResult }) }} />}
      {voidOpen && <ConfirmDialog title="作废生产单" message="请填写作废原因。" confirmLabel="申请作废" variant="danger" reasonRequired busy={busy} onCancel={() => setVoidOpen(false)} onConfirm={async (reason) => { setVoidOpen(false); await runBatch({ action: 'void', reason }) }} />}
      {orderOpen && <ProductionConfirmOrderDialog count={selectedCount} busy={busy} onCancel={() => setOrderOpen(false)} onConfirm={async (input) => { setOrderOpen(false); await runBatch({ action: 'confirm_order', ...input }) }} />}
      {remakeOpen && <ProductionChoiceDialog title="跟单重做判断" options={['可以重新提供样品', '确认退货']} busy={busy} onCancel={() => setRemakeOpen(false)} onConfirm={async (remakeResult) => { setRemakeOpen(false); await runBatch({ action: 'confirm_remake', remakeResult }) }} />}
      {supplierOpen && <ProductionConfirmSupplierDialog count={selectedCount} busy={busy} allowQuantity onCancel={() => setSupplierOpen(false)} onConfirm={async (input) => { setSupplierOpen(false); await runBatch({ action: 'confirm_supplier', ...input }) }} />}
      {openMenu && menuStyle && createPortal(
        <ProductionColumnFilterMenu
          field={openMenu.field}
          meta={filterMetaById.get(openMenu.field)}
          selectedFilter={filters.find((filter) => filter.field === openMenu.field)}
          sortField={sort?.field === openMenu.field ? openMenu.field : ''}
          style={menuStyle}
          onFilter={(next) => setFilters((current) => applyWorkspaceColumnFilter(current, openMenu.field, next))}
          onSort={(direction) => { setSort(direction ? { field: openMenu.field, direction } : null); setOpenMenu(null) }}
          onClose={() => setOpenMenu(null)}
        />,
        document.body,
      )}
    </div>
  )
}
