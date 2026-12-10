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
import { Ban, CheckCircle2, CircleAlert, Clock3, FileOutput, FileText, History, PackageCheck, RefreshCw, Send, Undo2, UserRoundX } from 'lucide-react'
import { WorkspaceActionButton as UiButton } from './WorkspaceActionButton'
import { WorkspaceActionMenu } from './WorkspaceActionMenu'
import { workspaceRefreshMessage } from './workspaceRefreshMessage'
import { CONTRACT_PENDING_CHANGE_LABEL, contractExportDenial, contractUpdateLaborDenial, normalizeContractStatusFilterValue, type ContractFileOperation } from '../../shared/contract-export-access'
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
  canUpdateLabor?: boolean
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
  const [canUpdateLabor, setCanUpdateLabor] = useState(false)
  const [canReturnContracts, setCanReturnContracts] = useState(false)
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
      setCanUpdateLabor(false)
      setCanReturnContracts(false)
    },
    onData(next) {
      setCanIssueContracts(next.canIssueContracts === true)
      setCanUpdateLabor(next.canUpdateLabor === true)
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
  const [issueImageFallback, setIssueImageFallback] = useState<{ ids: string[]; unavailable: number; changed?: boolean } | null>(null)
  const [issueImageError, setIssueImageError] = useState<string | null>(null)
  const [issueImageBusy, setIssueImageBusy] = useState(false)
  const [preflightBusy, setPreflightBusy] = useState(false)
  const [preflightState, setPreflightState] = useState<{
    title: string
    actionLabel: string
    result: BatchPreflightResult
    onProceed: (eligibleIds: string[]) => void
  } | null>(null)
  const [returnTargets, setReturnTargets] = useState<string[] | null>(null)
  const [returnBusy, setReturnBusy] = useState(false)
  const [returnError, setReturnError] = useState<string | null>(null)
  const [updateLaborTargets, setUpdateLaborTargets] = useState<string[] | null>(null)
  const [updateLaborReason, setUpdateLaborReason] = useState('')
  const [updateLaborBusy, setUpdateLaborBusy] = useState(false)
  const [updateLaborError, setUpdateLaborError] = useState<string | null>(null)
  const exportTooMany = selectedIds.size > MAX_CONTRACT_EXPORT_RECORDS
  const selectedRecords = records.filter((record) => selectedIds.has(record.id))
  const allSelectedOnPage = selectedIds.size > 0 && selectedRecords.length === selectedIds.size
  const disabledReason = (operation: ContractFileOperation) => {
    const denials = selectedRecords.map((record) => contractExportDenial(record.laborStatus, record.contractStatus, operation))
    if (operation === 'issue') {
      // Allow clicking when mixed statuses are selected so preflight can split eligible vs ineligible.
      if (!allSelectedOnPage || denials.some((denial) => !denial)) return undefined
    }
    const denial = denials.find(Boolean)
    return denial ? readableApiError(new ApiError(denial, 403, denial, null), '所选合同当前不能办理。') : undefined
  }
  const exportDisabledReason = disabledReason('export')
  const issueDisabledReason = disabledReason('issue')
  const updateLaborDenials = selectedRecords.map((record) =>
    contractUpdateLaborDenial(record.laborStatus, record.contractStatus, record.hasLaborRecord !== false),
  )
  const updateLaborDenial = allSelectedOnPage && updateLaborDenials.every(Boolean) ? updateLaborDenials[0] : undefined
  const updateLaborDisabledReason = updateLaborDenial
    ? readableApiError(new ApiError(updateLaborDenial, 409, updateLaborDenial, null), '所选合同当前不能发起更新工费。')
    : undefined
  const previewPermissions: AdminPreviewPermission[] | undefined = previewUser && !previewUser.previewRoleCode
    ? previewUser.permissions
    : undefined
  const canIssueFromCurrentContext = previewPermissions
    ? previewHasPermission(previewPermissions, 'contract', 'contract.export')
    : canIssueContracts
  const canUpdateLaborFromCurrentContext = previewPermissions
    ? previewHasPermission(previewPermissions, 'contract', 'contract.update_labor')
    : canUpdateLabor
  const canReturnFromCurrentContext = previewPermissions
    ? previewHasPermission(previewPermissions, 'contract', 'contract.return_modification')
    : canReturnContracts
  const canGenerateFile = canIssueFromCurrentContext && selectedIds.size > 0 && !exportTooMany && !fileOperationBusy && !issueImageBusy && !preflightBusy
  const canBatchUpdateLabor = canUpdateLaborFromCurrentContext && selectedIds.size > 0 && !exportTooMany && !updateLaborBusy && !preflightBusy && !updateLaborDisabledReason
  const toggleOne = (id: string) => setSelectedIds((current) => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next })
  const executeFileOperation = (
    operation: ContractFileOperation,
    ids: string[],
    issueOptions?: {
      imagePolicy: 'approved' | 'pending' | 'none'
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
        ? issueOptions?.imagePolicy === 'approved'
          ? '已更新合同状态并导出文件，图片已随合同外发。'
          : '已更新合同状态并导出文件，本次未外发图片。'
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
          if (issue && reason instanceof ApiError && reason.code === 'contract_issue_image_approval_changed') {
            setIssueImageFallback({ ids, unavailable: 0, changed: true })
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
    setIssueImageFallback(null)
    requestJson<ContractIssueImageReview>('/api/supplier-contracts/issue-image-review', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ recordIds: ids }),
    })
      .then((review) => {
        const plan = planContractIssue(review)
        if (plan.kind === 'unavailable') {
          setIssueImageFallback({ ids, unavailable: plan.unavailable })
          return
        }
        executeFileOperation('issue', ids, plan)
      })
      .catch((reason) => setIssueImageError(readableApiError(reason, '下发准备失败，请稍后重试。')))
      .finally(() => setIssueImageBusy(false))
  }
  const runFileOperation = (operation: ContractFileOperation) => {
    if (!canGenerateFile || activeFileOperation.current || (operation === 'issue' ? issueDisabledReason : exportDisabledReason)) return
    const ids = [...selectedIds]
    if (operation === 'export') {
      executeFileOperation('export', ids)
      return
    }
    setPreflightBusy(true)
    setIssueImageError(null)
    setIssueImageFallback(null)
    requestBatchPreflight('contract.export', ids)
      .then((result) => {
        if (result.ineligible.length === 0) {
          proceedContractIssue(result.eligible.map((item) => item.id))
          return
        }
        setPreflightState({
          title: '下发供应商（导出文件）',
          actionLabel: '下发',
          result,
          onProceed: (eligibleIds) => proceedContractIssue(eligibleIds),
        })
      })
      .catch((reason) => setIssueImageError(readableApiError(reason, '下发预检失败，请稍后重试。')))
      .finally(() => setPreflightBusy(false))
  }
  const openReturnConfirmWithPreflight = () => {
    if (!canReturnFromCurrentContext || !selectedIds.size || returnBusy || preflightBusy) return
    const ids = [...selectedIds]
    setReturnError(null)
    setIssueImageError(null)
    setPreflightBusy(true)
    requestBatchPreflight('contract.return', ids)
      .then((result) => {
        if (result.ineligible.length === 0) {
          setReturnTargets(result.eligible.map((item) => item.id))
          return
        }
        setPreflightState({
          title: '合同退回修改',
          actionLabel: '退回',
          result,
          onProceed: (eligibleIds) => {
            setReturnError(null)
            setReturnTargets(eligibleIds)
          },
        })
      })
      .catch((reason) => setIssueImageError(readableApiError(reason, '退回修改预检失败，请稍后重试。')))
      .finally(() => setPreflightBusy(false))
  }
  const runReturnModification = () => {
    const ids = returnTargets
    if (!canReturnFromCurrentContext || !ids?.length || returnBusy) return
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
          setSelectedIds((current) => new Set([...current].filter((id) => !ids.includes(id))))
          setListReloadKey((value) => value + 1)
          setReturnTargets(null)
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

  const openUpdateLaborConfirm = (ids: string[], runPreflight = false) => {
    if (!canUpdateLaborFromCurrentContext || !ids.length || updateLaborBusy || preflightBusy) return
    if (!runPreflight) {
      setUpdateLaborError(null)
      setUpdateLaborReason('')
      setUpdateLaborTargets(ids)
      return
    }
    setIssueImageError(null)
    setPreflightBusy(true)
    requestBatchPreflight('contract.update_labor', ids)
      .then((result) => {
        if (result.ineligible.length === 0) {
          setUpdateLaborError(null)
          setUpdateLaborReason('')
          setUpdateLaborTargets(result.eligible.map((item) => item.id))
          return
        }
        setPreflightState({
          title: '合同更新工费',
          actionLabel: '发起更新',
          result,
          onProceed: (eligibleIds) => {
            setUpdateLaborError(null)
            setUpdateLaborReason('')
            setUpdateLaborTargets(eligibleIds)
          },
        })
      })
      .catch((reason) => setIssueImageError(readableApiError(reason, '更新工费预检失败，请稍后重试。')))
      .finally(() => setPreflightBusy(false))
  }
  const runUpdateLabor = () => {
    const ids = updateLaborTargets
    if (!canUpdateLaborFromCurrentContext || !ids?.length || updateLaborBusy) return
    const reason = updateLaborReason.trim()
    setUpdateLaborError(null)
    setUpdateLaborBusy(true)
    startOperation({
      label: ids.length === 1 ? '更新工费' : `更新工费（${ids.length} 条）`,
      recordIds: ids,
      entityPath: 'supplier-contracts',
      successDetail: '已发起更新工费，工费已退回核算中并通知报价员，合同变为待提交变更。',
      execute: async ({ setStage }) => {
        try {
          setStage('process')
          await requestJson('/api/supplier-contracts/update-labor', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ recordIds: ids, ...(reason ? { reason } : {}) }),
          })
          setStage('finish')
          setSelectedIds((current) => new Set([...current].filter((id) => !ids.includes(id))))
          setListReloadKey((value) => value + 1)
          setUpdateLaborTargets(null)
          setUpdateLaborReason('')
          return ids[0]
        } catch (reasonError) {
          setUpdateLaborError(readableApiError(reasonError, '更新工费发起失败，请稍后重试。'))
          throw reasonError
        } finally {
          setUpdateLaborBusy(false)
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
      <WorkspaceBatchBar label="批量供应商合同操作" selectedCount={selectedIds.size} selection={<WorkspaceSelectionStatus snapshot={headerSelection.snapshot} extra={exportTooMany ? `，一次最多 ${MAX_CONTRACT_EXPORT_RECORDS} 条` : undefined} onClear={headerSelection.clear} />}>
        {canReturnFromCurrentContext && <UiButton icon={Undo2} disabled={!selectedIds.size || returnBusy || preflightBusy} onClick={openReturnConfirmWithPreflight}>{contextMenu ? '批量退回修改' : '退回修改'}</UiButton>}
        {canIssueFromCurrentContext && <>
          <UiButton variant="primary" disabled={!canGenerateFile || Boolean(issueDisabledReason)} title={issueDisabledReason} icon={Send} onClick={() => runFileOperation('issue')}>下发供应商（导出文件）</UiButton>
          <UiButton disabled={!canGenerateFile || Boolean(exportDisabledReason)} title={exportDisabledReason} icon={FileOutput} onClick={() => runFileOperation('export')}>导出合同（不变更状态）</UiButton>
        </>}
        {canUpdateLaborFromCurrentContext && <UiButton icon={RefreshCw} disabled={!canBatchUpdateLabor} title={updateLaborDisabledReason} onClick={() => openUpdateLaborConfirm([...selectedIds], true)}>{contextMenu ? '批量更新工费' : '更新工费'}</UiButton>}

      </WorkspaceBatchBar>
      {(issueImageBusy || preflightBusy) && <p role="status" className="mt-3 rounded-md border border-[#cfe0dc] bg-[#f4faf8] px-3 py-2 text-sm text-[#3d5c54]">{preflightBusy ? '正在预检所选合同状态与权限…' : '正在准备本次下发…'}</p>}
      {issueImageError && <p role="alert" className="mt-3 rounded-md border border-[#f4c8be] bg-[#fff7f5] px-3 py-2 text-sm text-[#a94a36]">{issueImageError}</p>}
      {error && <div role="alert" className="mt-4 flex items-center justify-between gap-3 rounded-md border border-[#f4c8be] bg-[#fff7f5] px-3 py-2 text-sm text-[#a94a36]"><span className="inline-flex min-w-0 items-center gap-2"><CircleAlert size={15} />{workspaceRefreshMessage(error, records.length > 0)}</span><button type="button" onClick={() => { setError(null); setListReloadKey((value) => value + 1) }} className="shrink-0 rounded-md border border-[#e6aa9c] bg-white px-3 py-1 text-xs font-semibold hover:bg-[#fff7f5]">重试</button></div>}
      </div>
      <div className={`${error ? 'mt-4 ' : ''}${listLayout.tableCard}`}><SearchHighlightProvider query={query} scope={searchScope} module="contract"><WorkspaceTableScroller scrollerRef={tableRef} pageVerticalScroll={listPageVerticalScroll} onScroll={onTableScroll}><ContractReadOnlyTable records={records} fields={visibleColumns} columns={columns} viewport={tableRef} frozenColumns={frozenColumns} renderHeaderFilter={renderContractHeaderFilter} selectedIds={selectedIds} page={page} pageSize={pageSize} rowHeight={rowHeight} checkbox={<WorkspaceSelectAllCheckbox snapshot={headerSelection.snapshot} noun="合同记录" disabled={loading || !records.length} workspace="contract" checkboxName="选择当前合同记录" onToggle={headerSelection.cycle} />} onToggle={toggleOne} onClearRows={headerSelection.clear} onHistory={(record, relationships) => setHistoryTarget({ record, relationships })} canUpdateLabor={canUpdateLaborFromCurrentContext} onUpdateLabor={(record) => openUpdateLaborConfirm([record.id])} />{!records.length && !error && <p className="px-4 py-14 text-center text-sm text-muted">{loading ? <LoadingStatus>正在加载合同队列...</LoadingStatus> : '当前没有符合条件的合同记录。'}</p>}</WorkspaceTableScroller></SearchHighlightProvider><WorkspacePagination page={page} pageSize={pageSize} total={total} loading={loading} error={error} onPageChange={setPage} onPageSizeChange={setPageSize} /></div>
    </section>
    </div>
    {historyRecord && <ContractHistoryDialog recordId={laborRecordKey(historyRecord)} recordLabel={[historyRecord.sku, historyRecord.supplierName].filter(Boolean).join(' · ') || historyRecord.businessId || historyRecord.feishuRecordId || historyRecord.id} record={{ kind: 'contract', id: historyRecord.id, businessId: historyRecord.businessId ?? null }} initialRelationships={historyTarget.relationships} onClose={() => setHistoryTarget(null)} />}
    {issueImageFallback && <ConfirmDialog
      title="图片原件不可读"
      message={issueImageFallback.changed
        ? '图片在准备下发期间发生变化，本次未下发。\n可重新核对后重试，或仅下发合同（不发送图片）。'
        : `有 ${issueImageFallback.unavailable} 张图片原件暂时不可读，本次不能带图下发。\n可先处理原图后重试，或仅下发合同（不发送图片）。`}
      confirmLabel="仅下发合同"
      onConfirm={() => {
        const ids = issueImageFallback.ids
        setIssueImageFallback(null)
        executeFileOperation('issue', ids, { imagePolicy: 'none' })
      }}
      onCancel={() => setIssueImageFallback(null)}
    />}
    {returnTargets && <ConfirmDialog
      title="退回修改"
      message={`将所选 ${returnTargets.length} 份合同退回修改。\n合同将变为「${CONTRACT_PENDING_CHANGE_LABEL}」，生产流程回到「跟单提交供应商」。工费、合同资料、附件和历史记录都会保留，并通知采购员和报价员。`}
      detailsLabel="本次退回后"
      details={['合同状态：待提交变更', '生产流程：跟单提交供应商', '采购员、报价员收到飞书通知', '跟单修改后重新提交，需重新走工费审核和合同流程']}
      confirmLabel="确认退回修改"
      busy={returnBusy}
      error={returnError}
      onConfirm={runReturnModification}
      onCancel={() => { if (!returnBusy) { setReturnTargets(null); setReturnError(null) } }}
    />}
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
    {updateLaborTargets && <ConfirmDialog
      title="更新工费"
      message={`将为所选 ${updateLaborTargets.length} 份合同发起更新工费。\n工费将退回「工费核算中」并通知本单报价员重新核算，合同状态变为「${CONTRACT_PENDING_CHANGE_LABEL}」。`}
      detailsLabel="本次发起后"
      details={['合同状态：待提交变更', '工费状态：退回工费核算中（更新工费）', '本单报价员收到飞书通知', '重新审核通过后，原已下发合同进入「变更待下发」']}
      confirmLabel="确认更新工费"
      variant="warning"
      busy={updateLaborBusy}
      error={updateLaborError}
      onConfirm={runUpdateLabor}
      onCancel={() => { if (!updateLaborBusy) { setUpdateLaborTargets(null); setUpdateLaborError(null); setUpdateLaborReason('') } }}
    >
      <label className="block">
        <span className="mb-1.5 block text-sm font-medium text-text">更新说明（选填）</span>
        <textarea
          aria-label="更新说明（选填）"
          placeholder="可补充需要更新工费的原因，将同步通知报价员"
          value={updateLaborReason}
          onChange={(event) => setUpdateLaborReason(event.target.value)}
          rows={3}
          maxLength={2000}
          disabled={updateLaborBusy}
          className="w-full resize-y rounded-control border border-border bg-surface px-3 py-2 text-sm text-ink outline-none transition-colors focus:border-brand focus:ring-2 focus:ring-brand-surface-hover"
        />
      </label>
    </ConfirmDialog>}
  </WorkspaceActionMenu>
}

export default ContractWorkspace
