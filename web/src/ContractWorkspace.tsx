import { LoadingStatus } from './LoadingStatus'
import { useWorkspaceTestScope } from './useWorkspaceTestScope'
import { WorkspaceStatusBar } from './WorkspaceStatusBar'
import { ContractReadOnlyTable } from './ContractReadOnlyTable'
import { useContractTableColumns } from './useContractTableColumns'
import { useProductionColumnNavigation } from './useProductionColumnNavigation'
import { useWorkspaceListRequest } from './useWorkspaceListRequest'
import { CONTRACT_LIST_ENDPOINT, contractListErrorMessage, isContractListAccessDenied, requestContractList } from './contractListRequest'
import { useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { openAppRecord } from './openAppTab'
import { useListPageVerticalScroll, useOpenRecordsInNewTab, useWorkspaceListDensity } from './operationSettings'
import { workspaceListRowHeight } from './workspaceListDensity'
import { Ban, CheckCircle2, CircleAlert, Clock3, FileOutput, FileText, History, PackageCheck, Send, Undo2, UserRoundX } from 'lucide-react'
import { WorkspaceActionButton as UiButton } from './WorkspaceActionButton'
import { WorkspaceActionMenu } from './WorkspaceActionMenu'
import { workspaceRefreshMessage } from './workspaceRefreshMessage'
import { CONTRACT_PENDING_CHANGE_LABEL, contractExportDenial, normalizeContractStatusFilterValue, type ContractFileOperation } from '../../shared/contract-export-access'
import { ApiError, RequestConnectionError, RequestTimeoutError, requestBlob, requestJson } from './apiClient'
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
import { ConfirmDialog } from './ConfirmDialog'
import { WorkspaceSelectAllCheckbox, WorkspaceSelectionStatus, useWorkspaceHeaderSelection } from './WorkspaceSelectAllCheckbox'
import { useOperationCenter } from './OperationCenter'
import { materialStyleFilterMeta } from './QuoteListColumnFilter'
import {
  mergeWorkspaceFilterMeta,
  WorkspaceBatchBar,
  WorkspaceFieldControls,
  WorkspacePagination,
  WorkspaceToolbar,
  parseWorkspaceListTimeCursor,
  rememberWorkspaceListPageCursor,
  workspaceListSearchParams,
  type WorkspaceHeaderFilterConfig,
  type WorkspaceColumnFilter,
  type WorkspaceListTimeCursor,
} from './WorkspaceListControls'
import type { WorkspaceFilterLogic, WorkspaceSortRule } from './workspaceListModel'
import { WorkspaceFilterSortControl } from './WorkspaceFilterSortControl'
import { applyWorkspaceHeaderFilter, applyWorkspaceHeaderSort } from './workspaceFilterSort'
import { WorkspaceTableScroller } from './WorkspaceTableScroller'
import { pinWorkspaceFrozenColumns, workspaceFrozenColumnLefts } from './workspaceStickyColumns'
import {
  emptyWorkspaceListView,
  resolveWorkspaceListView,
  useResetPageWhenFiltersChange,
  useWorkspaceListViewPersistence,
  workspaceListFillClasses,
} from './workspaceListViewState'
import { SearchHighlightProvider } from './SearchHighlight'
import { normalizeWorkspaceSearchScope, workspaceSearchScopeOptions } from '../../shared/workspace-search'

type QueueResponse = {
  canIssueContracts?: boolean
  canReturnContracts?: boolean
  canViewUnassignedPurchaser?: boolean
  testTotal?: number
  records: ContractListRecord[]
  summary: { total: number; byStatus: Record<string, number>; byCategory?: { changed: number; unassignedPurchaser?: number; voided?: number; closed?: number } }
  total?: number
  page?: number
  pageSize?: number
  nextCursor?: WorkspaceListTimeCursor | null
  columnFilterFields?: Array<{ field: string; type?: string; options?: string[] }>
}
type ContractIssueImageReview = {
  versioned: boolean
  contracts: Array<{
    contractId: string
    businessId: string
    sku: string
    images: Array<{ attachmentId: string; category: string; sourceDigest: string; previewUrl: string }>
    unavailable: number
  }>
  totalImages: number
  totalUnavailable: number
}
export function ContractWorkspace({ canViewUnassignedPurchaser: initialCanViewUnassigned = false, canViewTestRecords = false }: { canViewUnassignedPurchaser?: boolean; canViewTestRecords?: boolean }) {
  const [canIssueContracts, setCanIssueContracts] = useState(false)
  const [canReturnContracts, setCanReturnContracts] = useState(false)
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
  const [category, setCategory] = useState(initialListView.category === 'changed' || initialListView.category === 'voided' || initialListView.category === 'closed' || (initialListView.category === 'unassigned-purchaser' && canViewUnassignedPurchaser) ? initialListView.category : '')
  const [status, setStatus] = useState(category ? '' : initialListView.status)
  const [query, setQuery] = useState(initialListView.query)
  const [searchScope, setSearchScope] = useState(() => normalizeWorkspaceSearchScope('contract', initialListView.searchScope))
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set(initialListView.selectedIds))
  const testScope = useWorkspaceTestScope(canViewTestRecords, initialListView.scope, () => {
    setSelectedIds(new Set()); setPage(1); setPageCursors({}); setStatus(''); setCategory('')
  })
  const { scope } = testScope
  const columns = useContractTableColumns()
  const { order: columnOrder, visible: visibleFieldIds, frozen: frozenFieldIds } = columns
  const [filters, setFilters] = useState<WorkspaceColumnFilter[]>(() => initialListView.filters.map((filter) => filter.field === 'contractStatus'
    ? { ...filter, values: [...new Set(filter.values.map(normalizeContractStatusFilterValue))] }
    : filter))
  const [filterLogic, setFilterLogic] = useState<WorkspaceFilterLogic>(initialListView.filterLogic ?? 'and')
  const [sorts, setSorts] = useState<WorkspaceSortRule[]>(() => initialListView.sorts ?? (initialListView.sort ? [initialListView.sort] : []))
  const [listReloadKey, setListReloadKey] = useState(0)
  const [historyTarget, setHistoryTarget] = useState<{ record: ContractListRecord; relationships: boolean } | null>(null)
  const historyRecord = historyTarget?.record
  const [pageSize, setPageSize] = useState(initialListView.pageSize)
  const [pageCursors, setPageCursors] = useState<Record<number, WorkspaceListTimeCursor>>({})
  const { tableRef, onTableScroll, persistNow } = useWorkspaceListViewPersistence(
    'contract',
    { page, pageSize, query, searchScope, status, category, scope, filters, filterLogic, sorts, sort: sorts[0] ?? null, selectedIds: [...selectedIds] },
    { scrollLeft: initialListView.scrollLeft, scrollTop: initialListView.scrollTop },
    !loading,
    listPageVerticalScroll,
  )
  const resetListPage = useMemo(() => () => {
    setPage(1)
    setPageCursors({})
    setSelectedIds(new Set())
  }, [])

  useResetPageWhenFiltersChange({ query, searchScope, status, category, filters, filterLogic, sorts, sort: sorts[0] ?? null, pageSize }, resetListPage)

  const listCursor = !sorts.length && !query.trim() && page > 1 ? pageCursors[page] ?? null : null
  const listUrl = `${CONTRACT_LIST_ENDPOINT}?${workspaceListSearchParams({ page, pageSize, query, searchScope, status, category, scope, filters, filterLogic, sorts, cursor: listCursor })}`
  const records = useMemo(() => resultUrl === listUrl ? storedRecords : [], [resultUrl, listUrl, storedRecords])
  const columnFilterFields = useMemo(() => resultUrl === listUrl ? storedColumnFilterFields : [], [resultUrl, listUrl, storedColumnFilterFields])
  const summary = resultUrl === listUrl ? storedSummary : { total: 0, byStatus: {} as Record<string, number>, byCategory: undefined }
  const total = resultUrl === listUrl ? storedTotal : 0
  useWorkspaceListRequest<QueueResponse>({
    supplierRosterUpdates: true,
    url: listUrl, reloadKey: listReloadKey, setLoading, setError,
    request: requestContractList,
    formatError: contractListErrorMessage,
    errorMessage: '合同下单队列暂时不可用，请稍后重试。',
    onError(reason) {
      if (!isContractListAccessDenied(reason)) return
      setResultUrl(null)
      setSelectedIds(new Set())
      setTestTotal(undefined)
      setCanIssueContracts(false)
      setCanReturnContracts(false)
    },
    onData(next) {
      setCanIssueContracts(next.canIssueContracts === true)
      setCanReturnContracts(next.canReturnContracts === true)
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

  const filterMetaById = useMemo(() => {
    const merged = mergeWorkspaceFilterMeta(contractFields, columnFilterFields, (field) => records.map((record) => contractFieldValue(field, record)))
    merged.set('materialStyle', materialStyleFilterMeta(columnFilterFields ?? []))
    return merged
  }, [columnFilterFields, records])
  const availableColumnOrder = pinWorkspaceFrozenColumns(columnOrder, frozenFieldIds)
  const visibleColumns = availableColumnOrder.filter((id) => visibleFieldIds.includes(id)).map((id) => contractFieldById.get(id)!).filter(Boolean)
  const renderContractHeaderFilter = (field: typeof visibleColumns[number]): WorkspaceHeaderFilterConfig | undefined => {
    const selectedSort = sorts.find((rule) => rule.field === field.id)
    return {
      meta: filterMetaById.get(field.id),
      selectedFilter: filters.find((item) => item.field === field.id),
      sortField: selectedSort?.field ?? '',
      sortDirection: selectedSort?.direction,
      onFilter: (next) => setFilters((current) => applyWorkspaceHeaderFilter(current, field.id, next)),
      onSort: (direction) => setSorts((current) => applyWorkspaceHeaderSort(current, field.id, direction)),
    }
  }
  const frozenColumns = workspaceFrozenColumnLefts(visibleColumns.map((field) => field.id), (id) => columns.widthOf(id, contractFieldById.get(id)?.width ?? 128), frozenFieldIds)
  const locateColumn = useProductionColumnNavigation(tableRef, visibleColumns.map((field) => field.id), (id) => columns.setVisible((current) => current.includes(id) ? current : [...current, id]), records.map((record) => record.id))
  const pageIds = useMemo(() => records.map((record) => record.id), [records])
  const headerSelection = useWorkspaceHeaderSelection({
    pageIds,
    selectedIds,
    setSelectedIds,
  })
  const activeFileOperation = useRef(false)
  const [fileOperationBusy, setFileOperationBusy] = useState(false)
  const [issueImageReview, setIssueImageReview] = useState<ContractIssueImageReview | null>(null)
  const [issueImageConfirmed, setIssueImageConfirmed] = useState(false)
  const [issueImageError, setIssueImageError] = useState<string | null>(null)
  const [issueImageBusy, setIssueImageBusy] = useState(false)
  const [returnConfirmOpen, setReturnConfirmOpen] = useState(false)
  const [returnBusy, setReturnBusy] = useState(false)
  const [returnError, setReturnError] = useState<string | null>(null)
  const exportTooMany = selectedIds.size > MAX_CONTRACT_EXPORT_RECORDS
  const selectedRecords = records.filter((record) => selectedIds.has(record.id))
  const disabledReason = (operation: ContractFileOperation) => {
    const denial = selectedRecords.map((record) => contractExportDenial(record.laborStatus, record.contractStatus, operation)).find(Boolean)
    return denial ? readableApiError(new ApiError(denial, 403, denial, null), '所选合同当前不能办理。') : undefined
  }
  const exportDisabledReason = disabledReason('export')
  const issueDisabledReason = disabledReason('issue')
  const canGenerateFile = canIssueContracts && selectedIds.size > 0 && !exportTooMany && !fileOperationBusy && !issueImageBusy
  const toggleOne = (id: string) => setSelectedIds((current) => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next })
  const openDetail = (recordId: string) => {
    persistNow()
    openAppRecord(`/supplier-contracts/${encodeURIComponent(recordId)}`, navigate, openInNewTab)
  }
  const executeFileOperation = (
    operation: ContractFileOperation,
    ids: string[],
    issueOptions?: {
      imagePolicy: 'approved' | 'pending'
      imageApprovals?: Record<string, Array<{ attachmentId: string; sourceDigest: string }>>
    },
  ) => {
    const issue = operation === 'issue'
    if (activeFileOperation.current) return
    activeFileOperation.current = true
    setFileOperationBusy(true)
    startOperation({
      label: `${issue ? '下发供应商' : '导出合同'}（${ids.length} 条）`,
      successDetail: issue ? '已更新合同状态并导出文件。' : '已导出文件，合同状态未变更。',
      recordIds: ids,
      entityPath: 'supplier-contracts',
      execute: async ({ setStage }) => {
        try {
          setStage('process')
          const result = await requestBlob(`/api/supplier-contracts/${issue ? 'issue' : 'export-file'}`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              recordIds: ids,
              ...(issue ? {
                imagePolicy: issueOptions?.imagePolicy ?? 'pending',
                ...(issueOptions?.imagePolicy === 'approved' ? { imageApprovals: issueOptions.imageApprovals ?? {} } : {}),
              } : {}),
            }),
          })
          downloadBlob(result.blob, result.fileName || '供应商合同.xlsx')
          setStage('finish')
          if (issue) {
            setSelectedIds((current) => new Set([...current].filter((id) => !ids.includes(id))))
            setListReloadKey((value) => value + 1)
          }
          return ids[0]
        } catch (reason) {
          if (issue && (reason instanceof RequestConnectionError || reason instanceof RequestTimeoutError)) {
            setListReloadKey((value) => value + 1)
            throw new ApiError('contract_issue_unconfirmed', 503, 'contract_issue_unconfirmed', reason.requestId)
          }
          if (issue && reason instanceof ApiError && ['contract_issue_unconfirmed', 'contract_export_changed', 'contract_issue_status_forbidden', 'contract_issue_image_approval_changed', 'contract_issue_image_unavailable'].includes(reason.code ?? '')) {
            setListReloadKey((value) => value + 1)
          }
          throw reason
        } finally {
          activeFileOperation.current = false
          setFileOperationBusy(false)
        }
      },
    })
  }
  const runFileOperation = (operation: ContractFileOperation) => {
    if (!canGenerateFile || activeFileOperation.current || (operation === 'issue' ? issueDisabledReason : exportDisabledReason)) return
    const ids = [...selectedIds]
    if (operation === 'export') {
      executeFileOperation('export', ids)
      return
    }
    setIssueImageBusy(true)
    setIssueImageError(null)
    requestJson<ContractIssueImageReview>('/api/supplier-contracts/issue-image-review', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ recordIds: ids }),
    })
      .then((review) => {
        if (!review.versioned || review.totalImages === 0) {
          executeFileOperation('issue', ids, { imagePolicy: 'pending' })
          return
        }
        setIssueImageReview(review)
        setIssueImageConfirmed(false)
      })
      .catch((reason) => setIssueImageError(readableApiError(reason, '图片核对失败，请稍后重试。')))
      .finally(() => setIssueImageBusy(false))
  }
  const confirmIssueImages = (imagePolicy: 'approved' | 'pending') => {
    if (!issueImageReview) return
    const ids = [...selectedIds]
    const imageApprovals: Record<string, Array<{ attachmentId: string; sourceDigest: string }>> = {}
    if (imagePolicy === 'approved') {
      for (const contract of issueImageReview.contracts) {
        imageApprovals[contract.contractId] = contract.images.map(({ attachmentId, sourceDigest }) => ({ attachmentId, sourceDigest }))
      }
    }
    setIssueImageReview(null)
    setIssueImageConfirmed(false)
    setIssueImageError(null)
    executeFileOperation('issue', ids, { imagePolicy, imageApprovals })
  }
  const issueImageApprovalBlocked = Boolean(
    issueImageReview && (issueImageReview.totalUnavailable > 0 || !issueImageConfirmed),
  )
  const runReturnModification = () => {
    if (!canReturnContracts || !selectedIds.size || returnBusy) return
    const ids = [...selectedIds]
    setReturnError(null)
    setReturnBusy(true)
    startOperation({
      label: `退回修改（${ids.length} 条）`,
      recordIds: ids,
      entityPath: 'supplier-contracts',
      successDetail: '合同已退回修改，采购员和报价员已收到通知。',
      execute: async ({ setStage }) => {
        try {
          setStage('process')
          await requestJson('/api/supplier-contracts/return-modification', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ recordIds: ids }),
          })
          setStage('finish')
          setSelectedIds(new Set())
          setListReloadKey((value) => value + 1)
          setReturnConfirmOpen(false)
          return ids[0]
        } catch (reason) {
          setReturnError(readableApiError(reason, '退回修改失败，请稍后重试。'))
          throw reason
        } finally {
          setReturnBusy(false)
        }
      },
    })
  }

  return <WorkspaceActionMenu>
    <div className={listLayout.root}>
    <WorkspaceStatusBar
      testScope={testScope.tab(testTotal)}
      countsUnavailable={!records.length && (loading || Boolean(error))}
      label="合同工作台分类筛选"
      selected={category ? `category:${category}` : status}
      onChange={(value) => {
        if (value === 'category:changed' || value === 'category:voided' || value === 'category:closed' || (value === 'category:unassigned-purchaser' && canViewUnassignedPurchaser)) {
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
        { value: 'category:changed', label: '变更合同', count: summary.byCategory?.changed ?? 0, icon: History },
        { value: 'category:closed', label: '结单', count: summary.byCategory?.closed ?? 0, icon: PackageCheck },
        { value: 'category:unassigned-purchaser', label: '未分配采购员', count: summary.byCategory?.unassignedPurchaser ?? 0, icon: UserRoundX, disabled: !canViewUnassignedPurchaser, title: canViewUnassignedPurchaser ? undefined : '仅管理员可查看列表，采购员仅显示计数' },
        { value: 'category:voided', label: '已作废', count: summary.byCategory?.voided ?? 0, icon: Ban },
      ]}
      secondary={[
        { value: '未下发', label: '待下发', count: summary.byStatus.未下发 ?? 0, icon: Clock3 },
        { value: '已下发', label: '已下发', count: summary.byStatus.已下发 ?? 0, icon: CheckCircle2 },
        { value: '已变更', label: '变更待下发', count: summary.byStatus.已变更 ?? 0, icon: Clock3 },
        { value: '已变更已下发', label: '变更已重发', count: summary.byStatus.已变更已下发 ?? 0, icon: CheckCircle2 },
        { value: '已撤回', label: CONTRACT_PENDING_CHANGE_LABEL, count: summary.byStatus.已撤回 ?? 0, icon: Undo2 },
        { value: '已作废', label: '已作废', count: summary.byStatus.已作废 ?? 0, icon: Ban },
      ]}
    />
    <section className={listLayout.section}>
      <div className="shrink-0">
      <WorkspaceToolbar placeholder="搜索单据编号、SKU、供应商、生产要求、款式、材质或人员；多个关键词用空格分隔" query={query} onQueryChange={setQuery} searchScope={searchScope} searchScopeOptions={workspaceSearchScopeOptions('contract')} onSearchScopeChange={setSearchScope} action={<WorkspaceFieldControls fields={contractFields} columnOrder={availableColumnOrder} visibleFieldIds={visibleFieldIds} frozenFieldIds={frozenFieldIds} onToggle={columns.toggle} onToggleFrozen={columns.toggleFrozen} onLocate={locateColumn} onReorder={columns.reorder} onReset={columns.reset} />}
        leading={<WorkspaceFilterSortControl
          fields={contractFields.map((field) => ({ field: field.id, label: field.label }))}
          filters={filters}
          filterLogic={filterLogic}
          sorts={sorts}
          filterMeta={filterMetaById}
          onApply={(nextFilters, nextLogic, nextSorts) => { setFilters(nextFilters); setFilterLogic(nextLogic); setSorts(nextSorts) }}
        />}
      />
      <WorkspaceBatchBar label="批量供应商合同操作" selection={<WorkspaceSelectionStatus snapshot={headerSelection.snapshot} extra={exportTooMany ? `，一次最多 ${MAX_CONTRACT_EXPORT_RECORDS} 条` : undefined} onClear={headerSelection.clear} />}>
        {canReturnContracts && <UiButton icon={Undo2} disabled={!selectedIds.size || returnBusy} onClick={() => { setReturnError(null); setReturnConfirmOpen(true) }}>退回修改</UiButton>}
        {canIssueContracts && <>
          <UiButton variant="primary" disabled={!canGenerateFile || Boolean(issueDisabledReason)} title={issueDisabledReason} icon={Send} onClick={() => runFileOperation('issue')}>下发供应商（导出文件）</UiButton>
          <UiButton disabled={!canGenerateFile || Boolean(exportDisabledReason)} title={exportDisabledReason} icon={FileOutput} onClick={() => runFileOperation('export')}>导出合同（不变更状态）</UiButton>
        </>}

      </WorkspaceBatchBar>
      {issueImageBusy && <p role="status" className="mt-3 rounded-md border border-[#cfe0dc] bg-[#f4faf8] px-3 py-2 text-sm text-[#3d5c54]">正在核对本次下发涉及的图片…</p>}
      {issueImageError && !issueImageReview && <p role="alert" className="mt-3 rounded-md border border-[#f4c8be] bg-[#fff7f5] px-3 py-2 text-sm text-[#a94a36]">{issueImageError}</p>}
      {error && <div role="alert" className="mt-4 flex items-center justify-between gap-3 rounded-md border border-[#f4c8be] bg-[#fff7f5] px-3 py-2 text-sm text-[#a94a36]"><span className="inline-flex min-w-0 items-center gap-2"><CircleAlert size={15} />{workspaceRefreshMessage(error, records.length > 0)}</span><button type="button" onClick={() => { setError(null); setListReloadKey((value) => value + 1) }} className="shrink-0 rounded-md border border-[#e6aa9c] bg-white px-3 py-1 text-xs font-semibold hover:bg-[#fff7f5]">重试</button></div>}
      </div>
      <div className={`${error ? 'mt-4 ' : ''}${listLayout.tableCard}`}><SearchHighlightProvider query={query} scope={searchScope} module="contract"><WorkspaceTableScroller scrollerRef={tableRef} pageVerticalScroll={listPageVerticalScroll} onScroll={onTableScroll}><ContractReadOnlyTable records={records} fields={visibleColumns} columns={columns} viewport={tableRef} frozenColumns={frozenColumns} renderHeaderFilter={renderContractHeaderFilter} selectedIds={selectedIds} page={page} pageSize={pageSize} rowHeight={rowHeight} checkbox={<WorkspaceSelectAllCheckbox snapshot={headerSelection.snapshot} noun="合同记录" disabled={loading || !records.length} workspace="contract" checkboxName="选择当前合同记录" onToggle={headerSelection.cycle} />} onToggle={toggleOne} onClearRows={headerSelection.clear} onOpenDetail={(record) => openDetail(laborRecordKey(record))} onHistory={(record, relationships) => setHistoryTarget({ record, relationships })} />{!records.length && !error && <p className="px-4 py-14 text-center text-sm text-[#607078]">{loading ? <LoadingStatus>正在加载合同队列...</LoadingStatus> : '当前没有符合条件的合同记录。'}</p>}</WorkspaceTableScroller></SearchHighlightProvider><WorkspacePagination page={page} pageSize={pageSize} total={total} loading={loading} error={error} onPageChange={setPage} onPageSizeChange={setPageSize} /></div>
    </section>
    </div>
    {historyRecord && <ContractHistoryDialog recordId={laborRecordKey(historyRecord)} recordLabel={[historyRecord.sku, historyRecord.supplierName].filter(Boolean).join(' · ') || historyRecord.businessId || historyRecord.feishuRecordId || historyRecord.id} record={{ kind: 'contract', id: historyRecord.id, businessId: historyRecord.businessId ?? null }} initialRelationships={historyTarget.relationships} onClose={() => setHistoryTarget(null)} />}
    {issueImageReview && <ConfirmDialog
      title="核对图片外发"
      message={`本次下发将同步 ${issueImageReview.totalImages} 张图片给供应商。请核对图片确属可外发内容；如暂不外发，可只下发合同。`}
      confirmLabel="核准并下发"
      secondaryAction={{ label: '暂不外发图片', onClick: () => confirmIssueImages('pending') }}
      confirmDisabled={issueImageApprovalBlocked}
      error={issueImageError}
      onConfirm={() => confirmIssueImages('approved')}
      onCancel={() => {
        setIssueImageReview(null)
        setIssueImageConfirmed(false)
        setIssueImageError(null)
      }}
    >
      <div className="space-y-3">
        {issueImageReview.totalUnavailable > 0 && <p role="alert" className="rounded-md border border-[#f2d2a9] bg-[#fff8ec] px-3 py-2 text-sm text-[#8a5a00]">有 {issueImageReview.totalUnavailable} 张图片原件暂时不可读，本次不能核准外发。可选择「暂不外发图片」，或先处理原图后重试。</p>}
        <div className="max-h-[42dvh] space-y-4 overflow-y-auto pr-1">
          {issueImageReview.contracts.map((contract) => <section key={contract.contractId} className="rounded-lg border border-border bg-surface-muted p-3">
            <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
              <strong className="text-sm text-ink">{contract.businessId || '未填写合同编号'}{contract.sku ? ` · ${contract.sku}` : ''}</strong>
              <span className="text-xs text-muted">{contract.images.length} 张可核准{contract.unavailable ? ` · ${contract.unavailable} 张不可读` : ''}</span>
            </div>
            {contract.images.length > 0 ? <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {contract.images.map((image) => <figure key={`${contract.contractId}:${image.attachmentId}`} className="min-w-0 overflow-hidden rounded-md border border-border bg-white">
                <img src={image.previewUrl} alt={`${contract.businessId || '合同'} ${image.category}`} loading="lazy" className="h-24 w-full bg-white object-contain" />
                <figcaption className="truncate border-t border-border px-2 py-1 text-center text-xs text-muted">{image.category}</figcaption>
              </figure>)}
            </div> : <p className="text-xs text-muted">本合同没有可外发图片。</p>}
          </section>)}
        </div>
        <label className="flex items-start gap-2 rounded-md border border-border bg-surface px-3 py-2 text-sm">
          <input type="checkbox" checked={issueImageConfirmed} disabled={issueImageReview.totalUnavailable > 0} onChange={(event) => setIssueImageConfirmed(event.target.checked)} className="mt-1 size-4 accent-[#087f68]" />
          <span>我已核对以上图片，确认可外发给对应供应商</span>
        </label>
      </div>
    </ConfirmDialog>}
    {returnConfirmOpen && <ConfirmDialog
      title="退回修改"
      message={`将所选 ${selectedIds.size} 份合同退回修改。\n合同将变为「${CONTRACT_PENDING_CHANGE_LABEL}」，生产流程回到「跟单提交供应商」。工费、合同资料、附件和历史记录都会保留，并通知采购员和报价员。`}
      detailsLabel="本次退回后"
      details={['合同状态：待提交变更', '生产流程：跟单提交供应商', '采购员、报价员收到飞书通知', '跟单修改后重新提交，需重新走工费审核和合同流程']}
      confirmLabel="确认退回修改"
      busy={returnBusy}
      error={returnError}
      onConfirm={runReturnModification}
      onCancel={() => { if (!returnBusy) { setReturnConfirmOpen(false); setReturnError(null) } }}
    />}
  </WorkspaceActionMenu>
}

export default ContractWorkspace
