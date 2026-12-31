import { LoadingStatus } from './LoadingStatus'
import { useWorkspaceTestScope } from './useWorkspaceTestScope'
import { WorkspaceStatusBar } from './WorkspaceStatusBar'
import { ContractReadOnlyTable } from './ContractReadOnlyTable'
import { useContractTableColumns } from './useContractTableColumns'
import { useProductionColumnNavigation } from './useProductionColumnNavigation'
import { useWorkspaceListRequest } from './useWorkspaceListRequest'
import { CONTRACT_LIST_ENDPOINT, contractListErrorMessage, isContractListAccessDenied, requestContractList } from './contractListRequest'
import { useMemo, useRef, useState } from 'react'
import { useLocation } from 'react-router'
import { useListPageVerticalScroll, useOperationSettings, useWorkspaceListDensity } from './operationSettings'
import { workspaceListRowHeight } from './workspaceListDensity'
import { Ban, CheckCircle2, CircleAlert, Clock3, FileOutput, FileText, History, PackageCheck, Send, Undo2, UserRoundX } from 'lucide-react'
import { WorkspaceActionButton as UiButton } from './WorkspaceActionButton'
import { WorkspaceActionMenu } from './WorkspaceActionMenu'
import { WorkspaceOperationDropdowns } from './WorkspaceOperationDropdowns'
import { WorkspaceCustomExportButton } from './WorkspaceCustomExportButton'
import { workspaceRefreshMessage } from './workspaceRefreshMessage'
import { CONTRACT_PENDING_CHANGE_LABEL, contractExportDenial, normalizeContractStatusFilterValue, type ContractFileOperation } from '../../shared/contract-export-access'
import { ApiError, RequestConnectionError, RequestTimeoutError, requestBlob, requestJson } from './apiClient'
import { downloadBlob } from './downloadFile'
import {
  CONTRACT_ISSUE_LABEL,
  MAX_CONTRACT_EXPORT_RECORDS,
  contractFieldById,
  contractFieldValue,
  contractFields,
  laborRecordKey,
  type ContractListRecord,
} from './contractTypes'
import { readableApiError } from './errorMessages'
import { ContractHistoryDialog } from './ContractHistoryDialog'
import { BatchPreflightDialog } from './BatchPreflightDialog'
import { requestBatchPreflight, type BatchPreflightResult } from './batchPreflight'
import { planContractIssue, type ContractIssueImageReview } from './contractIssueReview'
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
import { activeWorkspaceSearchScope, type WorkspaceFilterLogic, type WorkspaceSortRule } from './workspaceListModel'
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
import { previewHasPermission, type AdminPreviewPermission } from './adminUserSwitcherModel'
import { useDocumentDetailAccess } from './documentDetailAccessContext'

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
export function ContractWorkspace({ canViewUnassignedPurchaser: initialCanViewUnassigned = false, canViewTestRecords = false }: { canViewUnassignedPurchaser?: boolean; canViewTestRecords?: boolean }) {
  const { previewUser } = useDocumentDetailAccess()
  const [canIssueContracts, setCanIssueContracts] = useState(false)
  const [canViewUnassignedPurchaser, setCanViewUnassignedPurchaser] = useState(initialCanViewUnassigned)
  const location = useLocation()
  const listPageVerticalScroll = useListPageVerticalScroll()
  const contextMenu = useOperationSettings().workspaceActionMode === 'context-menu'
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
  const { tableRef, onTableScroll } = useWorkspaceListViewPersistence(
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
  const listUrl = `${CONTRACT_LIST_ENDPOINT}?${workspaceListSearchParams({ page, pageSize, query, searchScope: activeWorkspaceSearchScope(query, searchScope), status, category, scope, filters, filterLogic, sorts, cursor: listCursor })}`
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
    },
    onData(next) {
      const nextTotal = next.total ?? next.records.length
      const lastPage = Math.max(1, Math.ceil(nextTotal / pageSize))
      if (next.total !== undefined && page > lastPage) {
        setResultUrl(null)
        setPageCursors({})
        setPage(lastPage)
        return
      }
      setCanIssueContracts(next.canIssueContracts === true)
      setCanViewUnassignedPurchaser(next.canViewUnassignedPurchaser ?? initialCanViewUnassigned)
      setRecords(next.records)
      setResultUrl(listUrl)
      setTestTotal(next.testTotal)
      setSummary(next.summary)
      setTotal(nextTotal)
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
  const [issueImageError, setIssueImageError] = useState<string | null>(null)
  const [issueImageBusy, setIssueImageBusy] = useState(false)
  const [preflightBusy, setPreflightBusy] = useState(false)
  const [preflightState, setPreflightState] = useState<{
    title: string
    actionLabel: string
    result: BatchPreflightResult
    onProceed: (eligibleIds: string[]) => void
  } | null>(null)
  const exportTooMany = selectedIds.size > MAX_CONTRACT_EXPORT_RECORDS
  const fileOperationDenial = (operation: ContractFileOperation, ids: ReadonlySet<string>) => {
    const recordsOnPage = records.filter((record) => ids.has(record.id))
    const denials = recordsOnPage.map((record) => contractExportDenial(record.laborStatus, record.contractStatus, operation))
    // Issue preflight checks off-page records and reports mixed eligibility.
    if (operation === 'issue' && (recordsOnPage.length < ids.size || denials.some((denial) => !denial))) return undefined
    const denial = denials.find(Boolean)
    return denial ? readableApiError(new ApiError(denial, 403, denial, null), '所选合同当前不能办理。') : undefined
  }
  const previewPermissions: AdminPreviewPermission[] | undefined = previewUser && !previewUser.previewRoleCode
    ? previewUser.permissions
    : undefined
  const canIssueFromCurrentContext = previewPermissions
    ? previewHasPermission(previewPermissions, 'contract', 'contract.export')
    : canIssueContracts
  const fileOperationUnavailable = loading || Boolean(error) || fileOperationBusy || issueImageBusy || preflightBusy
  const canIssueRow = (record: ContractListRecord) => canIssueFromCurrentContext && !contractExportDenial(record.laborStatus, record.contractStatus, 'issue')
  const toggleOne = (id: string) => setSelectedIds((current) => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next })
  const executeFileOperation = (
    operation: ContractFileOperation,
    ids: string[],
    issueOptions?: {
      imagePolicy: 'approved'
      imageApprovals?: Record<string, Array<{ attachmentId: string; sourceDigest: string }>>
    },
  ) => {
    const issue = operation === 'issue'
    if (activeFileOperation.current) return
    activeFileOperation.current = true
    setFileOperationBusy(true)
    startOperation({
      label: `${issue ? '下发供应商' : '导出合同'}（${ids.length} 条）`,
      successDetail: issue
        ? '已更新合同状态并导出文件。当前产品图和最终确认图片会自动外发，暂时不可读或校验未通过的图片会标记为待补。'
        : '已导出文件，合同状态未变更。',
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
                imagePolicy: 'approved',
                imageApprovals: issueOptions?.imageApprovals ?? {},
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
  const proceedContractIssue = (ids: string[]) => {
    setIssueImageBusy(true)
    setIssueImageError(null)
    requestJson<ContractIssueImageReview>('/api/supplier-contracts/issue-image-review', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ recordIds: ids }),
    })
      .then((review) => {
        const plan = planContractIssue(review)
        executeFileOperation('issue', ids, plan)
      })
      .catch((reason) => setIssueImageError(readableApiError(reason, '下发准备失败，请稍后重试。')))
      .finally(() => setIssueImageBusy(false))
  }
  const runFileOperation = (operation: ContractFileOperation, ids: string[]) => {
    if (!canIssueFromCurrentContext || fileOperationUnavailable || activeFileOperation.current || !ids.length || ids.length > MAX_CONTRACT_EXPORT_RECORDS) return
    if (operation === 'export') {
      executeFileOperation('export', ids)
      return
    }
    setPreflightBusy(true)
    setIssueImageError(null)
    requestBatchPreflight('contract.export', ids)
      .then((result) => {
        if (result.ineligible.length === 0) {
          proceedContractIssue(result.eligible.map((item) => item.id))
          return
        }
        setPreflightState({
          title: CONTRACT_ISSUE_LABEL,
          actionLabel: '下发',
          result,
          onProceed: (eligibleIds) => proceedContractIssue(eligibleIds),
        })
      })
      .catch((reason) => setIssueImageError(readableApiError(reason, '下发预检失败，请稍后重试。')))
      .finally(() => setPreflightBusy(false))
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
      <WorkspaceToolbar workspace="contract" recordScope={scope}
        placeholder="搜索单据编号、SKU、供应商、生产要求、款式、材质或人员；多个关键词用空格分隔" query={query} onQueryChange={setQuery} searchScope={searchScope} searchScopeOptions={workspaceSearchScopeOptions('contract')} onSearchScopeChange={setSearchScope} action={<WorkspaceFieldControls lockedFieldIds={['contractStatus']} fields={contractFields} columnOrder={availableColumnOrder} visibleFieldIds={visibleFieldIds} frozenFieldIds={frozenFieldIds} onToggle={columns.toggle} onToggleFrozen={columns.toggleFrozen} onLocate={locateColumn} onReorder={columns.reorder} onReset={columns.reset} />}
        leading={<WorkspaceFilterSortControl
          fields={contractFields.map((field) => ({ field: field.id, label: field.label }))}
          filters={filters}
          filterLogic={filterLogic}
          sorts={sorts}
          filterMeta={filterMetaById}
          onApply={(nextFilters, nextLogic, nextSorts) => { setFilters(nextFilters); setFilterLogic(nextLogic); setSorts(nextSorts) }}
        />}
      />
      <WorkspaceBatchBar label="供应商合同操作" selectedIds={selectedIds} selection={<WorkspaceSelectionStatus snapshot={headerSelection.snapshot} extra={exportTooMany ? `一次最多 ${MAX_CONTRACT_EXPORT_RECORDS} 条` : undefined} onClear={headerSelection.clear} />}>
        {({ ids, singleRowTarget }) => {
          const canGenerateFile = ids.size > 0 && ids.size <= MAX_CONTRACT_EXPORT_RECORDS && !fileOperationUnavailable
          const issueDisabledReason = fileOperationDenial('issue', ids)
          const exportDisabledReason = fileOperationDenial('export', ids)
          const checkedTarget = contextMenu && !singleRowTarget
          return <WorkspaceOperationDropdowns groups={{
            submit: canIssueFromCurrentContext && <UiButton variant="primary" icon={Send} onClick={() => runFileOperation('issue', [...ids])}
              disabled={!canGenerateFile || Boolean(issueDisabledReason)} title={issueDisabledReason}>
              {checkedTarget ? '下发所选合同给供应商（导出文件）' : CONTRACT_ISSUE_LABEL}
            </UiButton>,
            export: <>
              {canIssueFromCurrentContext && <UiButton icon={FileOutput} onClick={() => runFileOperation('export', [...ids])}
                disabled={!canGenerateFile || Boolean(exportDisabledReason)} title={exportDisabledReason}>
                {checkedTarget ? '导出所选合同（不变更状态）' : '导出合同（不变更状态）'}
              </UiButton>}
              <WorkspaceCustomExportButton workspace="contract" selectedIds={ids} ready={!loading && !error} currentRecord={singleRowTarget} scope={scope === 'test' ? 'test' : 'regular'} visibleFieldIds={visibleColumns.map((field) => field.id)} />
            </>,
          }} />
        }}
      </WorkspaceBatchBar>
      {(issueImageBusy || preflightBusy) && <p role="status" className="mt-3 rounded-md border border-[#cfe0dc] bg-[#f4faf8] px-3 py-2 text-sm text-[#3d5c54]">{preflightBusy ? '正在预检所选合同状态与权限…' : '正在准备本次下发…'}</p>}
      {issueImageError && <p role="alert" className="mt-3 rounded-md border border-[#f4c8be] bg-[#fff7f5] px-3 py-2 text-sm text-[#a94a36]">{issueImageError}</p>}
      {error && <div role="alert" className="mt-4 flex items-center justify-between gap-3 rounded-md border border-[#f4c8be] bg-[#fff7f5] px-3 py-2 text-sm text-[#a94a36]"><span className="inline-flex min-w-0 items-center gap-2"><CircleAlert size={15} />{workspaceRefreshMessage(error, records.length > 0)}</span><button type="button" onClick={() => { setError(null); setListReloadKey((value) => value + 1) }} className="shrink-0 rounded-md border border-[#e6aa9c] bg-white px-3 py-1 text-xs font-semibold hover:bg-[#fff7f5]">重试</button></div>}
      </div>
      <div className={`${error ? 'mt-4 ' : ''}${listLayout.tableCard}`}>
        <SearchHighlightProvider query={query} scope={searchScope} module="contract">
          <WorkspaceTableScroller scrollerRef={tableRef} pageVerticalScroll={listPageVerticalScroll} onScroll={onTableScroll}>
            <ContractReadOnlyTable
              drag={headerSelection.drag} records={records} fields={visibleColumns} columns={columns} viewport={tableRef}
              frozenColumns={frozenColumns} renderHeaderFilter={renderContractHeaderFilter} selectedIds={selectedIds} page={page} pageSize={pageSize} rowHeight={rowHeight}
              checkbox={<WorkspaceSelectAllCheckbox snapshot={headerSelection.snapshot} noun="合同记录" disabled={loading || !records.length} workspace="contract" checkboxName="选择当前合同记录" onToggle={headerSelection.cycle} />}
              onToggle={toggleOne} onClearRows={headerSelection.clear} onHistory={(record, relationships) => setHistoryTarget({ record, relationships })}
              canIssue={canIssueRow} issueUnavailable={fileOperationUnavailable} onIssue={(record) => runFileOperation('issue', [record.id])}
            />
            {!records.length && !error && <p className="px-4 py-14 text-center text-sm text-muted">{loading ? <LoadingStatus>正在加载合同队列...</LoadingStatus> : '当前没有符合条件的合同记录。'}</p>}
          </WorkspaceTableScroller>
        </SearchHighlightProvider>
        <WorkspacePagination page={page} pageSize={pageSize} total={total} loading={loading} error={error} onPageChange={setPage} onPageSizeChange={setPageSize} />
      </div>
    </section>
    </div>
    {historyRecord && <ContractHistoryDialog recordId={laborRecordKey(historyRecord)} recordLabel={[historyRecord.sku, historyRecord.supplierName].filter(Boolean).join(' · ') || historyRecord.businessId || historyRecord.feishuRecordId || historyRecord.id} record={{ kind: 'contract', id: historyRecord.id, businessId: historyRecord.businessId ?? null }} initialRelationships={historyTarget.relationships} onClose={() => setHistoryTarget(null)} />}
    {preflightState && <BatchPreflightDialog
      title={preflightState.title}
      actionLabel={preflightState.actionLabel}
      result={preflightState.result}
      onCancel={() => setPreflightState(null)}
      onProceedEligible={(eligibleIds, unselectIneligible) => {
        const nextAction = preflightState.onProceed
        const ineligibleIds = new Set(preflightState.result.ineligible.map((item) => item.id))
        setPreflightState(null)
        if (unselectIneligible && ineligibleIds.size > 0) {
          setSelectedIds((current) => new Set([...current].filter((id) => !ineligibleIds.has(id))))
        }
        nextAction(eligibleIds)
      }}
    />}
  </WorkspaceActionMenu>
}

export default ContractWorkspace
