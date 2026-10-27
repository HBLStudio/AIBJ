import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import { WorkspaceLoading } from './WorkspaceLoading'
import { createPortal } from 'react-dom'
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
  ScanSearch,
  Send,
  RefreshCw,
  Trash2,
  WifiOff,
  Zap,
} from 'lucide-react'
import { UiButton } from './UiButton'
import { UiSplitButton } from './UiSplitButton'
import type { ImportedProduct } from './quoteImport'
import { ApiError, RequestTimeoutError, requestJsonWithIdempotency } from './apiClient'
import { MAX_QUOTE_EXPORT_RECORDS, type QuoteRow } from './quoteTypes'
import { parseJsonObject } from '../../shared/json'
import { assertImageUploadFileCount, imageTooManyMessage } from '../../shared/upload-limits'
import { IMAGE_TOO_SMALL_MESSAGE, MAX_IMAGE_UPLOAD_LABEL } from './uploadLimits'
import { QuoteListControls, defaultQuoteColumnOrder, mergeQuoteColumnOrder, quoteTableColumns, type QuoteColumnId } from './QuoteListControls'
import { applyWorkspaceColumnFilter, columnFilterMenuStyle, WorkspaceAppliedFilters, WorkspaceBatchBar, WorkspaceToolbar } from './WorkspaceListControls'
import { pinWorkspaceFrozenColumns, workspaceFrozenColumnLefts } from './workspaceStickyColumns'
import { canFilterQuoteColumn, columnFilterValueLabel, materialStyleFilterMeta, mergeFilterOptions, QuoteListColumnFilterMenu, type QuoteListColumnFilter, type QuoteListColumnFilterField, type QuoteListColumnFilterType } from './QuoteListColumnFilter'
import { isQuoteProgressFilterField, QuoteProgressFilterMenu } from './QuoteProgressFilterMenu'
import { AsyncLoadBoundary } from './AsyncLoadBoundary'
import { draftImageToUploadFile } from './quoteSubmissionImages'
import { QuoteBatchSubmitReviewDialog } from './QuoteBatchSubmitReviewDialog'
import { QuoteBatchReviewDialog } from './QuoteBatchReviewDialog'
import { QuoteBatchSyncConfirmDialog } from './QuoteBatchSyncConfirmDialog'
import { QuoteSyncSourceModal } from './QuoteSyncSourceModal'
import { quoteSyncCandidatesDescription } from '../../shared/quote-sync'
import { WorkspaceSelectionStatus, useWorkspaceHeaderSelection } from './WorkspaceSelectAllCheckbox'
import { workspaceListIdsUrl } from './workspaceListSelection'
import { ConfirmDialog } from './ConfirmDialog'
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
import { useOperationSettings } from './operationSettings'
import { QuoteOrderGridDialog } from './QuoteOrderGridDialog'

const NewQuoteModal = lazy(() => import('./NewQuoteModal').then(({ NewQuoteModal: modal }) => ({ default: modal })))

const quoteColumnStorageKey = 'aibj.quote-table-columns.v4'
const quoteStatusOptions = ['业务确认', '报价审核', '审核通过', '退回业务']

