import { LoadingStatus } from './LoadingStatus'
import { ProductionInventoryExportButton } from './ProductionInventoryExportButton'
import { ProductionBatchAssignment } from './ProductionBatchAssignment'
import { canExportProductionInventory } from '../../shared/production-inventory-export'
import { WorkspaceSelectAllCheckbox, WorkspaceSelectionStatus, useWorkspaceHeaderSelection } from './WorkspaceSelectAllCheckbox'
import { workspaceListIdsUrl } from './workspaceListSelection'
import { ProductionListExtraCell } from './ProductionListExtraCell'
import { loadProductionListColumnPreferences } from './productionListColumnPreferences'
import { productionListRestrictedFields } from '../../shared/production-list-fields'
import { WorkspaceRecordTableHead } from './WorkspaceRecordTableHead'
import { workspaceRefreshMessage } from './workspaceRefreshMessage'
import { pinWorkspaceFrozenColumns, workspaceFrozenColumnLefts, workspaceStickyClass, workspaceStickyStyle, workspaceStickyTone } from './workspaceStickyColumns'
import { useWorkspaceListRequest } from './useWorkspaceListRequest'
import { useWorkspaceColumnPersistence } from './useWorkspaceColumnPersistence'
import { createPortal } from 'react-dom'
import { useEffect, useMemo, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { Gem, Plus } from 'lucide-react'
import { useListPageVerticalScroll, useSelectOnlyFromCheckboxColumn, useWorkspaceListDensity } from './operationSettings'
import { workspaceListRowHeight, workspaceListRowHeightClass } from './workspaceListDensity'
import { ProductionStatusFilters } from './ProductionStatusFilters'
import { UiButton } from './UiButton'
import { formatBeijingDateTime } from './dateTime'
import { PersonBadge } from './PersonBadge'
import { StatusBadge } from './StatusBadge'
import { DataWorkspaceSelectTag } from './DataWorkspaceSelectTag'
import { bindImageHover, useImagePreview } from './ImagePreview'
import { ProductionManualDialog } from './ProductionManualDialog'
import { ProductionColumnFilterMenu } from './ProductionColumnFilterMenu'
import { columnFilterValueLabel } from './QuoteListColumnFilter'
import { isProductionView, productionStatusDisplayLabel } from '../../shared/production-order-workflow'
import { isProductionCategory } from '../../shared/production-workspace-views'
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
import {
  emptyWorkspaceListView,
  focusAdjacentWorkspaceRow,
  handleWorkspaceRowClick,
  handleWorkspaceRowDoubleClick,
  handleWorkspaceRowKeyDown,
  handleWorkspaceSelectCellClick,
  shouldToggleWorkspaceRowOnActivate,
  resolveWorkspaceListView,
  useResetPageWhenFiltersChange,
  useWorkspaceListViewPersistence,
  workspaceListViewReturnTo,
  workspaceListFillClasses,
} from './workspaceListViewState'
import {
  defaultProductionColumnOrder,
  defaultProductionVisibleFields,
  productionColumnStorageKey,
  productionFieldById,
  productionFieldValue,
  normalizeProductionColumnFilters,
  productionAvailableFields,
  productionLeftAlignedFields,
  type ProductionListRecord,
  type ProductionListResponse,
} from './productionWorkspaceTypes'
import type { ProductionView } from '../../shared/production-order-workflow'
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
    const source = record.followerSku ? '跟单 SKU' : record.businessSku ? '业务 SKU' : '未填写'
    return <span className="block truncate font-medium text-[#40525b]" title={`${record.sku || '未填写'} · 来源：${source}`}>{record.sku || '未填写'}</span>
  }
  if (field === 'businessSku') return <span className="block truncate" title={record.businessSku || undefined}>{record.businessSku || '—'}</span>
  if (field === 'followerSku') return <span className="block truncate" title={record.followerSku || undefined}>{record.followerSku || '—'}</span>
  if (field === 'productionRequirements') return <p className="line-clamp-3 whitespace-normal leading-5" title={record.productionRequirements}>{record.productionRequirements || '未填写'}</p>
  if (field === 'orderType') return record.orderType ? <DataWorkspaceSelectTag value={record.orderType} /> : '—'
  if (field === 'status') return <StatusBadge status={record.status}>{productionStatusDisplayLabel(record.status, record.orderType)}</StatusBadge>
  if (field === 'orderStatus') return record.relatedQuoteAmbiguous ? <StatusBadge>关联工费记录不唯一</StatusBadge> : record.orderStatus ? <StatusBadge>{record.orderStatus}</StatusBadge> : '—'
  if (field === 'salePrice') return record.salePrice ? <span className="font-medium">{record.salePrice.amount}</span> : '—'
  if (field === 'saleCurrency') return record.salePrice ? <DataWorkspaceSelectTag value={record.salePrice.currency} /> : '—'
  if (field === 'saleExchangeRate') {
    if (!record.salePrice) return '—'
    const price = record.salePrice
    return <span title={`1 ${price.currency} = ${price.exchangeRate} CNY`}>{price.exchangeRate}</span>
  }
  if (field === 'salePriceRmb') return record.salePrice ? <span className="font-medium">{record.salePrice.rmb}</span> : '—'
  if (field === 'cadResult') return record.cadResult ? <DataWorkspaceSelectTag value={record.cadResult} /> : '—'
  if (field === 'sampleResult') return record.sampleResult ? <DataWorkspaceSelectTag value={record.sampleResult} /> : '—'
  if (field === 'handler') return personCell(record.handler)
  if (field === 'salesperson') return personCell(record.salesperson)
  if (field === 'quoter') return personCell(record.quoter ?? null)
  if (field === 'purchaser') return personCell(record.purchaser ?? null)
  if (field === 'supplier') return <span className="block truncate" title={record.supplier || undefined}>{record.supplier || '—'}</span>
  if (field === 'createMethod') return record.createMethodLabel ? <DataWorkspaceSelectTag value={record.createMethodLabel} /> : '—'
  if (field === 'createdAt') return formatBeijingDateTime(record.createdAt)
  if (field === 'recordId') return <span className="block truncate font-mono text-xs" title={record.businessId || record.feishuRecordId || record.id}>{record.businessId || record.feishuRecordId || record.id}</span>
  return <ProductionListExtraCell field={field} record={record} />
}

