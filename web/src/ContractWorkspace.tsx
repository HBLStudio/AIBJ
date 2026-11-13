import { LoadingStatus } from './LoadingStatus'
import { useWorkspaceTestScope } from './useWorkspaceTestScope'
import { WorkspaceStatusBar } from './WorkspaceStatusBar'
import { ContractReadOnlyTable } from './ContractReadOnlyTable'
import { useContractTableColumns } from './useContractTableColumns'
import { useProductionColumnNavigation } from './useProductionColumnNavigation'
import { useWorkspaceListRequest } from './useWorkspaceListRequest'
import { createPortal } from 'react-dom'
import { useEffect, useMemo, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { openAppRecord } from './openAppTab'
import { useListPageVerticalScroll, useOpenRecordsInNewTab, useWorkspaceListDensity } from './operationSettings'
import { workspaceListRowHeight } from './workspaceListDensity'
import { Ban, CheckCircle2, CircleAlert, Clock3, FileOutput, FileText, History, Undo2, UserRoundX } from 'lucide-react'
import { UiButton } from './UiButton'
import { workspaceRefreshMessage } from './workspaceRefreshMessage'
import { contractExportDenial } from '../../shared/contract-export-access'
import { ApiError, requestBlob } from './apiClient'
import { downloadBlob } from './downloadFile'
import {
  MAX_CONTRACT_EXPORT_RECORDS,
  contractFieldById,
  contractFieldValue,
  contractFields,
  laborRecordKey,
  type ContractListRecord,
} from './contractTypes'
import { readableApiError } from './errorMessages'
import { ContractHistoryDialog } from './ContractHistoryDialog'
import { WorkspaceSelectAllCheckbox, WorkspaceSelectionStatus, useWorkspaceHeaderSelection } from './WorkspaceSelectAllCheckbox'
import { workspaceListIdsUrl } from './workspaceListSelection'
import { useOperationCenter } from './OperationCenter'
import { columnFilterValueLabel, materialStyleFilterMeta } from './QuoteListColumnFilter'
import {
  applyWorkspaceColumnFilter,
  columnFilterMenuStyle,
  mergeWorkspaceFilterMeta,
  WorkspaceListConditions,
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
import { WorkspaceTableScroller } from './WorkspaceTableScroller'
import { pinWorkspaceFrozenColumns, workspaceFrozenColumnLefts } from './workspaceStickyColumns'
import {
  emptyWorkspaceListView,
  resolveWorkspaceListView,
  useResetPageWhenFiltersChange,
  useWorkspaceListViewPersistence,
  workspaceListFillClasses,
} from './workspaceListViewState'

type QueueResponse = {
  canIssueContracts?: boolean
  canViewUnassignedPurchaser?: boolean
  testTotal?: number
  records: ContractListRecord[]
  summary: { total: number; byStatus: Record<string, number>; byCategory?: { changed: number; unassignedPurchaser?: number; voided?: number } }
  total?: number
  page?: number
  pageSize?: number
  nextCursor?: WorkspaceListTimeCursor | null
  columnFilterFields?: Array<{ field: string; type?: string; options?: string[] }>
}
type ColumnMenuState = { field: string; rect: DOMRect } | null

export function ContractWorkspace({ canViewUnassignedPurchaser: initialCanViewUnassigned = false, canViewTestRecords = false }: { canViewUnassignedPurchaser?: boolean; canViewTestRecords?: boolean }) {
  const [canIssueContracts, setCanIssueContracts] = useState(false)
  const [canViewUnassignedPurchaser, setCanViewUnassignedPurchaser] = useState(initialCanViewUnassigned)
  const location = useLocation()
  const navigate = useNavigate()
  const openInNewTab = useOpenRecordsInNewTab()
  const listPageVerticalScroll = useListPageVerticalScroll()
  const rowHeight = workspaceListRowHeight(useWorkspaceListDensity())
  const listLayout = workspaceListFillClasses(listPageVerticalScroll)
  const startOperation = useOperationCenter()
  const [initialListView] = useState(() => resolveWorkspaceListView('contract', location.search, emptyWorkspaceListView(), canViewTestRecords))
  const [storedRecords, setRecords] = useState<ContractListRecord[]>([])
  const [storedSummary, setSummary] = useState<QueueResponse['summary']>({ total: 0, byStatus: {} })
  const [storedTotal, setTotal] = useState(0)
  const [testTotal, setTestTotal] = useState<number | undefined>(undefined)
  const [resultUrl, setResultUrl] = useState<string | null>(null)
  const [page, setPage] = useState(initialListView.page)
  const [storedColumnFilterFields, setColumnFilterFields] = useState<QueueResponse['columnFilterFields']>([])
  const [category, setCategory] = useState(initialListView.category === 'changed' || initialListView.category === 'voided' || (initialListView.category === 'unassigned-purchaser' && canViewUnassignedPurchaser) ? initialListView.category : '')
  const [status, setStatus] = useState(category ? '' : initialListView.status)
  const [query, setQuery] = useState(initialListView.query)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set(initialListView.selectedIds))
  const testScope = useWorkspaceTestScope(canViewTestRecords, initialListView.scope, () => {
    setSelectedIds(new Set()); setPage(1); setPageCursors({}); setStatus(''); setCategory('')
  })
  const { scope } = testScope
  const columns = useContractTableColumns()
  const { order: columnOrder, visible: visibleFieldIds, frozen: frozenFieldIds } = columns
  const [filters, setFilters] = useState<WorkspaceColumnFilter[]>(initialListView.filters)
  const [sort, setSort] = useState<WorkspaceSort | null>(initialListView.sort)
  const [openMenu, setOpenMenu] = useState<ColumnMenuState>(null)
  const [listReloadKey, setListReloadKey] = useState(0)
  const [historyRecord, setHistoryRecord] = useState<ContractListRecord | null>(null)
  const [pageSize, setPageSize] = useState(initialListView.pageSize)
  const [pageCursors, setPageCursors] = useState<Record<number, WorkspaceListTimeCursor>>({})
  const { tableRef, onTableScroll, persistNow } = useWorkspaceListViewPersistence(
    'contract',
    { page, pageSize, query, status, category, scope, filters, sort, selectedIds: [...selectedIds] },
    { scrollLeft: initialListView.scrollLeft, scrollTop: initialListView.scrollTop },
    !loading,
    listPageVerticalScroll,
  )
  const resetListPage = useMemo(() => () => {
    setPage(1)
    setPageCursors({})
    setSelectedIds(new Set())
  }, [])

  useResetPageWhenFiltersChange({ query, status, category, filters, sort, pageSize }, resetListPage)

  const listCursor = !sort && page > 1 ? pageCursors[page] ?? null : null
  const listUrl = `/api/supplier-contracts?${workspaceListSearchParams({ page, pageSize, query, status, category, scope, filters, sort, cursor: listCursor })}`
  const records = useMemo(() => resultUrl === listUrl ? storedRecords : [], [resultUrl, listUrl, storedRecords])
  const columnFilterFields = useMemo(() => resultUrl === listUrl ? storedColumnFilterFields : [], [resultUrl, listUrl, storedColumnFilterFields])
  const summary = resultUrl === listUrl ? storedSummary : { total: 0, byStatus: {} as Record<string, number>, byCategory: undefined }
  const total = resultUrl === listUrl ? storedTotal : 0
  const load = useWorkspaceListRequest<QueueResponse>({
    supplierRosterUpdates: true,
    url: listUrl, reloadKey: listReloadKey, setLoading, setError,
    errorMessage: '合同下单队列暂时不可用，请稍后重试。',
    onData(next) {
      setCanIssueContracts(next.canIssueContracts === true)
      setCanViewUnassignedPurchaser(next.canViewUnassignedPurchaser ?? initialCanViewUnassigned)
      setRecords(next.records)
      setResultUrl(listUrl)
      setTestTotal(next.testTotal)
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
  const availableColumnOrder = pinWorkspaceFrozenColumns(columnOrder, frozenFieldIds)
  const visibleColumns = availableColumnOrder.filter((id) => visibleFieldIds.includes(id)).map((id) => contractFieldById.get(id)!).filter(Boolean)
  const frozenColumns = workspaceFrozenColumnLefts(visibleColumns.map((field) => field.id), (id) => columns.widthOf(id, contractFieldById.get(id)?.width ?? 128), frozenFieldIds)
  const locateColumn = useProductionColumnNavigation(tableRef, visibleColumns.map((field) => field.id), (id) => columns.setVisible((current) => current.includes(id) ? current : [...current, id]), records.map((record) => record.id))
  const pageIds = useMemo(() => records.map((record) => record.id), [records])
  const idsUrl = useMemo(
    () => workspaceListIdsUrl(`/api/supplier-contracts?${workspaceListSearchParams({ page, pageSize, query, status, category, scope, filters, sort }).toString()}`),
    [category, scope, filters, page, pageSize, query, sort, status],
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
  const exportTooMany = selectedIds.size > MAX_CONTRACT_EXPORT_RECORDS
  const exportDenial = records.filter((record) => selectedIds.has(record.id))
    .map((record) => contractExportDenial(record.laborStatus, record.contractStatus)).find(Boolean)
  const exportDisabledReason = exportDenial
    ? readableApiError(new ApiError(exportDenial, 403, exportDenial, null), '所选合同当前不能导出。') : undefined
  const canExport = canIssueContracts && selectedIds.size > 0 && !exportTooMany && !exportDenial
  const toggleOne = (id: string) => setSelectedIds((current) => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next })
  const openFilter = (event: React.MouseEvent<HTMLButtonElement>, field: string) => { const rect = event.currentTarget.getBoundingClientRect(); setOpenMenu((current) => current?.field === field ? null : { field, rect }) }
  const openDetail = (recordId: string) => {
    persistNow()
    openAppRecord(`/supplier-contracts/${encodeURIComponent(recordId)}`, navigate, openInNewTab)
  }
  const runExport = () => {
    if (!canIssueContracts || !selectedIds.size) return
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
      label: `导出供应商合同（${ids.length} 条）`,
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
      testScope={testScope.tab(testTotal)}
      countsUnavailable={!records.length && (loading || Boolean(error))}
      label="合同工作台分类筛选"
      selected={category ? `category:${category}` : status}
      onChange={(value) => {
        if (value === 'category:changed' || value === 'category:voided' || (value === 'category:unassigned-purchaser' && canViewUnassignedPurchaser)) {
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
        { value: 'category:voided', label: '作废', count: summary.byCategory?.voided ?? 0, icon: Ban },
      ]}
      secondary={[
        { value: '未下发', label: '未下发', count: summary.byStatus.未下发 ?? 0, icon: Clock3 },
        { value: '已下发', label: '已下发', count: summary.byStatus.已下发 ?? 0, icon: CheckCircle2 },
        { value: '已变更', label: '已变更未下发', count: summary.byStatus.已变更 ?? 0, icon: Clock3 },
        { value: '已撤回', label: '已撤回', count: summary.byStatus.已撤回 ?? 0, icon: Undo2 },
        { value: '已作废', label: '已作废', count: summary.byStatus.已作废 ?? 0, icon: Ban },
      ]}
    />
    <section className={listLayout.section}>
      <div className="shrink-0">
      <WorkspaceToolbar placeholder="搜索记录 ID、SKU、供应商、生产要求、款式或材质；多个关键词用空格分隔" query={query} onQueryChange={setQuery} status={status} onStatusChange={setStatus} onReset={() => { setQuery(''); setStatus(''); setCategory(''); setFilters([]); setSort(null); setListReloadKey((value) => value + 1) }} action={<WorkspaceFieldControls fields={contractFields} columnOrder={availableColumnOrder} visibleFieldIds={visibleFieldIds} frozenFieldIds={frozenFieldIds} onToggle={columns.toggle} onToggleFrozen={columns.toggleFrozen} onLocate={locateColumn} onReorder={columns.reorder} onReset={columns.reset} />}
        leading={<WorkspaceListConditions filters={filters} sort={sort} fieldLabel={(field) => contractFieldById.get(field)?.label ?? field} valueLabel={(filter) => columnFilterValueLabel(filter, filterMetaById.get(filter.field)?.type)} onRemoveFilter={(field) => setFilters((current) => current.filter((item) => item.field !== field))} onClearSort={() => setSort(null)} onClearAll={() => { setFilters([]); setSort(null) }} />}
      />
      <WorkspaceBatchBar label="批量供应商合同操作">
        {canIssueContracts && <UiButton disabled={!canExport} title={exportDisabledReason} icon={FileOutput} onClick={() => void runExport()}>导出供应商合同</UiButton>}
        <WorkspaceSelectionStatus snapshot={headerSelection.snapshot} progress={headerSelection.progress} extra={exportTooMany ? `，一次最多 ${MAX_CONTRACT_EXPORT_RECORDS} 条` : undefined} onClear={headerSelection.clear} />
      </WorkspaceBatchBar>
      {error && <div role="alert" className="mt-4 flex items-center justify-between gap-3 rounded-md border border-[#f4c8be] bg-[#fff7f5] px-3 py-2 text-sm text-[#a94a36]"><span className="inline-flex min-w-0 items-center gap-2"><CircleAlert size={15} />{workspaceRefreshMessage(error, records.length > 0)}</span><button type="button" onClick={() => { setError(null); setListReloadKey((value) => value + 1) }} className="shrink-0 rounded-md border border-[#e6aa9c] bg-white px-3 py-1 text-xs font-semibold hover:bg-[#fff7f5]">重试</button></div>}
      </div>
      <div className={`${error ? 'mt-4 ' : ''}${listLayout.tableCard}`}><WorkspaceTableScroller scrollerRef={tableRef} pageVerticalScroll={listPageVerticalScroll} onScroll={(event) => { onTableScroll(event); setOpenMenu(null) }}><ContractReadOnlyTable records={records} fields={visibleColumns} columns={columns} viewport={tableRef} frozenColumns={frozenColumns} selectedIds={selectedIds} page={page} pageSize={pageSize} rowHeight={rowHeight} checkbox={<WorkspaceSelectAllCheckbox snapshot={headerSelection.snapshot} noun="合同记录" total={total} busy={headerSelection.busy} disabled={loading || !records.length} workspace="contract" checkboxName="选择当前合同记录" onToggle={() => { void headerSelection.cycle() }} />} filters={filters} sort={sort} onOpenFilter={openFilter} onToggle={toggleOne} onClearRows={headerSelection.clear} onOpenDetail={(record) => openDetail(laborRecordKey(record))} onHistory={setHistoryRecord} />{!records.length && !error && <p className="px-4 py-14 text-center text-sm text-[#607078]">{loading ? <LoadingStatus>正在加载合同队列...</LoadingStatus> : '当前没有符合条件的合同记录。'}</p>}</WorkspaceTableScroller><WorkspacePagination page={page} pageSize={pageSize} total={total} loading={loading} error={error} onPageChange={setPage} onPageSizeChange={setPageSize} /></div>
    </section>
    </div>
    {openMenu && menuStyle && createPortal(<WorkspaceColumnFilterMenu field={openMenu.field} meta={filterMetaById.get(openMenu.field)} selectedFilter={filters.find((filter) => filter.field === openMenu.field)} sortField={sort?.field === openMenu.field ? openMenu.field : ''} style={menuStyle} onFilter={(next) => setFilters((current) => applyWorkspaceColumnFilter(current, openMenu.field, next))} onSort={(direction) => { setSort(direction ? { field: openMenu.field, direction } : null); setOpenMenu(null) }} onClose={() => setOpenMenu(null)} />, document.body)}
    {historyRecord && <ContractHistoryDialog recordId={laborRecordKey(historyRecord)} recordLabel={[historyRecord.sku, historyRecord.supplierName].filter(Boolean).join(' · ') || historyRecord.businessId || historyRecord.feishuRecordId || historyRecord.id} onClose={() => setHistoryRecord(null)} />}
  </>
}

export default ContractWorkspace