export function QuotationWorkspace({ canCreateQuote = true, canSubmitReview = false, canReviewQuotes = false, canCreateProductionOrder = false, grayEnabled = false }: { canCreateQuote?: boolean; canSubmitReview?: boolean; canReviewQuotes?: boolean; canCreateProductionOrder?: boolean; grayEnabled?: boolean }) {
  const location = useLocation()
  const navigate = useNavigate()
  const openInNewTab = useOpenRecordsInNewTab()
  const selectOnlyFromCheckboxColumn = useSelectOnlyFromCheckboxColumn()
  const listPageVerticalScroll = useListPageVerticalScroll()
  const rowHeight = workspaceListRowHeight(useWorkspaceListDensity())
  const useGridCreateForms = useOperationSettings().useGridCreateForms
  const listLayout = workspaceListFillClasses(listPageVerticalScroll)
  const notify = useOperationNotify()
  const [nowMs, setNowMs] = useState(() => Date.now())
  const [initialListView] = useState(() => resolveWorkspaceListView('quotation', location.search, emptyWorkspaceListView({ status: 'all' })))
  const [status, setStatus] = useState(initialListView.status || 'all')
  const [query, setQuery] = useState(initialListView.query)
  const [columnFilters, setColumnFilters] = useState<QuoteListColumnFilter[]>(initialListView.filters)
  const [sortField, setSortField] = useState<QuoteListColumnFilterField | ''>(initialListView.sort?.field ?? '')
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>(initialListView.sort?.direction ?? 'asc')
  const [openColumnFilter, setOpenColumnFilter] = useState<{ field: QuoteListColumnFilterField; rect: DOMRect } | null>(null)
  const [newQuoteOpen, setNewQuoteOpen] = useState(false)
  const [page, setPage] = useState(initialListView.page)
  const [pageSize, setPageSize] = useState(initialListView.pageSize)

  useEffect(() => {
    if (!openColumnFilter) return
    const close = (event: PointerEvent) => {
      if (event.target instanceof Element && event.target.closest('[data-quote-column-filter-menu], [data-quote-progress-filter-menu], [data-quote-column-filter-trigger]')) return
      setOpenColumnFilter(null)
    }
    document.addEventListener('pointerdown', close, true)
    return () => document.removeEventListener('pointerdown', close, true)
  }, [openColumnFilter])
  const [selectedQuoteIds, setSelectedQuoteIds] = useState<Set<string>>(() => new Set(initialListView.selectedIds))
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
      setVisibleColumnIds(mergedOrder.filter((id) => !hidden.has(id)))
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
    page, pageSize, query, status, columnFilters, sortField, sortDirection,
    canReviewQuotes, selectedQuoteIds, setSelectedQuoteIds,
  })
  const {
    quoteRows, setQuoteRows, quoteTotal, quoteSummary, columnFilterFields, quoteListError,
    quoteListLoading, eventStreamStatus, listUrl, reloadQuoteList, resetPageCursors,
  } = listData
  const pageQuoteIds = useMemo(
    () => quoteRows.map((quote) => quote.feishuRecordId ?? quote.localId).filter((id): id is string => Boolean(id)),
    [quoteRows],
  )
  const selectedQuoteOffPageCount = useMemo(() => {
    const pageIds = new Set(pageQuoteIds)
    return [...selectedQuoteIds].filter((id) => !pageIds.has(id)).length
  }, [pageQuoteIds, selectedQuoteIds])
  const actions = useQuoteWorkspaceActions({
    canSubmitReview, canReviewQuotes, canCreateProductionOrder, selectedQuoteIds,
    selectedQuoteOffPageCount, setSelectedQuoteIds, reloadQuoteList, setBatchSubmitError,
  })
  const {
    batchSubmitPreview, setBatchSubmitPreview, urgentQuota, batchReviewPreview, setBatchReviewPreview,
    batchSubmitPreviewing, batchSyncPreview, batchSyncCandidatesOpen,
    setBatchSyncCandidatesOpen, batchSyncSourceRecordId, setBatchSyncSourceRecordId, batchSyncSourceType, setBatchSyncSourceType, batchSyncPreviewing,
    batchMutationBusy, productionOrderQuote, setProductionOrderQuote,
    batchProductionOrderPreview, setBatchProductionOrderPreview, confirmation, setConfirmation, confirmationBusy, setConfirmationBusy,
    openBatchSubmitReview, submitBatchReview, runBatchUrgent, openBatchQuoteReview, submitBatchQuoteReview,
    openBatchSync, submitBatchSync, closeBatchSync, copyQuote, deleteQuote, openProductionOrder,
    createProductionOrder, openBatchProductionOrder, batchProductionOrder, runQuoteExport, batchCopy, batchDelete,
  } = actions
  const idsUrl = useMemo(() => workspaceListIdsUrl(listUrl), [listUrl])
  const headerSelection = useWorkspaceHeaderSelection({
    pageIds: pageQuoteIds,
    selectedIds: selectedQuoteIds,
    total: quoteTotal,
    idsUrl,
    setSelectedIds: setSelectedQuoteIds,
    onError: (message) => { setBatchSubmitError(message) },
  })
  const displayedQuotes = quoteRows
  const pageCount = Math.max(1, Math.ceil(quoteTotal / pageSize))
  const currentPage = quoteListLoading ? page : Math.min(page, pageCount)
  const pageQuotes = displayedQuotes
  const pageRecognizingCount = pageQuotes.filter(isQuoteRecognizing).length
  const needsRecognitionClock = pageQuotes.some((quote) => isQuoteRecognizing(quote) && quote.recognitionStartedAt)
  const listSort = useMemo(() => (sortField ? { field: sortField, direction: sortDirection } : null), [sortField, sortDirection])
  const { tableRef, onTableScroll, persistNow } = useWorkspaceListViewPersistence(
    'quotation',
    { page, pageSize, query, status, filters: columnFilters, sort: listSort, selectedIds: [...selectedQuoteIds] },
    { scrollLeft: initialListView.scrollLeft, scrollTop: initialListView.scrollTop },
    !quoteListLoading,
    listPageVerticalScroll,
  )
  const resetListPage = useMemo(() => () => {
    setPage(1)
    resetPageCursors()
  }, [resetPageCursors])
  useEffect(() => {
    if (!needsRecognitionClock) return
    setNowMs(Date.now())
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [needsRecognitionClock])
  useResetPageWhenFiltersChange({ query, status, filters: columnFilters, sort: listSort, pageSize }, resetListPage)
  useEffect(() => {
    if (quoteListLoading) return
    if (page > pageCount) setPage(pageCount)
  }, [page, pageCount, quoteListLoading])
  const addDraftQuotes = async (products: ImportedProduct[]) => {
    assertImageUploadFileCount(products.reduce((total, product) => total + product.images.length, 0))
    const form = new FormData()
    const metadata = await Promise.all(products.map(async (product, productIndex) => ({
      description: product.productionRequirement.trim(), material: product.material, style: product.style, customer: product.customer.trim(), sku: product.sku.trim(),
      imageFields: await Promise.all(product.images.map(async (image, imageIndex) => {
        const field = `product-${productIndex}-image-${imageIndex}`
        const file = await draftImageToUploadFile(image, `image-${imageIndex}.png`)
        form.append(field, file, image.name || file.name)
        return field
      })),
    })))
    form.append('products', JSON.stringify(metadata))
    const messages: Record<string, string> = {
      unauthenticated: '登录已失效，请重新登录后提交。',
      multipart_required: '报价图片未能正确上传，请重新选择图片后提交。',
      invalid_products: '产品数量无效，请检查后重试。',
      invalid_products_json: '产品信息格式无效，请重新导入后提交。',
      product_fields_required: '请为每款产品补齐图片、补充描述、材质、款式和客户名称。',
      product_image_invalid: '产品图片数据无效，请重新选择图片后提交。',
      image_too_large: `图片不能超过${MAX_IMAGE_UPLOAD_LABEL}。`,
      image_too_many: imageTooManyMessage(),
      image_too_small: IMAGE_TOO_SMALL_MESSAGE,
      local_quote_create_failed: '本地报价保存失败，请稍后重试。',
      feishu_quote_create_failed: '飞书同步失败，本地记录已保存，将自动重试。',
      database_not_configured: '数据库未就绪，请稍后重试。',
    }
    type CreatedQuote = { quote?: QuoteRow; recordId: string | null; localId: string; status: string | null; startedAt: string | null; completedAt: string | null; result: string | null }
    let payload: { records: CreatedQuote[] }
    try {
      payload = await requestJsonWithIdempotency<typeof payload>('/api/quotes', { method: 'POST', headers: { 'Idempotency-Key': globalThis.crypto.randomUUID() }, body: form })
    } catch (reason) {
      if (reason instanceof RequestTimeoutError) throw new Error('报价提交超时，请检查网络后重试。')
      if (reason instanceof ApiError) {
        const message = messages[reason.code ?? ''] ?? `报价提交失败（HTTP ${reason.status}），请稍后重试。`
        throw new Error(`${message}${reason.requestId ? ` 请求 ID：${reason.requestId}` : ''}`)
      }
      throw new Error('无法连接报价服务，请确认 API 已启动。')
    }
    setQuoteRows((current) => [
      ...payload.records.map((record, index) => record.quote ?? {
        feishuRecordId: record.recordId,
        localId: record.localId,
        item: products[index]?.style ? `${products[index].style} · 新建产品` : '待命名产品',
        style: products[index]?.style ?? '',
        customer: products[index]?.customer ?? '未填写',
        sku: products[index]?.sku ?? '',
        material: products[index]?.material ?? '',
        amount: '待计算',
        status: '业务确认',
        image: products[index]?.images[0]?.url ?? null,
        submittedAt: '刚刚',
        description: products[index]?.productionRequirement ?? '',
        recognitionStatus: record.status,
        recognitionStartedAt: record.startedAt,
        recognitionCompletedAt: record.completedAt,
        recognitionResult: record.result,
      }),
      ...current,
    ])
    setNewQuoteOpen(false)
    return payload.records.find((record) => record.recordId)?.recordId ?? null
  }
  const visibleColumns = pinWorkspaceFrozenColumns(columnOrder.filter((id) => availableColumnIds.includes(id) && visibleColumnIds.includes(id)))
  const frozenColumns = workspaceFrozenColumnLefts(visibleColumns, (id) => quoteTableColumns.find((column) => column.id === id)?.width ?? 0)
  const columnFilterFieldMap = useMemo(() => {
    const map = new Map(columnFilterFields.map((field) => [field.field, field]))
    map.set('materialStyle', materialStyleFilterMeta(columnFilterFields))
    for (const column of quoteTableColumns) {
      if (column.id === 'progress' || map.has(column.id) || !canFilterQuoteColumn(column.id)) continue
      const type: QuoteListColumnFilterType = column.id === 'totalWeight' || column.type === 'status' || column.type === 'person'
        ? 'select'
        : column.type === 'time'
          ? 'date'
          : column.type === 'image'
            ? 'image'
            : column.type === 'number'
              ? 'number'
              : 'text'
      map.set(column.id, { field: column.id, type, options: column.id === 'status' ? quoteStatusOptions : column.id === 'orderStatus' ? ['未下发供应商', '已下发供应商', '合同已变更', '撤回工费审核', '工费报价处理中', '工费待审核', '工费审核通过', '工费退回报价', '工费退回跟单', '已下生产单'] : [] })
    }
    const statusMeta = map.get('status')
    map.set('status', {
      field: 'status',
      type: 'select',
      options: mergeFilterOptions(quoteStatusOptions, statusMeta?.options ?? []),
    })
    return map
  }, [columnFilterFields])
  const openColumnFilterStyle = openColumnFilter ? columnFilterMenuStyle(openColumnFilter.rect, openColumnFilter.field === 'progress' ? 360 : 292) : undefined
  const showQuoteActions = canCreateQuote
  const quoteTableMinWidth = 44 + 52 + visibleColumns.reduce((total, id) => total + (quoteTableColumns.find((column) => column.id === id)?.width ?? 0), 0) + (showQuoteActions ? 96 : 0)
  const exportTooMany = selectedQuoteIds.size > MAX_QUOTE_EXPORT_RECORDS
  const canExportQuotes = selectedQuoteIds.size > 0 && !exportTooMany
  const toggleQuoteSelection = (id: string) => setSelectedQuoteIds((current) => {
    const next = new Set(current)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })
  const openQuoteDetail = (detailId: string) => {
    persistNow()
    openAppRecord(`/quotes/${encodeURIComponent(detailId)}`, navigate, openInNewTab)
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
  const toggleColumn = (id: QuoteColumnId) => setVisibleColumnIds((current) => current.includes(id) ? (current.length === 1 ? current : current.filter((item) => item !== id)) : [...current, id])
  const reorderColumns = (sourceId: QuoteColumnId, targetId: QuoteColumnId, placeAfter: boolean) => setColumnOrder((current) => {
    const sourceIndex = current.indexOf(sourceId)
    const targetIndex = current.indexOf(targetId)
    if (sourceIndex < 0 || targetIndex < 0 || sourceIndex === targetIndex) return current
    const next = current.slice()
    next.splice(sourceIndex, 1)
    const nextTargetIndex = next.indexOf(targetId)
    next.splice(nextTargetIndex + (placeAfter ? 1 : 0), 0, sourceId)
    return next
  })
  const resetColumns = () => { setColumnOrder(defaultQuoteColumnOrder); setVisibleColumnIds(availableColumnIds) }
  return <>
    <div className={listLayout.root}>
      <WorkspaceStatusBar
        label="报价工作台分类筛选"
        selected={status}
        onChange={(value) => { setStatus(value); setPage(1) }}
        secondaryLabel="流程状态"
        primary={[
          { value: 'all', label: '全部', count: quoteSummary.all, icon: ClipboardList },
          { value: 'recognizing', label: '识别中', count: quoteSummary.recognizing ?? 0, icon: ScanSearch },
          { value: 'sent', label: '已下发', count: quoteSummary.sent ?? 0, icon: Send },
          { value: 'legacy_import', label: '旧系统导入', count: quoteSummary.legacyImport ?? 0, icon: History },
          { value: 'production_ordered', label: '已下生产单', count: quoteSummary.productionOrdered ?? 0, icon: Factory },
        ]}
        secondary={quoteStatusOptions.map((value) => ({
          value,
          label: value,
          count: quoteSummary[({ '业务确认': 'businessConfirmation', '报价审核': 'quoteReview', '审核通过': 'approved', '退回业务': 'returned' } as Record<string, keyof typeof quoteSummary>)[value] ?? 'businessConfirmation'] ?? 0,
        }))}
      />
    <section className={listLayout.section}>
      <div className="shrink-0">
      <WorkspaceToolbar placeholder="搜索记录 ID、旧系统ID、SKU、客户名称、产品描述、款式或材质；多个关键词用空格分隔" query={query} onQueryChange={setQuery} status={status} onStatusChange={setStatus} onReset={() => { setQuery(''); setStatus('all'); setColumnFilters([]); setSortField(''); setSortDirection('asc') }} action={<QuoteListControls compact columnOrder={columnOrder.filter((id) => availableColumnIds.includes(id))} visibleColumnIds={visibleColumnIds.filter((id) => availableColumnIds.includes(id))} onToggleColumn={toggleColumn} onReorderColumns={reorderColumns} onResetColumns={resetColumns} />} />
      {(columnFilters.length > 0 || sortField) ? <div className="mt-2"><WorkspaceAppliedFilters filters={columnFilters} sort={sortField ? { field: sortField, direction: sortDirection } : null} fieldLabel={(field) => quoteTableColumns.find((item) => item.id === field)?.label ?? field} valueLabel={(filter) => columnFilterValueLabel(filter, columnFilterFieldMap.get(filter.field)?.type ?? quoteTableColumns.find((item) => item.id === filter.field)?.type)} onRemoveFilter={(field) => setColumnFilters((current) => current.filter((item) => item.field !== field))} onClearSort={() => { setSortField(''); setSortDirection('asc') }} onClearAll={() => { setColumnFilters([]); setSortField(''); setSortDirection('asc') }} /></div> : null}
      {eventStreamStatus === 'reconnecting' && <div role="status" className="mt-3 flex items-center justify-between gap-3 rounded-md border border-[#f1d8a8] bg-[#fffaf0] px-3 py-2 text-sm text-[#8a5b13]"><span className="inline-flex min-w-0 items-center gap-2"><WifiOff size={15} />实时更新连接中断，正在重连。</span><button type="button" onClick={reloadQuoteList} title="刷新报价列表" aria-label="刷新报价列表" className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[#e7c98f] bg-white px-2.5 py-1 text-xs font-semibold hover:bg-[#fff4d9]"><RefreshCw size={13} />刷新列表</button></div>}
      {pageRecognizingCount > 0 && <div role="status" data-quote-recognition-banner className="mt-3 rounded-md border border-[#f1d8a8] bg-[#fffaf0] px-3 py-2 text-sm text-[#8a5b13]">本页 {pageRecognizingCount} 条正在识别</div>}
      {quoteTotal === 0 && columnFilters.length > 0 && <div className="mt-3 flex items-center justify-between gap-3 rounded-md border border-dashed border-[#cfdcdf] bg-white px-3 py-2 text-sm text-[#607078]"><span>没有匹配的报价记录，已保留筛选条件。</span><div className="flex shrink-0 gap-2"><button type="button" onClick={() => setColumnFilters([])} className="rounded border border-[#dce5e6] bg-white px-2 py-1 text-xs font-medium text-[#52645c] hover:border-[#8fbcb0] hover:text-[#087f68]">清除筛选</button><button type="button" onClick={reloadQuoteList} className="rounded border border-[#dce5e6] bg-white px-2 py-1 text-xs font-medium text-[#52645c] hover:border-[#8fbcb0] hover:text-[#087f68]">重新加载</button></div></div>}
      <WorkspaceBatchBar label="批量报价操作" end={canCreateQuote ? <UiButton variant="primary" icon={Plus} className="shrink-0 self-end md:self-auto" onClick={() => setNewQuoteOpen(true)}>新建报价</UiButton> : undefined}>
          <UiButton disabled={!canExportQuotes} title={exportTooMany ? `一次最多导出 ${MAX_QUOTE_EXPORT_RECORDS} 条报价` : selectedQuoteIds.size ? '导出 Excel' : '请先选择报价记录'} icon={FileOutput} onClick={() => runQuoteExport()}>导出Excel</UiButton>
          {canCreateProductionOrder && <UiButton disabled={!selectedQuoteIds.size || batchMutationBusy} title="批量下单" icon={Send} onClick={() => void openBatchProductionOrder()}>批量下单</UiButton>}
          {canSubmitReview && <UiSplitButton disabled={!selectedQuoteIds.size || batchSubmitPreviewing} icon={Send} label={batchSubmitPreviewing ? '正在检查...' : '提交审核'} menuAriaLabel="加急提交" items={[{ label: '加急提交', disabled: (urgentQuota?.remaining ?? 1) <= 0, onSelect: () => void openBatchSubmitReview(true) }]} onClick={() => void openBatchSubmitReview()} />}
          {canSubmitReview && <UiButton disabled={!selectedQuoteIds.size || batchSubmitPreviewing || (urgentQuota?.remaining ?? 1) <= 0} title={(urgentQuota?.remaining ?? 1) <= 0 ? `今日加急次数已用完${urgentQuota ? `（${urgentQuota.limit} 次）` : ''}` : selectedQuoteIds.size ? '批量加急' : '请先选择报价记录'} icon={Zap} onClick={() => void runBatchUrgent()}>加急</UiButton>}
          {canReviewQuotes && <UiButton disabled={!selectedQuoteIds.size || batchSubmitPreviewing} title={selectedQuoteIds.size ? '批量处理报价' : '请先选择报价记录'} icon={Check} onClick={() => void openBatchQuoteReview()}>{batchSubmitPreviewing ? '正在检查...' : '批量处理'}</UiButton>}
          {canReviewQuotes && <UiButton disabled={!selectedQuoteIds.size || batchSyncPreviewing} title={selectedQuoteIds.size ? '批量同步报价' : '请先选择报价记录'} icon={ArrowLeftRight} onClick={() => void openBatchSync()}>{batchSyncPreviewing ? '正在检查...' : '同步报价'}</UiButton>}
          {canCreateQuote && <><UiButton disabled={!selectedQuoteIds.size || batchMutationBusy} title="批量复制报价" icon={Copy} onClick={() => void batchCopy()}>复制报价</UiButton><UiButton variant="danger" disabled={!selectedQuoteIds.size || batchMutationBusy} title="批量删除报价" icon={Trash2} onClick={() => void batchDelete()}>删除报价</UiButton></>}
          <WorkspaceSelectionStatus snapshot={headerSelection.snapshot} progress={headerSelection.progress} extra={exportTooMany ? `，一次最多 ${MAX_QUOTE_EXPORT_RECORDS} 条` : undefined} onClear={headerSelection.clear} />
      </WorkspaceBatchBar>
      {(quoteListError || batchSubmitError) && <div role="alert" className="mt-4 flex items-center justify-between gap-3 rounded-md border border-[#f4c8be] bg-[#fff7f5] px-3 py-2 text-sm text-[#a94a36]"><span>{workspaceRefreshMessage(quoteListError ?? batchSubmitError ?? '', Boolean(quoteListError && quoteRows.length))}</span><button type="button" onClick={() => { setBatchSubmitError(null); reloadQuoteList() }} className="shrink-0 rounded-md border border-[#e6aa9c] bg-white px-3 py-1 text-xs font-semibold hover:bg-[#fff7f5]">重试</button></div>}
      </div>
      <div className={`${quoteListError || batchSubmitError ? 'mt-4 ' : ''}${listLayout.tableCard}`}>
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
          showQuoteActions={showQuoteActions}
          canCreateProductionOrder={canCreateProductionOrder}
          pageQuotes={pageQuotes}
          currentPage={currentPage}
          pageSize={pageSize}
          rowHeight={rowHeight}
          nowMs={nowMs}
          selectedQuoteIds={selectedQuoteIds}
          columnFilters={columnFilters}
          sortField={sortField}
          openColumnFilterField={openColumnFilter?.field ?? null}
          quoteListLoading={quoteListLoading}
          selectOnlyFromCheckboxColumn={selectOnlyFromCheckboxColumn}
          onOpenColumnFilter={setOpenColumnFilter}
          onToggleSelection={toggleQuoteSelection}
          onOpenQuote={openQuoteRow}
          onActivateQuote={activateQuoteRow}
          onOpenProductionOrder={openProductionOrder}
          onCopyQuote={copyQuote}
          onDeleteQuote={deleteQuote}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
        />
      </div>
    </section>
    </div>
    {openColumnFilter && openColumnFilterStyle && createPortal(openColumnFilter.field === 'progress' ? <QuoteProgressFilterMenu filters={columnFilters} sortField={sortField} fieldMeta={columnFilterFieldMap} style={openColumnFilterStyle} onFilter={(field, filter) => setColumnFilters((current) => applyWorkspaceColumnFilter(current, field, filter))} onSort={(field, direction) => { setSortField(direction ? field : ''); setSortDirection(direction ?? 'asc') }} onClearAll={() => { setColumnFilters((current) => current.filter((item) => !isQuoteProgressFilterField(String(item.field)))); if (isQuoteProgressFilterField(String(sortField))) { setSortField(''); setSortDirection('asc') } }} onClose={() => setOpenColumnFilter(null)} /> : <QuoteListColumnFilterMenu field={openColumnFilter.field} meta={columnFilterFieldMap.get(openColumnFilter.field)} selectedFilter={columnFilters.find((filter) => filter.field === openColumnFilter.field)} sortField={sortField} style={openColumnFilterStyle} onFilter={(filter) => setColumnFilters((current) => applyWorkspaceColumnFilter(current, openColumnFilter.field, filter))} onSort={(direction) => { setSortField(direction ? openColumnFilter.field : ''); setSortDirection(direction ?? 'asc') }} onClose={() => setOpenColumnFilter(null)} />, document.body)}
    {batchSubmitPreview && <QuoteBatchSubmitReviewDialog items={batchSubmitPreview.items} assignees={batchSubmitPreview.assignees} defaultUnionId={batchSubmitPreview.defaultUnionId} excludedCount={batchSubmitPreview.excludedCount} urgent={batchSubmitPreview.urgent} onClose={() => setBatchSubmitPreview(null)} onSubmit={submitBatchReview} />}
    {batchReviewPreview && <QuoteBatchReviewDialog items={batchReviewPreview.items} excludedCount={batchReviewPreview.excludedCount} assignees={batchReviewPreview.assignees} defaultUnionId={batchReviewPreview.defaultUnionId} onClose={() => setBatchReviewPreview(null)} onSubmit={submitBatchQuoteReview} />}
    {batchSyncCandidatesOpen && batchSyncPreview && <QuoteSyncSourceModal quoteId={batchSyncPreview.candidateQuoteId} excludedRecordIds={batchSyncPreview.targets.map((target) => target.recordId)} title="选择批量同步来源" description={quoteSyncCandidatesDescription(batchSyncPreview.material, batchSyncPreview.targets.length)} onSelect={async (sourceRecordId, sourceType) => { setBatchSyncSourceRecordId(sourceRecordId); setBatchSyncSourceType(sourceType) }} onClose={() => setBatchSyncCandidatesOpen(false)} />}
    {batchSyncPreview && batchSyncSourceRecordId && !batchSyncCandidatesOpen && <QuoteBatchSyncConfirmDialog sourceRecordId={batchSyncSourceRecordId} sourceLabel={batchSyncSourceType === 'labor' ? '来源确认工费' : undefined} targets={batchSyncPreview.targets} onClose={closeBatchSync} onSubmit={submitBatchSync} />}
    {confirmation && <ConfirmDialog message={confirmation.message} confirmLabel={confirmation.confirmLabel} variant={confirmation.variant} busy={confirmationBusy} onCancel={() => { if (!confirmationBusy) setConfirmation(null) }} onConfirm={() => { setConfirmationBusy(true); void Promise.resolve(confirmation.action()).finally(() => { setConfirmationBusy(false); setConfirmation(null) }) }} />}
    {productionOrderQuote && <ProductionOrderDialog quote={productionOrderQuote} grayEnabled={grayEnabled} onClose={() => setProductionOrderQuote(null)} onSubmit={createProductionOrder} />}
    {batchProductionOrderPreview && <BatchProductionOrderDialog selectedCount={batchProductionOrderPreview.selectedCount} eligibleCount={batchProductionOrderPreview.eligible.length} excludedCount={batchProductionOrderPreview.excludedCount} onClose={() => setBatchProductionOrderPreview(null)} onSubmit={batchProductionOrder} />}
    {canCreateQuote && newQuoteOpen && (useGridCreateForms
      ? <QuoteOrderGridDialog onClose={() => setNewQuoteOpen(false)} onSubmit={addDraftQuotes} />
      : <AsyncLoadBoundary title="新建报价加载失败" description="报价弹窗资源未能加载，请重新加载页面后再试。"><Suspense fallback={<WorkspaceLoading />}><NewQuoteModal onClose={() => setNewQuoteOpen(false)} onSubmit={addDraftQuotes} /></Suspense></AsyncLoadBoundary>)}
  </>
}



