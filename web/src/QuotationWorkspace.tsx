import { useCallback, useEffect, useMemo, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import {
  ArrowLeftRight,
  ClipboardList,
  Check,
  Copy,
  Factory,
  FileOutput,
  History,
  Plus,
  PencilRuler,
  ScanSearch,
  Send,
  RefreshCw,
  RotateCcw,
  Trash2,
  WifiOff,
  Zap,
} from 'lucide-react'
import { WorkspaceActionButton as UiButton } from './WorkspaceActionButton'
import { WorkspaceActionMenu } from './WorkspaceActionMenu'
import { QuoteCreateDialog } from './QuoteCreateDialog'
import { MAX_QUOTE_EXPORT_RECORDS, type QuoteRow } from './quoteTypes'
import { parseJsonObject } from '../../shared/json'
import { QuoteListControls, defaultQuoteColumnOrder, mergeQuoteColumnOrder, quoteTableColumns, type QuoteColumnId } from './QuoteListControls'
import { useProductionColumnNavigation } from './useProductionColumnNavigation'
import { WorkspaceBatchBar, WorkspaceToolbar, type WorkspaceHeaderFilterConfig, type WorkspaceOperationTarget } from './WorkspaceListControls'
import { WorkspaceOperationDropdowns } from './WorkspaceOperationDropdowns'
import { WorkspaceCustomExportButton } from './WorkspaceCustomExportButton'
import { SearchHighlightProvider } from './SearchHighlight'
import { normalizeWorkspaceSearchScope, workspaceSearchScopeOptions } from '../../shared/workspace-search'
import type { WorkspaceSortRule } from './workspaceListModel'
import { isWorkspaceFrozenDataColumn, pinWorkspaceFrozenColumns, workspaceFrozenColumnLefts } from './workspaceStickyColumns'
import { pinWorkspaceStatusColumn } from './workspaceStatusColumn'
import type { QuoteListColumnFilter } from './QuoteListColumnFilter'
import { quoteStatusOptions, quoteWorkspaceFieldOptions, quoteWorkspaceFilterMeta } from './quoteWorkspaceFilterFields'
import { WorkspaceFilterFieldEditor, WorkspaceFilterSortControl } from './WorkspaceFilterSortControl'
import { WorkspaceStatusFilterMenu } from './WorkspaceStatusFilterMenu'
import { applyWorkspaceHeaderFilter, applyWorkspaceHeaderSort } from './workspaceFilterSort'
import { workspaceOrderStatusText } from './workspaceStatusColumn'
import { displayQuoteStatus } from '../../shared/workspace-status-labels'
import { QuoteBatchSubmitReviewDialog } from './QuoteBatchSubmitReviewDialog'
import { QuoteBatchReviewDialog } from './QuoteBatchReviewDialog'
import { QuoteBatchSyncConfirmDialog } from './QuoteBatchSyncConfirmDialog'
import { QuoteSyncSourceModal } from './QuoteSyncSourceModal'
import { quoteSyncCandidatesDescription } from '../../shared/quote-sync'
import { WorkspaceSelectionStatus, useWorkspaceHeaderSelection } from './WorkspaceSelectAllCheckbox'
import { ConfirmDialog } from './ConfirmDialog'
import { BatchPreflightDialog } from './BatchPreflightDialog'
import { BatchProductionOrderDialog, ProductionOrderDialog } from './ProductionOrderDialog'
import { useOperationNotify } from './OperationCenter'
import { openAppRecord } from './openAppTab'
import { WorkspaceStatusBar } from './WorkspaceStatusBar'
import { workspaceRefreshMessage } from './workspaceRefreshMessage'
import { QuoteWorkspaceTable } from './QuoteWorkspaceTable'
import { useListPageVerticalScroll, useOpenRecordsInNewTab, useSelectOnlyFromCheckboxColumn, useWorkspaceListDensity } from './operationSettings'
import { workspaceListRowHeight } from './workspaceListDensity'
import { isQuoteRecognizing, QUOTE_RECOGNITION_BLOCKED_MESSAGE } from './quoteRecognitionUi'
import { emptyWorkspaceListView, resolveWorkspaceListView, shouldToggleWorkspaceRowOnActivate, useResetPageWhenFiltersChange, useWorkspaceListViewPersistence, workspaceListFillClasses } from './workspaceListViewState'
import { useQuoteWorkspaceListData } from './useQuoteWorkspaceListData'
import { useQuoteWorkspaceActions } from './useQuoteWorkspaceActions'
import { withWorkspaceRecordScope } from './workspaceRecordScope'
import { useWorkspaceTestScope } from './useWorkspaceTestScope'

const quoteColumnStorageKey = 'aibj.quote-table-columns.v4'

export function QuotationWorkspace({ canViewTestRecords = false, canCreateQuote = true, canSubmitReview = false, canReviewQuotes = false, canCreateProductionOrder = false, grayEnabled = false }: { canViewTestRecords?: boolean; canCreateQuote?: boolean; canSubmitReview?: boolean; canReviewQuotes?: boolean; canCreateProductionOrder?: boolean; grayEnabled?: boolean }) {
  const location = useLocation()
  const navigate = useNavigate()
  const openInNewTab = useOpenRecordsInNewTab()
  const selectOnlyFromCheckboxColumn = useSelectOnlyFromCheckboxColumn()
  const listPageVerticalScroll = useListPageVerticalScroll()
  const rowHeight = workspaceListRowHeight(useWorkspaceListDensity())
  const listLayout = workspaceListFillClasses(listPageVerticalScroll)
  const notify = useOperationNotify()
  const [nowMs, setNowMs] = useState(() => Date.now())
  const [initialListView] = useState(() => resolveWorkspaceListView('quotation', location.search, emptyWorkspaceListView({ status: 'all' }), canViewTestRecords))
  const [status, setStatus] = useState(initialListView.status || 'all')
  const [query, setQuery] = useState(initialListView.query)
  const [searchScope, setSearchScope] = useState(() => normalizeWorkspaceSearchScope('quotation', initialListView.searchScope))
  const [columnFilters, setColumnFilters] = useState<QuoteListColumnFilter[]>(initialListView.filters)
  const [filterLogic, setFilterLogic] = useState<'and' | 'or'>(initialListView.filterLogic ?? 'and')
  const [sorts, setSorts] = useState<WorkspaceSortRule[]>(() => initialListView.sorts ?? (initialListView.sort ? [initialListView.sort] : []))
  const [newQuoteOpen, setNewQuoteOpen] = useState(false)
  const [page, setPage] = useState(initialListView.page)
  const [pageSize, setPageSize] = useState(initialListView.pageSize)

  const [selectedQuoteIds, setSelectedQuoteIds] = useState<Set<string>>(() => new Set(initialListView.selectedIds))
  const testScope = useWorkspaceTestScope(canViewTestRecords, initialListView.scope, () => {
    setSelectedQuoteIds(new Set()); setPage(1); setStatus('all')
  })
  const { scope } = testScope
  const [batchSubmitError, setBatchSubmitError] = useState<string | null>(null)
  const [columnOrder, setColumnOrder] = useState<QuoteColumnId[]>(defaultQuoteColumnOrder)
  const [visibleColumnIds, setVisibleColumnIds] = useState<QuoteColumnId[]>(defaultQuoteColumnOrder)
  const [columnPreferencesLoaded, setColumnPreferencesLoaded] = useState(false)
  const availableColumnIds = defaultQuoteColumnOrder
  useEffect(() => {
    try {
      const saved = parseJsonObject(window.localStorage.getItem(quoteColumnStorageKey) ?? '')
      const valid = new Set(defaultQuoteColumnOrder)
      const order = Array.isArray(saved?.order) ? saved.order.filter((id): id is QuoteColumnId => typeof id === 'string' && valid.has(id as QuoteColumnId)) : []
      const mergedOrder = mergeQuoteColumnOrder(order)
      const hidden = new Set(Array.isArray(saved?.hiddenIds) ? saved.hiddenIds.filter((id): id is QuoteColumnId => typeof id === 'string' && valid.has(id as QuoteColumnId)) : [])
      setColumnOrder(mergedOrder)
      setVisibleColumnIds(pinWorkspaceStatusColumn(mergedOrder.filter((id) => !hidden.has(id)), 'status'))
    } catch { /* invalid preferences use defaults */ }
    setColumnPreferencesLoaded(true)
  }, [])
  useEffect(() => {
    if (!columnPreferencesLoaded) return
    setVisibleColumnIds((current) => current.filter((id) => availableColumnIds.includes(id)))
  }, [availableColumnIds, columnPreferencesLoaded])
  useEffect(() => {
    if (!columnPreferencesLoaded) return
    const hiddenIds = columnOrder.filter((id) => !visibleColumnIds.includes(id))
    try {
      window.localStorage.setItem(quoteColumnStorageKey, JSON.stringify({ order: columnOrder, hiddenIds }))
    } catch { /* storage may be disabled; preferences remain available for this session */ }
  }, [columnOrder, visibleColumnIds, columnPreferencesLoaded])
  const listData = useQuoteWorkspaceListData({
    page, pageSize, query, searchScope, status, scope, columnFilters, filterLogic, sorts,
    setSelectedQuoteIds,
  })
  const {
    quoteRows, quoteTotal, quoteSummary, columnFilterFields, quoteListError,
    quoteListLoading, eventStreamStatus, reloadQuoteList, testTotal,
  } = listData
  const pageQuoteIds = useMemo(
    () => quoteRows.map((quote) => quote.feishuRecordId ?? quote.localId).filter((id): id is string => Boolean(id)),
    [quoteRows],
  )
  const actions = useQuoteWorkspaceActions({
    scope,
    canSubmitReview, canReviewQuotes, canCreateProductionOrder,
    quoteRows, setSelectedQuoteIds, reloadQuoteList, setBatchSubmitError,
  })
  const {
    batchSubmitPreview, setBatchSubmitPreview, urgentQuota, batchReviewPreview, setBatchReviewPreview,
    batchSubmitPreviewing, batchSyncPreview, batchSyncCandidatesOpen,
    setBatchSyncCandidatesOpen, batchSyncSourceRecordId, setBatchSyncSourceRecordId, batchSyncSourceType, setBatchSyncSourceType, batchSyncPreviewing,
    batchMutationBusy, productionOrderQuote, setProductionOrderQuote,
    batchProductionOrderPreview, setBatchProductionOrderPreview, batchPreflightState, setBatchPreflightState, confirmation, setConfirmation, confirmationBusy, setConfirmationBusy,
    openQuoteSubmitReview, submitBatchReview, runQuoteUrgent, openBatchQuoteReview, submitBatchQuoteReview,
    openBatchSync, submitBatchSync, closeBatchSync,
    openProductionOrder, createProductionOrder, openBatchProductionOrder, batchProductionOrder, runQuoteExport, batchCopy, batchDelete,
  } = actions
  const closeBatchQuoteReview = useCallback(() => setBatchReviewPreview(null), [setBatchReviewPreview])
  const headerSelection = useWorkspaceHeaderSelection({
    pageIds: pageQuoteIds,
    selectedIds: selectedQuoteIds,
    setSelectedIds: setSelectedQuoteIds,
  })
  const displayedQuotes = quoteRows
  const pageCount = Math.max(1, Math.ceil(quoteTotal / pageSize))
  const currentPage = quoteListLoading ? page : Math.min(page, pageCount)
  const pageQuotes = displayedQuotes
  const pageRecognizingCount = pageQuotes.filter(isQuoteRecognizing).length
  const needsRecognitionClock = pageQuotes.some((quote) => isQuoteRecognizing(quote) && quote.recognitionStartedAt)
  const listSort = sorts[0] ?? null
  const { tableRef, onTableScroll, persistNow } = useWorkspaceListViewPersistence(
    'quotation',
    { page, pageSize, query, searchScope, status, scope, filters: columnFilters, filterLogic, sorts, sort: listSort, selectedIds: [...selectedQuoteIds] },
    { scrollLeft: initialListView.scrollLeft, scrollTop: initialListView.scrollTop },
    !quoteListLoading,
    listPageVerticalScroll,
  )
  const resetListPage = useCallback(() => setPage(1), [])
  useEffect(() => {
    if (!needsRecognitionClock) return
    setNowMs(Date.now())
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [needsRecognitionClock])
  useResetPageWhenFiltersChange({ query, searchScope, status, scope, filters: columnFilters, filterLogic, sorts, sort: listSort, pageSize }, resetListPage)
  useEffect(() => {
    if (quoteListLoading) return
    if (page > pageCount) setPage(pageCount)
  }, [page, pageCount, quoteListLoading])
  const visibleColumns = pinWorkspaceStatusColumn(pinWorkspaceFrozenColumns(columnOrder.filter((id) => availableColumnIds.includes(id) && visibleColumnIds.includes(id))), 'status')
  const frozenColumns = workspaceFrozenColumnLefts(visibleColumns, (id) => quoteTableColumns.find((column) => column.id === id)?.width ?? 0, pinWorkspaceStatusColumn(visibleColumns.filter(isWorkspaceFrozenDataColumn), 'status'))
  const columnFilterFieldMap = useMemo(() => quoteWorkspaceFilterMeta(columnFilterFields), [columnFilterFields])
  const quoteFilterFields = useMemo(() => quoteWorkspaceFieldOptions(columnFilterFieldMap), [columnFilterFieldMap])
  const renderQuoteHeaderFilter = (columnId: QuoteColumnId): WorkspaceHeaderFilterConfig | undefined => {
    if (columnId === 'cadImages') return undefined
    const selectedFilter = columnFilters.find((filter) => filter.field === columnId)
    const statusSort = columnId === 'status'
      ? sorts.find((rule) => rule.field === 'status' || rule.field === 'orderStatus')
      : undefined
    const selectedSort = sorts.find((rule) => rule.field === columnId)
    return {
      meta: columnFilterFieldMap.get(columnId),
      selectedFilter: selectedFilter ?? (statusSort ? columnFilters.find((filter) => filter.field === statusSort.field) : undefined),
      sortField: statusSort ? columnId : selectedSort?.field ?? '',
      sortDirection: statusSort?.direction ?? selectedSort?.direction,
      onFilter: (next) => setColumnFilters((current) => applyWorkspaceHeaderFilter(current, columnId, next) as QuoteListColumnFilter[]),
      onSort: (direction) => setSorts((current) => applyWorkspaceHeaderSort(current, columnId, direction)),
      ...(columnId === 'status' ? {
        renderMenu: (args) => <WorkspaceStatusFilterMenu
          workflowField="status"
          filters={columnFilters}
          sortField={statusSort?.field ?? ''}
          sortDirection={statusSort?.direction}
          fieldMeta={columnFilterFieldMap}
          style={args.style}
          workflowValueLabel={displayQuoteStatus}
          onFilter={(field, next) => setColumnFilters((current) => applyWorkspaceHeaderFilter(current, field, next) as QuoteListColumnFilter[])}
          onSort={(field, direction) => setSorts((current) => applyWorkspaceHeaderSort(current, field, direction))}
          onClose={args.onClose}
        />,
      } : {}),
    }
  }
  // Reserve room for the longest available label and the history button on the same line.
  const actionColumnWidth = canCreateProductionOrder ? 232 : (canSubmitReview || canReviewQuotes) ? 184 : 52
  const quoteTableMinWidth = 44 + 52 + visibleColumns.reduce((total, id) => total + (quoteTableColumns.find((column) => column.id === id)?.width ?? 0), 0) + actionColumnWidth
  const exportTooMany = selectedQuoteIds.size > MAX_QUOTE_EXPORT_RECORDS
  const toggleQuoteSelection = (id: string) => setSelectedQuoteIds((current) => {
    const next = new Set(current)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })
  const openQuoteDetail = (detailId: string) => {
    persistNow()
    openAppRecord(withWorkspaceRecordScope(`/quotes/${encodeURIComponent(detailId)}`, scope), navigate, openInNewTab)
  }
  const openQuoteRow = (quote: QuoteRow) => {
    const detailId = quote.businessId ?? quote.feishuRecordId ?? quote.localId
    if (!detailId) return
    if (isQuoteRecognizing(quote)) {
      notify('info', QUOTE_RECOGNITION_BLOCKED_MESSAGE)
      return
    }
    openQuoteDetail(detailId)
  }
  const activateQuoteRow = (quote: QuoteRow) => {
    const detailId = quote.feishuRecordId ?? quote.localId
    if (!detailId) return
    if (shouldToggleWorkspaceRowOnActivate(selectOnlyFromCheckboxColumn)) {
      toggleQuoteSelection(detailId)
      return
    }
    openQuoteRow(quote)
  }
  const toggleColumn = (id: QuoteColumnId) => { if (id === 'status') return; setVisibleColumnIds((current) => current.includes(id) ? (current.length === 1 ? current : current.filter((item) => item !== id)) : [...current, id]) }
  const locateColumn = useProductionColumnNavigation(tableRef, visibleColumns, field => {
    const id = availableColumnIds.find(column => column === field)
    if (id && !visibleColumnIds.includes(id)) toggleColumn(id)
  }, pageQuoteIds)
  const reorderColumns = (sourceId: QuoteColumnId, targetId: QuoteColumnId, placeAfter: boolean) => setColumnOrder((current) => {
    if (sourceId === 'status' || targetId === 'status' && !placeAfter) return current
    const sourceIndex = current.indexOf(sourceId)
    const targetIndex = current.indexOf(targetId)
    if (sourceIndex < 0 || targetIndex < 0 || sourceIndex === targetIndex) return current
    const next = current.slice()
    next.splice(sourceIndex, 1)
    const nextTargetIndex = next.indexOf(targetId)
    next.splice(nextTargetIndex + (placeAfter ? 1 : 0), 0, sourceId)
    return pinWorkspaceStatusColumn(next, 'status')
  })
  const resetColumns = () => { setColumnOrder(defaultQuoteColumnOrder); setVisibleColumnIds(availableColumnIds) }
  const renderOperations = (target: WorkspaceOperationTarget) => {
    const { ids, singleRowTarget } = target
    const selectedRows = pageQuotes.filter((quote) => ids.has(quote.feishuRecordId ?? quote.localId ?? ''))
    const singleRow = singleRowTarget ? selectedRows[0] : undefined
    const hasOffPage = !singleRowTarget && ids.size > selectedRows.length
    const anyEligible = (isEligible: (quote: QuoteRow) => boolean) => hasOffPage || selectedRows.some(isEligible)
    const hasSubmittable = anyEligible((quote) => Boolean(quote.canEditForWorkflow) && !isQuoteRecognizing(quote) && (quote.status === '业务确认' || quote.status === '退回业务'))
    const hasReviewable = anyEligible((quote) => Boolean(quote.canEditForWorkflow) && !isQuoteRecognizing(quote) && quote.status === '报价审核')
    const hasUrgent = anyEligible((quote) => Boolean(quote.canCopy || quote.canEditForWorkflow) && !isQuoteRecognizing(quote) && quote.status === '报价审核')
    const hasApprovableForProduction = anyEligible((quote) => Boolean(quote.canCopy) && !isQuoteRecognizing(quote) && quote.status === '审核通过')
    const hasCopyable = anyEligible((quote) => Boolean(quote.canCopy))
    const hasDeletable = anyEligible((quote) => Boolean(quote.canDelete))
    // Approved quotes can still pass sync preview while they have no production order.
    const canSync = anyEligible((quote) => !isQuoteRecognizing(quote) && (Boolean(quote.canEditForWorkflow) || (quote.status === '审核通过' && !quote.hasProductionOrder)))
    const urgentExhausted = urgentQuota !== null && urgentQuota.remaining <= 0
    const quotaHint = urgentExhausted ? `今日加急次数已用完（${urgentQuota.limit} 次）` : undefined
    const emptyHint = ids.size === 0 ? '请先选择报价记录' : undefined
    const subject = singleRowTarget ? '本单报价' : '所选报价'
    const disabledSubmit = batchSubmitPreviewing || !hasSubmittable
    const disabledReview = batchSubmitPreviewing || !hasReviewable
    return <WorkspaceOperationDropdowns groups={{
      submit: (canCreateProductionOrder || canSubmitReview || canReviewQuotes) ? <>
        {canCreateProductionOrder && <UiButton icon={Send} variant="primary" disabled={batchMutationBusy || !hasApprovableForProduction}
          title={emptyHint ?? (!hasApprovableForProduction ? `${subject}未通过审核或无权创建生产单` : undefined)}
          onClick={() => { if (singleRowTarget && singleRow) openProductionOrder(singleRow); else void openBatchProductionOrder(ids) }}>
          {singleRowTarget ? '按本单报价创建生产单' : '按已选报价创建生产单'}
        </UiButton>}
        {canSubmitReview && <>
          <UiButton icon={Send} variant="primary" disabled={disabledSubmit}
            title={emptyHint ?? (!hasSubmittable ? `${subject}不符合提交审核条件` : undefined)}
            onClick={() => void openQuoteSubmitReview(false, target)}>提交{subject}审核</UiButton>
          <UiButton icon={Zap} variant="primary" disabled={disabledSubmit || urgentExhausted}
            title={quotaHint ?? emptyHint ?? (!hasSubmittable ? `${subject}不符合加急提交条件` : undefined)}
            onClick={() => void openQuoteSubmitReview(true, target)}>加急提交{subject}审核</UiButton>
          <UiButton icon={Zap} variant="primary" disabled={batchSubmitPreviewing || !hasUrgent || urgentExhausted}
            title={quotaHint ?? emptyHint ?? (!hasUrgent ? `${subject}不符合加急处理条件` : undefined)}
            onClick={() => void runQuoteUrgent(target)}>加急处理{subject}</UiButton>
        </>}
        {canReviewQuotes && <UiButton icon={Check} variant="primary" disabled={disabledReview}
          title={emptyHint ?? (!hasReviewable ? `${subject}不符合审核条件` : undefined)}
          onClick={() => void openBatchQuoteReview('approve', target)}>审核通过{subject}</UiButton>}
      </> : undefined,
      export: <>
        <UiButton icon={FileOutput} disabled={!ids.size || ids.size > MAX_QUOTE_EXPORT_RECORDS}
          title={emptyHint ?? (ids.size > MAX_QUOTE_EXPORT_RECORDS ? `一次最多导出 ${MAX_QUOTE_EXPORT_RECORDS} 条报价` : undefined)}
          onClick={() => runQuoteExport(ids)}>导出{subject} Excel</UiButton>
        <WorkspaceCustomExportButton workspace="quotation" selectedIds={ids} currentRecord={singleRowTarget} scope={scope} visibleFieldIds={visibleColumns} />
      </>,
      edit: canReviewQuotes && <UiButton icon={ArrowLeftRight} variant="warning" disabled={!canSync || batchSyncPreviewing}
        title={emptyHint ?? (!canSync ? `${subject}不符合明细同步条件` : undefined)} onClick={() => void openBatchSync(target)}>
        {batchSyncPreviewing ? '正在检查...' : singleRowTarget ? '从其他报价同步明细到本单' : '从其他报价同步明细'}
      </UiButton>,
      copy: canCreateQuote && <UiButton icon={Copy} disabled={batchMutationBusy || !hasCopyable}
        title={emptyHint ?? (!hasCopyable ? `${subject}不可复制` : undefined)} onClick={() => batchCopy(target)}>复制{subject}</UiButton>,
      sendBack: canReviewQuotes && <UiButton icon={RotateCcw} variant="warning" disabled={disabledReview}
        title={emptyHint ?? (!hasReviewable ? `${subject}不符合退回条件` : undefined)}
        onClick={() => void openBatchQuoteReview('return', target)}>退回{subject}给业务员</UiButton>,
      delete: canCreateQuote && <UiButton icon={Trash2} variant="danger" disabled={batchMutationBusy || !hasDeletable}
        title={emptyHint ?? (!hasDeletable ? `${subject}不可删除` : undefined)} onClick={() => void batchDelete(target)}>删除{subject}</UiButton>,
      other: canReviewQuotes && <UiButton icon={ArrowLeftRight} disabled={disabledReview}
        title={emptyHint ?? (!hasReviewable ? `${subject}不符合转交条件` : undefined)}
        onClick={() => void openBatchQuoteReview('transfer', target)}>转交{subject}给报价员</UiButton>,
    }} />
  }
  return <WorkspaceActionMenu>
    <div className={listLayout.root}>
      <WorkspaceStatusBar
        testScope={testScope.tab(testTotal)}
        countsUnavailable={!quoteRows.length && (quoteListLoading || Boolean(quoteListError))}
        label="报价工作台分类筛选"
        selected={status}
        onChange={(value) => { setStatus(value); setPage(1) }}
        secondaryLabel="流程状态"
        primary={[
          { value: 'all', label: '全部', count: quoteSummary.all, icon: ClipboardList },
          { value: 'recognizing', label: '识别中', count: quoteSummary.recognizing ?? 0, icon: ScanSearch },
          { value: 'sent', label: '合同已下发', count: quoteSummary.sent ?? 0, icon: Send },
          { value: 'legacy_import', label: '历史导入', count: quoteSummary.legacyImport ?? 0, icon: History },
          { value: 'production_ordered', label: '已转生产单', count: quoteSummary.productionOrdered ?? 0, icon: Factory },
          { value: 'design', label: '设计开发单', count: quoteSummary.design ?? 0, icon: PencilRuler },
        ]}
        secondary={quoteStatusOptions.map((value) => ({
          value,
          label: displayQuoteStatus(value),
          count: quoteSummary[({ '业务确认': 'businessConfirmation', '报价审核': 'quoteReview', '审核通过': 'approved', '退回业务': 'returned' } as Record<string, keyof typeof quoteSummary>)[value] ?? 'businessConfirmation'] ?? 0,
        }))}
      />
    <section className={listLayout.section}>
      <div className="shrink-0">
      <WorkspaceToolbar workspace="quotation" recordScope={scope}
        placeholder="搜索单据编号、原报价单号、SKU、客户名称、产品描述、款式、材质或人员；多个关键词用空格分隔" query={query} onQueryChange={setQuery} searchScope={searchScope} searchScopeOptions={workspaceSearchScopeOptions('quotation')} onSearchScopeChange={setSearchScope} action={<QuoteListControls compact columnOrder={columnOrder.filter((id) => availableColumnIds.includes(id))} visibleColumnIds={visibleColumnIds.filter((id) => availableColumnIds.includes(id))} onLocate={locateColumn} onToggleColumn={toggleColumn} onReorderColumns={reorderColumns} onResetColumns={resetColumns} />}
        leading={<WorkspaceFilterSortControl
          fields={quoteFilterFields}
          filters={columnFilters}
          filterLogic={filterLogic}
          sorts={sorts}
          filterMeta={columnFilterFieldMap}
          onApply={(nextFilters, nextLogic, nextSorts) => {
            setColumnFilters(nextFilters as QuoteListColumnFilter[])
            setFilterLogic(nextLogic)
            setSorts(nextSorts)
          }}
          renderFilterEditor={(args) => <WorkspaceFilterFieldEditor {...args} displayValue={args.field === 'orderStatus' ? workspaceOrderStatusText : args.field === 'status' ? displayQuoteStatus : undefined} />}
        />}
      />
      {eventStreamStatus === 'reconnecting' && <div role="status" className="mt-3 flex items-center justify-between gap-3 rounded-md border border-[#f1d8a8] bg-[#fffaf0] px-3 py-2 text-sm text-[#8a5b13]"><span className="inline-flex min-w-0 items-center gap-2"><WifiOff size={15} />实时更新连接中断，正在重连。</span><button type="button" onClick={reloadQuoteList} title="刷新报价列表" aria-label="刷新报价列表" className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[#e7c98f] bg-white px-2.5 py-1 text-xs font-semibold hover:bg-[#fff4d9]"><RefreshCw size={13} />刷新列表</button></div>}
      {pageRecognizingCount > 0 && <div role="status" data-quote-recognition-banner className="mt-3 rounded-md border border-[#f1d8a8] bg-[#fffaf0] px-3 py-2 text-sm text-[#8a5b13]">本页 {pageRecognizingCount} 条正在识别</div>}
      {!quoteListLoading && !quoteListError && quoteTotal === 0 && columnFilters.length > 0 && <div className="mt-3 flex items-center justify-between gap-3 rounded-md border border-dashed border-[#cfdcdf] bg-white px-3 py-2 text-sm text-muted"><span>没有匹配的报价记录，已保留筛选条件。</span><div className="flex shrink-0 gap-2"><button type="button" onClick={() => setColumnFilters([])} className="rounded border border-border bg-white px-2 py-1 text-xs font-medium text-text hover:border-focus hover:text-brand">清除筛选</button><button type="button" onClick={reloadQuoteList} className="rounded border border-border bg-white px-2 py-1 text-xs font-medium text-text hover:border-focus hover:text-brand">重新加载</button></div></div>}
      <WorkspaceBatchBar label="批量报价操作" selectedIds={selectedQuoteIds}
        selection={<WorkspaceSelectionStatus snapshot={headerSelection.snapshot} extra={exportTooMany ? `，一次最多 ${MAX_QUOTE_EXPORT_RECORDS} 条` : undefined} onClear={headerSelection.clear} />}
        end={canCreateQuote && <UiButton variant="primary" icon={Plus} onClick={() => setNewQuoteOpen(true)}>新建报价</UiButton>}>
        {renderOperations}
      </WorkspaceBatchBar>
      {(quoteListError || batchSubmitError) && <div role="alert" className="mt-4 flex items-center justify-between gap-3 rounded-md border border-[#f4c8be] bg-[#fff7f5] px-3 py-2 text-sm text-[#a94a36]"><span>{workspaceRefreshMessage(quoteListError ?? batchSubmitError ?? '', Boolean(quoteListError && quoteRows.length))}</span><button type="button" onClick={() => { setBatchSubmitError(null); reloadQuoteList() }} className="shrink-0 rounded-md border border-[#e6aa9c] bg-white px-3 py-1 text-xs font-semibold hover:bg-[#fff7f5]">重试</button></div>}
      </div>
      <div className={`${quoteListError || batchSubmitError ? 'mt-4 ' : ''}${listLayout.tableCard}`}>
        <SearchHighlightProvider query={query} scope={searchScope} module="quotation">
        <QuoteWorkspaceTable
          tableRef={tableRef}
          pageVerticalScroll={listPageVerticalScroll}
          onTableScroll={onTableScroll}
          quoteTableMinWidth={quoteTableMinWidth}
          frozenColumns={frozenColumns}
          visibleColumns={visibleColumns}
          headerSelection={headerSelection}
          quoteTotal={quoteTotal}
          pageQuoteIds={pageQuoteIds}
          actionColumnWidth={actionColumnWidth}
          pageQuotes={pageQuotes}
          currentPage={currentPage}
          pageSize={pageSize}
          rowHeight={rowHeight}
          nowMs={nowMs}
          selectedQuoteIds={selectedQuoteIds}
          quoteListLoading={quoteListLoading}
          quoteListError={quoteListError}
          selectOnlyFromCheckboxColumn={selectOnlyFromCheckboxColumn}
          onToggleSelection={toggleQuoteSelection}
          onOpenQuote={openQuoteRow}
          onActivateQuote={activateQuoteRow}
          renderRowPrimaryAction={(quote, recordId) => {
            if (isQuoteRecognizing(quote)) return null
            if (canSubmitReview && quote.canEditForWorkflow && (quote.status === '业务确认' || quote.status === '退回业务')) {
              return <UiButton variant="primary" size="sm" icon={Send} disabled={batchSubmitPreviewing} onClick={(event) => { event.stopPropagation(); void openQuoteSubmitReview(false, { ids: new Set([recordId]), singleRowTarget: true }) }} onDoubleClick={(event) => event.stopPropagation()}>提交报价审核</UiButton>
            }
            if (canReviewQuotes && quote.canEditForWorkflow && quote.status === '报价审核') {
              return <UiButton variant="primary" size="sm" icon={Check} disabled={batchSubmitPreviewing} onClick={(event) => { event.stopPropagation(); void openBatchQuoteReview('approve', { ids: new Set([recordId]), singleRowTarget: true }) }} onDoubleClick={(event) => event.stopPropagation()}>审核通过报价</UiButton>
            }
            if (canCreateProductionOrder && quote.canCopy && quote.status === '审核通过') {
              return <UiButton variant="primary" size="sm" icon={Factory} onClick={(event) => { event.stopPropagation(); openProductionOrder(quote) }} onDoubleClick={(event) => event.stopPropagation()}>按此报价创建生产单</UiButton>
            }
            return null
          }}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
          renderHeaderFilter={renderQuoteHeaderFilter}
        />
        </SearchHighlightProvider>
      </div>
    </section>
    </div>
    {batchSubmitPreview && <QuoteBatchSubmitReviewDialog items={batchSubmitPreview.items} assignees={batchSubmitPreview.assignees} defaultUnionId={batchSubmitPreview.defaultUnionId} excludedCount={batchSubmitPreview.excludedCount} urgent={batchSubmitPreview.urgent} single={batchSubmitPreview.single} onClose={() => setBatchSubmitPreview(null)} onSubmit={submitBatchReview} />}
    {batchReviewPreview && <QuoteBatchReviewDialog
      {...batchReviewPreview}
      onClose={closeBatchQuoteReview}
      onSubmit={(reason, targetUnionId) => submitBatchQuoteReview(batchReviewPreview, reason, targetUnionId)}
    />}
    {batchSyncCandidatesOpen && batchSyncPreview && <QuoteSyncSourceModal scope={scope} quoteId={batchSyncPreview.candidateQuoteId} excludedRecordIds={batchSyncPreview.targets.map((target) => target.recordId)} title={batchSyncPreview.singleTarget ? '选择本单同步来源' : '选择批量同步来源'} description={quoteSyncCandidatesDescription(batchSyncPreview.material, batchSyncPreview.singleTarget ? undefined : batchSyncPreview.targets.length)} onSelect={async (sourceRecordId, sourceType) => { setBatchSyncSourceRecordId(sourceRecordId); setBatchSyncSourceType(sourceType) }} onClose={() => setBatchSyncCandidatesOpen(false)} />}
    {batchSyncPreview && batchSyncSourceRecordId && !batchSyncCandidatesOpen && <QuoteBatchSyncConfirmDialog sourceRecordId={batchSyncSourceRecordId} sourceLabel={batchSyncSourceType === 'labor' ? '来源确认工费' : undefined} targets={batchSyncPreview.targets} title={batchSyncPreview.singleTarget ? '确认同步明细到本单' : undefined} completeTitle={batchSyncPreview.singleTarget ? '本单同步结果' : undefined} onClose={closeBatchSync} onSubmit={submitBatchSync} />}
    {confirmation && <ConfirmDialog message={confirmation.message} details={confirmation.details} detailsLabel="请核对操作对象" detailsAriaLabel="操作对象" confirmLabel={confirmation.confirmLabel} variant={confirmation.variant} busy={confirmationBusy} onCancel={() => { if (!confirmationBusy) setConfirmation(null) }} onConfirm={() => { setConfirmationBusy(true); void Promise.resolve(confirmation.action()).finally(() => { setConfirmationBusy(false); setConfirmation(null) }) }} />}
    {productionOrderQuote && <ProductionOrderDialog quote={productionOrderQuote} grayEnabled={grayEnabled} onClose={() => setProductionOrderQuote(null)} onSubmit={createProductionOrder} />}
    {batchProductionOrderPreview && <BatchProductionOrderDialog selectedCount={batchProductionOrderPreview.selectedCount} eligibleCount={batchProductionOrderPreview.eligible.length} excludedCount={batchProductionOrderPreview.excludedCount} onClose={() => setBatchProductionOrderPreview(null)} onSubmit={batchProductionOrder} />}
    {batchPreflightState && <BatchPreflightDialog
      title={batchPreflightState.title}
      actionLabel={batchPreflightState.actionLabel}
      result={batchPreflightState.result}
      busy={batchSubmitPreviewing || batchMutationBusy}
      onCancel={() => setBatchPreflightState(null)}
      onProceedEligible={(eligibleIds, unselectIneligible) => {
        const nextAction = batchPreflightState.onProceed
        const ineligibleIds = new Set(batchPreflightState.result.ineligible.map((item) => item.id))
        setBatchPreflightState(null)
        if (unselectIneligible && ineligibleIds.size > 0) {
          setSelectedQuoteIds((current) => new Set([...current].filter((id) => !ineligibleIds.has(id))))
        }
        void nextAction(eligibleIds)
      }}
    />}
    {canCreateQuote && newQuoteOpen && <QuoteCreateDialog onClose={() => setNewQuoteOpen(false)} onCreated={reloadQuoteList} />}
  </WorkspaceActionMenu>
}



