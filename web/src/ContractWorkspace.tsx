import { LoadingStatus } from './LoadingStatus'
import { WorkspaceStatusBar } from './WorkspaceStatusBar'
import { WorkspaceRecordTableHead } from './WorkspaceRecordTableHead'
import { useWorkspaceListRequest } from './useWorkspaceListRequest'
import { useWorkspaceColumnPersistence } from './useWorkspaceColumnPersistence'
import { createPortal } from 'react-dom'
import { useEffect, useMemo, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { AppRecordLink } from './AppRecordLink'
import { openAppRecord } from './openAppTab'
import { useListPageVerticalScroll, useOpenRecordsInNewTab, useSelectOnlyFromCheckboxColumn, useWorkspaceListDensity } from './operationSettings'
import { workspaceListRowHeight, workspaceListRowHeightClass } from './workspaceListDensity'
import { CheckCircle2, CircleAlert, Clock3, FileOutput, FileText, Gem, History, Undo2, UserRoundX } from 'lucide-react'
import { UiButton } from './UiButton'
import { workspaceRefreshMessage } from './workspaceRefreshMessage'
import { contractExportDenial } from '../../shared/contract-export-access'
import { ApiError, requestBlob } from './apiClient'
import { downloadBlob } from './downloadFile'
import {
  MAX_CONTRACT_EXPORT_RECORDS,
  contractColumnStorageKey,
  contractFieldById,
  contractFieldValue,
  contractFields,
  defaultContractColumnOrder,
  defaultContractVisibleFields,
  mergeContractColumnOrder,
  displayContractLaborType,
  displayContractStatus,
  formatLaborAmount,
  isWithdrawnContract,
  laborRecordKey,
  withdrawnContractAccentClass,
  withdrawnListRowTone,
  type ContractListRecord,
} from './contractTypes'
import { formatBeijingDateTime } from './dateTime'
import { readableApiError } from './errorMessages'
import { ContractHistoryDialog } from './ContractHistoryDialog'
import { WorkspaceSelectAllCheckbox, WorkspaceSelectionStatus, useWorkspaceHeaderSelection } from './WorkspaceSelectAllCheckbox'
import { workspaceListIdsUrl } from './workspaceListSelection'
import { bindImageHover, useImagePreview } from './ImagePreview'
import { useOperationCenter } from './OperationCenter'
import { PersonBadge } from './PersonBadge'
import { StatusBadge } from './StatusBadge'
import { DataWorkspaceSelectTag } from './DataWorkspaceSelectTag'
import { columnFilterValueLabel, materialStyleFilterMeta } from './QuoteListColumnFilter'
import { QuoteMaterialStyleCell } from './QuoteListControls'
import {
  applyWorkspaceColumnFilter,
  columnFilterMenuStyle,
  mergeWorkspaceFilterMeta,
  WorkspaceAppliedFilters,
  WorkspaceBatchBar,
  WorkspaceColumnFilterMenu,
  WorkspaceFieldControls,
  WorkspacePagination,
  WorkspaceToolbar,
  parseWorkspaceListTimeCursor,
  rememberWorkspaceListPageCursor,
  workspaceListSearchParams,
  type WorkspaceColumnFilter,
  type WorkspaceListTimeCursor,
  type WorkspaceSort,
} from './WorkspaceListControls'
import { useWorkspaceTableWindow } from './tableWindow'
import { WorkspaceTableScroller } from './WorkspaceTableScroller'
import { pinWorkspaceFrozenColumns, workspaceFrozenColumnLefts, workspaceStickyClass, workspaceStickyStyle, workspaceStickyTone } from './workspaceStickyColumns'
import {
  emptyWorkspaceListView,
  focusAdjacentWorkspaceRow,
  handleWorkspaceRowClick,
  handleWorkspaceRowDoubleClick,
  handleWorkspaceRowKeyDown,
  handleWorkspaceSelectCellClick,
  resolveWorkspaceListView,
  shouldToggleWorkspaceRowOnActivate,
  useResetPageWhenFiltersChange,
  useWorkspaceListViewPersistence,
  workspaceListFillClasses,
} from './workspaceListViewState'

type QueueResponse = {
  records: ContractListRecord[]
  summary: { total: number; byStatus: Record<string, number>; byCategory?: { changed: number; unassignedPurchaser?: number } }
  total?: number
  page?: number
  pageSize?: number
  nextCursor?: WorkspaceListTimeCursor | null
  columnFilterFields?: Array<{ field: string; type?: string; options?: string[] }>
}
type ColumnMenuState = { field: string; rect: DOMRect } | null

function ContractListThumb({ record }: { record: ContractListRecord }) {
  const preview = useImagePreview()
  if (!record.image) return <div className="mx-auto grid size-14 place-items-center overflow-hidden rounded-md bg-[#eaf8f3] text-[#087f68]"><Gem size={24} /></div>
  const name = `${record.sku || '合同记录'} 产品图`
  const image = { url: record.image, name }
  return <div className="mx-auto grid size-14 place-items-center overflow-hidden rounded-md bg-[#eaf8f3] text-[#087f68]"><button type="button" aria-label={`放大查看 ${record.sku || record.businessId || record.feishuRecordId} 产品图`} onClick={(event) => { event.stopPropagation(); preview.open(image) }} {...bindImageHover(preview, image)} className="size-full cursor-zoom-in"><img src={record.image} alt={name} loading="lazy" decoding="async" className="size-full object-cover" /></button></div>
}

function displayValue(field: string, record: ContractListRecord) {
  const detailHref = `/supplier-contracts/${encodeURIComponent(laborRecordKey(record))}`
  if (field === 'image') return <ContractListThumb record={record} />
  if (field === 'materialStyle') return <QuoteMaterialStyleCell material={record.material} style={record.style} />
  if (field === 'sku') return <span className="block truncate" title={record.sku ?? undefined}>{record.sku || '未填写'}</span>
  if (field === 'productionRequirements') {
    return <p className="line-clamp-3 whitespace-normal leading-5" title={record.productionRequirements ?? undefined}>{record.productionRequirements || '未填写'}</p>
  }
  if (field === 'supplier') return record.supplierName || '未填写'
  if (field === 'quoter') return record.quoter ? <PersonBadge person={{ name: record.quoter.name, unionId: record.quoter.unionId }} /> : <span className="text-[#607078]">未分配</span>
  if (field === 'purchaser') return record.purchaser ? <PersonBadge person={{ name: record.purchaser.name, unionId: record.purchaser.unionId }} /> : <span className="text-[#607078]">未分配</span>
  if (field === 'laborType') {
    const laborType = displayContractLaborType(record.laborType)
    return laborType ? <DataWorkspaceSelectTag value={laborType} /> : '—'
  }
  if (field === 'quantity') return record.quantity || '未填写'
  if (field === 'finalPrice') return formatLaborAmount(record.finalPrice)
  if (field === 'finalPlateFee') return formatLaborAmount(record.finalPlateFee)
  if (field === 'contractStatus') return <StatusBadge>{displayContractStatus(record.contractStatus)}</StatusBadge>
  if (field === 'ownerConfirmedAt') return formatBeijingDateTime(record.ownerConfirmedAt) || '—'
  if (field === 'exportedAt') return formatBeijingDateTime(record.exportedAt) || '—'
  if (field === 'updatedAt') return formatBeijingDateTime(record.updatedAt) || '—'
  if (field === 'recordId') return <AppRecordLink to={detailHref}>{record.businessId || record.feishuRecordId || record.id}</AppRecordLink>
  return record.syncStatus
}

const leftAligned = new Set(['productionRequirements', 'supplier', 'quoter', 'purchaser', 'recordId'])
const rightAligned = new Set(['finalPrice', 'finalPlateFee'])

export function ContractWorkspace({ canViewUnassignedPurchaser = false }: { canViewUnassignedPurchaser?: boolean }) {
  const location = useLocation()
  const navigate = useNavigate()
  const openInNewTab = useOpenRecordsInNewTab()
  const selectOnlyFromCheckboxColumn = useSelectOnlyFromCheckboxColumn()
  const listPageVerticalScroll = useListPageVerticalScroll()
  const rowHeight = workspaceListRowHeight(useWorkspaceListDensity())
  const listLayout = workspaceListFillClasses(listPageVerticalScroll)
  const startOperation = useOperationCenter()
  const [initialListView] = useState(() => resolveWorkspaceListView('contract', location.search, emptyWorkspaceListView()))
  const [records, setRecords] = useState<ContractListRecord[]>([])
  const [summary, setSummary] = useState<QueueResponse['summary']>({ total: 0, byStatus: {} })
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(initialListView.page)
  const [columnFilterFields, setColumnFilterFields] = useState<QueueResponse['columnFilterFields']>([])
  const [category, setCategory] = useState(initialListView.category === 'changed' || (initialListView.category === 'unassigned-purchaser' && canViewUnassignedPurchaser) ? initialListView.category : '')
  const [status, setStatus] = useState(category ? '' : initialListView.status)
  const [query, setQuery] = useState(initialListView.query)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set(initialListView.selectedIds))
  const [columnOrder, setColumnOrder] = useState(defaultContractColumnOrder)
  const [visibleFieldIds, setVisibleFieldIds] = useState(defaultContractVisibleFields)
  const [filters, setFilters] = useState<WorkspaceColumnFilter[]>(initialListView.filters)
  const [sort, setSort] = useState<WorkspaceSort | null>(initialListView.sort)
  const [openMenu, setOpenMenu] = useState<ColumnMenuState>(null)
  const [listReloadKey, setListReloadKey] = useState(0)
  const [historyRecord, setHistoryRecord] = useState<ContractListRecord | null>(null)
  const [pageSize, setPageSize] = useState(initialListView.pageSize)
  const [pageCursors, setPageCursors] = useState<Record<number, WorkspaceListTimeCursor>>({})
  const { tableRef, onTableScroll, persistNow } = useWorkspaceListViewPersistence(
    'contract',
    { page, pageSize, query, status, category, filters, sort, selectedIds: [...selectedIds] },
    { scrollLeft: initialListView.scrollLeft, scrollTop: initialListView.scrollTop },
    !loading,
    listPageVerticalScroll,
  )
  const resetListPage = useMemo(() => () => {
    setPage(1)
    setPageCursors({})
    setSelectedIds(new Set())
  }, [])

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(contractColumnStorageKey) ?? '{}') as { order?: unknown; hidden?: unknown }
      const order = Array.isArray(saved.order) ? saved.order.filter((id): id is string => typeof id === 'string' && contractFieldById.has(id)) : []
      if (order.length === 0) return
      const merged = mergeContractColumnOrder(order)
      const hidden = new Set(Array.isArray(saved.hidden) ? saved.hidden.filter((id): id is string => typeof id === 'string') : [])
      setColumnOrder(merged)
      setVisibleFieldIds(merged.filter((id) => !hidden.has(id)))
    } catch { /* invalid local preferences use defaults */ }
  }, [])

  useWorkspaceColumnPersistence(contractColumnStorageKey, columnOrder, visibleFieldIds)

  useResetPageWhenFiltersChange({ query, status, category, filters, sort, pageSize }, resetListPage)

  const listCursor = !sort && page > 1 ? pageCursors[page] ?? null : null
  const listUrl = `/api/supplier-contracts?${workspaceListSearchParams({ page, pageSize, query, status, category, filters, sort, cursor: listCursor })}`
  const load = useWorkspaceListRequest<QueueResponse>({
    supplierRosterUpdates: true,
    url: listUrl, reloadKey: listReloadKey, setLoading, setError,
    errorMessage: '合同下单队列暂时不可用，请稍后重试。',
    onData(next) {
      setRecords(next.records)
      setSummary(next.summary)
      setTotal(next.total ?? next.records.length)
      setColumnFilterFields(next.columnFilterFields ?? [])
      setPageCursors((current) => rememberWorkspaceListPageCursor(current, page, parseWorkspaceListTimeCursor(next.nextCursor)))
    },
  })

  useEffect(() => {
    if (!openMenu) return
    const close = (event: PointerEvent) => {
      if (event.target instanceof Element && event.target.closest('[data-quote-column-filter-menu], [data-quote-column-filter-trigger]')) return
      setOpenMenu(null)
    }
    document.addEventListener('pointerdown', close, true)
    return () => document.removeEventListener('pointerdown', close, true)
  }, [openMenu])

  const filterMetaById = useMemo(() => {
    const merged = mergeWorkspaceFilterMeta(contractFields, columnFilterFields, (field) => records.map((record) => contractFieldValue(field, record)))
    merged.set('materialStyle', materialStyleFilterMeta(columnFilterFields ?? []))
    return merged
  }, [columnFilterFields, records])
  const visibleColumns = pinWorkspaceFrozenColumns(columnOrder.filter((id) => visibleFieldIds.includes(id))).map((id) => contractFieldById.get(id)!).filter(Boolean)
  const frozenColumns = workspaceFrozenColumnLefts(visibleColumns.map((field) => field.id), (id) => contractFieldById.get(id)?.width ?? 128)
  const listWindow = useWorkspaceTableWindow({
    scrollerRef: tableRef,
    rowCount: records.length,
    rowHeight,
    pageVerticalScroll: listPageVerticalScroll,
  })
  const listColSpan = 3 + visibleColumns.length
  const pageIds = useMemo(() => records.map((record) => record.id), [records])
  const idsUrl = useMemo(
    () => workspaceListIdsUrl(`/api/supplier-contracts?${workspaceListSearchParams({ page, pageSize, query, status, category, filters, sort }).toString()}`),
    [category, filters, page, pageSize, query, sort, status],
  )
  const headerSelection = useWorkspaceHeaderSelection({
    pageIds,
    selectedIds,
    total,
    idsUrl,
    setSelectedIds,
    onError: (message) => { setError(message) },
  })
  const menuStyle = openMenu ? columnFilterMenuStyle(openMenu.rect) : undefined
  const tableMinWidth = 44 + 52 + visibleColumns.reduce((sum, field) => sum + (field.width ?? 128), 0) + 76
  const exportTooMany = selectedIds.size > MAX_CONTRACT_EXPORT_RECORDS
  const exportDenial = records.filter((record) => selectedIds.has(record.id))
    .map((record) => contractExportDenial(record.laborStatus, record.contractStatus)).find(Boolean)
  const exportDisabledReason = exportDenial
    ? readableApiError(new ApiError(exportDenial, 403, exportDenial, null), '所选合同当前不能导出。') : undefined
  const canExport = selectedIds.size > 0 && !exportTooMany && !exportDenial
  const reorder = (source: string, target: string, after: boolean) => setColumnOrder((current) => { const next = current.filter((id) => id !== source); const targetIndex = next.indexOf(target); next.splice(targetIndex + (after ? 1 : 0), 0, source); return next })
  const toggleColumn = (id: string) => setVisibleFieldIds((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id])
  const toggleOne = (id: string) => setSelectedIds((current) => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next })
  const openFilter = (event: React.MouseEvent<HTMLButtonElement>, field: string) => { const rect = event.currentTarget.getBoundingClientRect(); setOpenMenu((current) => current?.field === field ? null : { field, rect }) }
  const openDetail = (recordId: string) => {
    persistNow()
    openAppRecord(`/supplier-contracts/${encodeURIComponent(recordId)}`, navigate, openInNewTab)
  }
  const activateRow = (record: ContractListRecord) => {
    if (shouldToggleWorkspaceRowOnActivate(selectOnlyFromCheckboxColumn)) {
      toggleOne(record.id)
      return
    }
    openDetail(laborRecordKey(record))
  }
  const runExport = () => {
    if (!selectedIds.size) return
    if (exportDenial) {
      setError(exportDisabledReason ?? '所选合同当前不能导出。')
      return
    }
    if (selectedIds.size > MAX_CONTRACT_EXPORT_RECORDS) {
      setError(`一次最多导出 ${MAX_CONTRACT_EXPORT_RECORDS} 条合同。`)
      return
    }
    const ids = [...selectedIds]
    startOperation({
      label: `导出合同（${ids.length} 条）`,
      recordIds: ids,
      entityPath: 'supplier-contracts',
      execute: async ({ setStage }) => {
        setStage('process')
        const result = await requestBlob('/api/supplier-contracts/export', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ recordIds: ids }),
        })
        downloadBlob(result.blob, result.fileName || '供应商合同.xlsx')
        setStage('finish')
        await load()
        setSelectedIds(new Set())
        return ids[0]
      },
    })
  }

  return <>
    <div className={listLayout.root}>
    <WorkspaceStatusBar
      label="合同工作台分类筛选"
      selected={category ? `category:${category}` : status}
      onChange={(value) => {
        if (value === 'category:changed' || (value === 'category:unassigned-purchaser' && canViewUnassignedPurchaser)) {
          setCategory(value.slice('category:'.length))
          setStatus('')
        } else {
          setCategory('')
          setStatus(value)
        }
      }}
      secondaryLabel="流程状态"
      primary={[
        { value: '', label: '全部', count: summary.total, icon: FileText },
        { value: 'category:changed', label: '变更', count: summary.byCategory?.changed ?? 0, icon: History },
        { value: 'category:unassigned-purchaser', label: '未分配采购员', count: summary.byCategory?.unassignedPurchaser ?? 0, icon: UserRoundX, disabled: !canViewUnassignedPurchaser, title: canViewUnassignedPurchaser ? undefined : '仅管理员可查看列表，采购员仅显示计数' },
      ]}
      secondary={[
        { value: '未下发', label: '未下发', count: summary.byStatus.未下发 ?? 0, icon: Clock3 },
        { value: '已下发', label: '已下发', count: summary.byStatus.已下发 ?? 0, icon: CheckCircle2 },
        { value: '已变更', label: '已变更未下发', count: summary.byStatus.已变更 ?? 0, icon: Clock3 },
        { value: '已撤回', label: '已撤回', count: summary.byStatus.已撤回 ?? 0, icon: Undo2 },
      ]}
    />
    <section className={listLayout.section}>
      <div className="shrink-0">
      <WorkspaceToolbar placeholder="搜索记录 ID、SKU、供应商、生产要求、款式或材质；多个关键词用空格分隔" query={query} onQueryChange={setQuery} status={status} onStatusChange={setStatus} onReset={() => { setQuery(''); setStatus(''); setCategory(''); setFilters([]); setSort(null); setListReloadKey((value) => value + 1) }} action={<WorkspaceFieldControls fields={contractFields} columnOrder={columnOrder} visibleFieldIds={visibleFieldIds} onToggle={toggleColumn} onReorder={reorder} onReset={() => { setColumnOrder(defaultContractColumnOrder); setVisibleFieldIds(defaultContractVisibleFields) }} />} />
      {(filters.length > 0 || sort) ? <div className="mt-2"><WorkspaceAppliedFilters filters={filters} sort={sort} fieldLabel={(field) => contractFieldById.get(field)?.label ?? field} valueLabel={(filter) => columnFilterValueLabel(filter, filterMetaById.get(filter.field)?.type)} onRemoveFilter={(field) => setFilters((current) => current.filter((item) => item.field !== field))} onClearSort={() => setSort(null)} onClearAll={() => { setFilters([]); setSort(null) }} /></div> : null}
      <WorkspaceBatchBar label="批量合同操作">
        <UiButton disabled={!canExport} title={exportDisabledReason} icon={FileOutput} onClick={() => void runExport()}>导出合同</UiButton>
        <WorkspaceSelectionStatus snapshot={headerSelection.snapshot} progress={headerSelection.progress} extra={exportTooMany ? `，一次最多 ${MAX_CONTRACT_EXPORT_RECORDS} 条` : undefined} onClear={headerSelection.clear} />
      </WorkspaceBatchBar>
      {error && <div role="alert" className="mt-4 flex items-center justify-between gap-3 rounded-md border border-[#f4c8be] bg-[#fff7f5] px-3 py-2 text-sm text-[#a94a36]"><span className="inline-flex min-w-0 items-center gap-2"><CircleAlert size={15} />{workspaceRefreshMessage(error, records.length > 0)}</span><button type="button" onClick={() => { setError(null); setListReloadKey((value) => value + 1) }} className="shrink-0 rounded-md border border-[#e6aa9c] bg-white px-3 py-1 text-xs font-semibold hover:bg-[#fff7f5]">重试</button></div>}
      </div>
      <div className={`${error ? 'mt-4 ' : ''}${listLayout.tableCard}`}><WorkspaceTableScroller scrollerRef={tableRef} pageVerticalScroll={listPageVerticalScroll} onScroll={(event) => { onTableScroll(event); setOpenMenu(null) }}><table className="w-full table-fixed text-[13px]" style={{ minWidth: tableMinWidth }}><colgroup><col style={{ width: 44 }} /><col style={{ width: 52 }} />{visibleColumns.map((field) => <col key={field.id} style={{ width: field.width ?? 128 }} />)}<col style={{ width: 76 }} /></colgroup><WorkspaceRecordTableHead fields={visibleColumns} checkbox={<WorkspaceSelectAllCheckbox snapshot={headerSelection.snapshot} noun="合同记录" total={total} busy={headerSelection.busy} disabled={!records.length} workspace="contract" checkboxName="选择当前合同记录" onToggle={() => { void headerSelection.cycle() }} />} filters={filters} sort={sort} onOpenFilter={openFilter} frozenColumns={frozenColumns} showActions={true} /><tbody>{listWindow.topPad > 0 && <tr aria-hidden="true"><td colSpan={listColSpan} style={{ height: listWindow.topPad, padding: 0 }} /></tr>}{records.slice(listWindow.start, listWindow.end).map((record, offset) => {
      const index = listWindow.start + offset
      const selected = selectedIds.has(record.id)
      const withdrawn = isWithdrawnContract(record.contractStatus)
      const { row: rowTone } = withdrawnListRowTone({ withdrawn, selected })
      const stickyTone = workspaceStickyTone({ selected, withdrawn })
      return <tr key={record.id} tabIndex={0} data-withdrawn={withdrawn ? 'true' : undefined} onClick={(event) => handleWorkspaceRowClick(event, { onOpen: () => openDetail(laborRecordKey(record)), onToggle: () => toggleOne(record.id) }, selectOnlyFromCheckboxColumn)} onDoubleClick={() => handleWorkspaceRowDoubleClick(selectOnlyFromCheckboxColumn, () => openDetail(laborRecordKey(record)))} onKeyDown={(event) => handleWorkspaceRowKeyDown(event, { onOpen: () => openDetail(laborRecordKey(record)), onActivate: () => activateRow(record), onMove: (direction) => focusAdjacentWorkspaceRow(event.currentTarget, direction) })} className={`group cursor-pointer text-[#40525b] outline-none focus-visible:bg-[#eef8f5] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#087f68] ${rowTone}`}><td style={workspaceStickyStyle(frozenColumns.lefts.get('__checkbox'))} className={`${workspaceStickyClass({ last: frozenColumns.lastFrozenId === '__checkbox', tone: stickyTone })} ${withdrawn ? withdrawnContractAccentClass : ''} ${workspaceListRowHeightClass(rowHeight)} px-2 py-2 text-center align-middle`} onClick={(event) => handleWorkspaceSelectCellClick(event, () => toggleOne(record.id))}><input type="checkbox" aria-label={`选择合同记录 ${record.businessId || record.feishuRecordId}`} checked={selected} onChange={() => toggleOne(record.id)} onClick={(event) => event.stopPropagation()} className="size-4 accent-[#087f68]" /></td><td style={workspaceStickyStyle(frozenColumns.lefts.get('__index'))} className={`${workspaceStickyClass({ last: frozenColumns.lastFrozenId === '__index', tone: stickyTone })} ${workspaceListRowHeightClass(rowHeight)} px-2 py-2 text-center align-middle tabular-nums text-[#607078]`}>{(page - 1) * pageSize + index + 1}</td>{visibleColumns.map((field) => { const frozenLeft = frozenColumns.lefts.get(field.id); return <td key={field.id} style={workspaceStickyStyle(frozenLeft)} className={`${frozenLeft == null ? '' : `${workspaceStickyClass({ last: frozenColumns.lastFrozenId === field.id, tone: stickyTone })} `}${workspaceListRowHeightClass(rowHeight)} max-w-0 px-2 py-2 align-middle ${rightAligned.has(field.id) ? 'text-right font-semibold tabular-nums text-[#263c43]' : leftAligned.has(field.id) ? 'text-left' : 'text-center'} text-sm text-[#607078]`}>{displayValue(field.id, record)}</td> })}<td style={{ position: 'sticky', right: 0, zIndex: 5 }} className={`${withdrawnListRowTone({ withdrawn, selected }).action} ${workspaceListRowHeightClass(rowHeight)} border-l border-[#edf1f2] px-2 py-2 text-center align-middle`}><button type="button" aria-label={`查看合同历史 ${record.sku || record.businessId || record.feishuRecordId || record.id}`} title="查看历史" onClick={(event) => { event.stopPropagation(); setHistoryRecord(record) }} onKeyDown={(event) => event.stopPropagation()} onDoubleClick={(event) => event.stopPropagation()} className="inline-grid size-8 place-items-center rounded-md text-[#52666d] hover:bg-[#e8f5f1] hover:text-[#087f68] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#087f68]"><History size={16} /></button></td></tr>
    })}{listWindow.bottomPad > 0 && <tr aria-hidden="true"><td colSpan={listColSpan} style={{ height: listWindow.bottomPad, padding: 0 }} /></tr>}</tbody></table>{!records.length && <p className="px-4 py-14 text-center text-sm text-[#607078]">{loading ? <LoadingStatus>正在加载合同队列...</LoadingStatus> : '当前没有符合条件的合同记录。'}</p>}</WorkspaceTableScroller><WorkspacePagination page={page} pageSize={pageSize} total={total} onPageChange={setPage} onPageSizeChange={setPageSize} /></div>
    </section>
    </div>
    {openMenu && menuStyle && createPortal(<WorkspaceColumnFilterMenu field={openMenu.field} meta={filterMetaById.get(openMenu.field)} selectedFilter={filters.find((filter) => filter.field === openMenu.field)} sortField={sort?.field === openMenu.field ? openMenu.field : ''} style={menuStyle} onFilter={(next) => setFilters((current) => applyWorkspaceColumnFilter(current, openMenu.field, next))} onSort={(direction) => { setSort(direction ? { field: openMenu.field, direction } : null); setOpenMenu(null) }} onClose={() => setOpenMenu(null)} />, document.body)}
    {historyRecord && <ContractHistoryDialog recordId={laborRecordKey(historyRecord)} recordLabel={[historyRecord.sku, historyRecord.supplierName].filter(Boolean).join(' · ') || historyRecord.businessId || historyRecord.feishuRecordId || historyRecord.id} onClose={() => setHistoryRecord(null)} />}
  </>
}

export default ContractWorkspace