export function ProductionWorkspace({
  roleCodes = ['sales'], currentUnionId, canCreateManual, canSalesAct = false,
}: {
  canCreateManual: boolean
  roleCodes?: string[]
  currentUnionId?: string | null
  canSalesAct?: boolean
  canFollowAct?: boolean
}) {
  const location = useLocation()
  const navigate = useNavigate()
  const listPageVerticalScroll = useListPageVerticalScroll()
  const selectOnlyFromCheckboxColumn = useSelectOnlyFromCheckboxColumn()
  const rowHeight = workspaceListRowHeight(useWorkspaceListDensity())
  const listLayout = workspaceListFillClasses(listPageVerticalScroll)
  const [initialListView] = useState(() => resolveWorkspaceListView('production', location.search, emptyWorkspaceListView({ status: 'all' })))
  const [view, setView] = useState<ProductionView>(() => isProductionView(initialListView.status) ? initialListView.status : 'all')
  const [category, setCategory] = useState<ProductionCategory | ''>(() => isProductionCategory(initialListView.category ?? '') ? initialListView.category as ProductionCategory : '')
  const [query, setQuery] = useState(initialListView.query)
  const [page, setPage] = useState(initialListView.page)
  const [pageSize, setPageSize] = useState(initialListView.pageSize)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set(initialListView.selectedIds))
  const [data, setData] = useState<ProductionListResponse | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [createOpen, setCreateOpen] = useState(false)
  const [columnOrder, setColumnOrder] = useState(() => loadProductionListColumnPreferences().order)
  const [visibleFieldIds, setVisibleFieldIds] = useState(() => loadProductionListColumnPreferences().visible)
  const [storedFilters, setFilters] = useState<WorkspaceColumnFilter[]>(initialListView.filters)
  const [storedSort, setSort] = useState<WorkspaceSort | null>(initialListView.sort)
  const [openMenu, setOpenMenu] = useState<{ field: string; rect: DOMRect } | null>(null)
  const canSeeSupplier = data?.permissions?.canSeeSupplier === true
  const availableFields = useMemo(() => productionAvailableFields(canSeeSupplier), [canSeeSupplier])
  const availableFieldIds = new Set(availableFields.map((field) => field.id))
  const availableColumnOrder = columnOrder.filter((id) => availableFieldIds.has(id))
  const filters = useMemo(() => normalizeProductionColumnFilters(storedFilters.filter((filter) => canSeeSupplier || !productionListRestrictedFields.has(filter.field))), [storedFilters, canSeeSupplier])
  const sort = storedSort && productionListRestrictedFields.has(storedSort.field) && !canSeeSupplier ? null : storedSort

  const { tableRef, onTableScroll, persistNow } = useWorkspaceListViewPersistence(
    'production',
    { page, pageSize, query, status: view, category, filters, sort, selectedIds: [...selectedIds] },
    { scrollLeft: initialListView.scrollLeft, scrollTop: initialListView.scrollTop },
    !loading,
    listPageVerticalScroll,
  )

  useWorkspaceColumnPersistence(productionColumnStorageKey, columnOrder, visibleFieldIds)

  const resetListPage = useMemo(() => () => { setPage(1) }, [])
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
  const summary = data?.summary ?? { all: 0, todo: 0, assign: 0, cad_submit: 0, cad: 0, supplier: 0, sample: 0, follow: 0, done: 0, void: 0 }
  const showManualCreate = data?.permissions?.createManual ?? (data ? canCreateManual : false)
  const total = data?.total ?? 0
  const pageIds = useMemo(() => records.map((record) => record.id), [records])
  const headerSelection = useWorkspaceHeaderSelection({
    pageIds, selectedIds, total, idsUrl: workspaceListIdsUrl(`/api/production-workspace?${listParams}`),
    setSelectedIds, onError: setError,
  })
  const toggleOne = (id: string) => setSelectedIds((current) => {
    const next = new Set(current)
    if (next.has(id)) next.delete(id); else next.add(id)
    return next
  })
  const visibleColumnIds = availableColumnOrder.filter((id) => visibleFieldIds.includes(id))
  const visibleColumns = pinWorkspaceFrozenColumns(visibleColumnIds, ['sku', 'image']).map((id) => productionFieldById.get(id)!).filter(Boolean)
  const frozenColumns = workspaceFrozenColumnLefts(visibleColumns.map((field) => field.id), (id) => productionFieldById.get(id)?.width ?? 128, ['sku', 'image'])
  const tableMinWidth = 96 + visibleColumns.reduce((sum, field) => sum + (field.width ?? 128), 0)
  const filterMetaById = useMemo(
    () => mergeWorkspaceFilterMeta(availableFields, data?.columnFilterFields ?? [], (field) => records.map((record) => productionFieldValue(field, record))),
    [availableFields, data?.columnFilterFields, records],
  )
  const reorder = (source: string, target: string, after: boolean) => setColumnOrder((current) => {
    const next = current.filter((id) => id !== source)
    next.splice(next.indexOf(target) + (after ? 1 : 0), 0, source)
    return next
  })
  const toggleColumn = (id: string) => setVisibleFieldIds((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id])
  const openFilter = (event: React.MouseEvent<HTMLButtonElement>, field: string) => {
    setOpenMenu({ field, rect: event.currentTarget.getBoundingClientRect() })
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
  const returnTo = workspaceListViewReturnTo(location.pathname, { page, pageSize, query, status: view, category, filters, sort })
  const openDetail = (id: string) => {
    persistNow()
    navigate(`/production-orders/${encodeURIComponent(id)}`, { state: { returnTo } })
  }
  return (
    <div className={listLayout.root}>
      <ProductionStatusFilters summary={summary} categories={data?.categories} view={view} category={category} onChange={(value) => { setView(value); setPage(1) }} onCategoryChange={(value) => { setCategory(value); setPage(1) }} />
      <section className={listLayout.section}>
        <div className="shrink-0">
          <WorkspaceToolbar
            placeholder="搜索 SKU、记录 ID 或生产要求；多个关键词用空格分隔"
            query={query}
            onQueryChange={(value) => { setQuery(value); setPage(1) }}
            status={view}
            onStatusChange={() => undefined}
            onReset={() => { setQuery(''); setFilters([]); setSort(null); setPage(1) }}
            action={<WorkspaceFieldControls fields={availableFields} columnOrder={availableColumnOrder} visibleFieldIds={visibleFieldIds} onToggle={toggleColumn} onReorder={reorder} onReset={() => { setColumnOrder(defaultProductionColumnOrder); setVisibleFieldIds(defaultProductionVisibleFields) }} />}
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
          <WorkspaceBatchBar label="批量生产单操作" end={showManualCreate ? <UiButton variant="primary" icon={Plus} className="shrink-0 self-end md:self-auto" onClick={() => setCreateOpen(true)}>新建生产单</UiButton> : undefined}>
            {canSalesAct && <ProductionBatchAssignment selectedIds={selectedIds} selecting={headerSelection.busy} onSuccess={() => { setSelectedIds(new Set()); void reload() }} />}
            {canSeeSupplier && canExportProductionInventory(roleCodes) && <ProductionInventoryExportButton selectedIds={selectedIds} selecting={headerSelection.busy} />}
            <WorkspaceSelectionStatus snapshot={headerSelection.snapshot} progress={headerSelection.progress} onClear={headerSelection.clear} />
          </WorkspaceBatchBar>
          {error && <div role="alert" className="mt-3 flex items-center justify-between gap-3 text-sm text-danger"><span>{workspaceRefreshMessage(error, records.length > 0)}</span><UiButton size="sm" onClick={() => void reload()}>重试</UiButton></div>}
        </div>
        <div className={`mt-2 ${listLayout.tableCard}`}>
          <div ref={tableRef} onScroll={onTableScroll} className="min-h-0 flex-1 overflow-auto">
            <table className="w-full table-fixed text-[13px]" style={{ minWidth: tableMinWidth }}>
              <colgroup>
                <col style={{ width: 44 }} />
                <col style={{ width: 52 }} />
                {visibleColumns.map((field) => <col key={field.id} style={{ width: field.width ?? 128 }} />)}
              </colgroup>
              <WorkspaceRecordTableHead fields={visibleColumns} checkbox={<WorkspaceSelectAllCheckbox snapshot={headerSelection.snapshot} noun="生产单" total={total} busy={headerSelection.busy} disabled={loading || !records.length} workspace="production" checkboxName="选择当前生产单" onToggle={() => { void headerSelection.cycle() }} />} filters={filters} sort={sort} onOpenFilter={openFilter} frozenColumns={frozenColumns} />
              <tbody>
                {records.map((record, index) => {
                  const selected = selectedIds.has(record.id)
                  const stickyTone = workspaceStickyTone({ selected })
                  return (
                    <tr
                      key={record.id}
                      tabIndex={0}
                      className={`group cursor-pointer text-[#40525b] outline-none focus-visible:bg-[#eef8f5] ${selected ? 'bg-[#f0faf6] hover:bg-[#e8f6f0]' : 'hover:bg-[#f8fafb]'}`}
                      onClick={(event) => handleWorkspaceRowClick(event, { onOpen: () => openDetail(record.businessId ?? record.id), onToggle: () => toggleOne(record.id) }, selectOnlyFromCheckboxColumn)}
                      onDoubleClick={() => handleWorkspaceRowDoubleClick(selectOnlyFromCheckboxColumn, () => openDetail(record.businessId ?? record.id))}
                      onKeyDown={(event) => handleWorkspaceRowKeyDown(event, { onOpen: () => openDetail(record.businessId ?? record.id), onActivate: () => shouldToggleWorkspaceRowOnActivate(selectOnlyFromCheckboxColumn) ? toggleOne(record.id) : openDetail(record.businessId ?? record.id), onMove: (direction) => focusAdjacentWorkspaceRow(event.currentTarget, direction) })}
                    >
                      <td style={workspaceStickyStyle(frozenColumns.lefts.get('__checkbox'))} className={`${workspaceStickyClass({ tone: stickyTone })} ${workspaceListRowHeightClass(rowHeight)} px-2 text-center`} onClick={(event) => handleWorkspaceSelectCellClick(event, () => toggleOne(record.id))}>
                        <input type="checkbox" aria-label={`选择生产单 ${record.businessId || record.feishuRecordId || record.id}`} checked={selected} onChange={() => toggleOne(record.id)} onClick={(event) => event.stopPropagation()} className="size-4 accent-[#087f68]" />
                      </td>
                      <td style={workspaceStickyStyle(frozenColumns.lefts.get('__index'))} className={`${workspaceStickyClass({ last: frozenColumns.lastFrozenId === '__index', tone: stickyTone })} ${workspaceListRowHeightClass(rowHeight)} px-2 text-center tabular-nums text-[#607078]`}>{(page - 1) * pageSize + index + 1}</td>
                      {visibleColumns.map((field) => (
                        <td key={field.id} style={workspaceStickyStyle(frozenColumns.lefts.get(field.id))} className={`${frozenColumns.lefts.has(field.id) ? `${workspaceStickyClass({ last: frozenColumns.lastFrozenId === field.id, tone: stickyTone })} ` : ''}${workspaceListRowHeightClass(rowHeight)} max-w-0 px-2 align-middle ${productionLeftAlignedFields.has(field.id) ? 'text-left' : 'text-center'} text-sm text-[#607078]`}>{productionCell(field.id, record)}</td>
                      ))}
                    </tr>
                  )
                })}
              </tbody>
            </table>
            {!records.length && !error && <p className="px-4 py-14 text-center text-sm text-[#607078]">{loading ? <LoadingStatus>正在加载生产单...</LoadingStatus> : '当前没有符合条件的生产单。'}</p>}
          </div>
          <WorkspacePagination page={page} pageSize={pageSize} total={total} onPageChange={setPage} onPageSizeChange={(next) => { setPageSize(next); setPage(1) }} />
        </div>
      </section>
      {createOpen && <ProductionManualDialog roleCodes={roleCodes} currentUnionId={currentUnionId} authorizedRoles={data?.permissions?.creationRoles} onClose={() => setCreateOpen(false)} onCreated={(id) => { setCreateOpen(false); persistNow(); navigate(`/production-orders/${encodeURIComponent(id)}`, { state: { returnTo } }) }} />}
      {openMenu && menuStyle && availableFieldIds.has(openMenu.field) && createPortal(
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
