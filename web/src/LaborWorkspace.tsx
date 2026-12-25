import { LoadingStatus } from './LoadingStatus'
import { useWorkspaceTestScope } from './useWorkspaceTestScope'
import { displayValue, laborActionLabels, batchReasonCopy, type LaborBatchReasonAction } from './laborWorkspacePresentation'
import { WorkspaceStatusBar } from './WorkspaceStatusBar'
import { WorkspaceRecordTableHead } from './WorkspaceRecordTableHead'
import { useLaborListQuery } from './useLaborListQuery'
import { LaborListFeedback } from './LaborListFeedback'
import { useLaborColumns } from './useLaborColumns'
import { useProductionColumnNavigation } from './useProductionColumnNavigation'
import { pinWorkspaceStatusColumn } from './workspaceStatusColumn'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { openAppRecord } from './openAppTab'
import { useListPageVerticalScroll, useOpenRecordsInNewTab, useSelectOnlyFromCheckboxColumn, useWorkspaceListDensity, useOperationSettings } from './operationSettings'
import { WorkspaceActionMenu, WorkspaceRowActionMenu, WorkspaceRowMenuTrigger } from './WorkspaceActionMenu'
import { WorkspaceIconAction } from './WorkspaceActionButton'
import { workspaceListRowHeight, workspaceListRowHeightClass } from './workspaceListDensity'
import { Ban, CheckCircle2, CircleAlert, Clock3, Eye, FileText, PackageCheck, Undo2 } from 'lucide-react'
import { urgentListAccentClass, urgentListRowTone } from './workspaceUrgentRow'
import { ConfirmDialog } from './ConfirmDialog'
import { LaborBatchFinalResultsDialog } from './LaborBatchFinalResultsDialog'
import { useLaborBatchFinalResults } from './useLaborBatchFinalResults'
import { LaborWorkspaceBatchBar, MAX_LABOR_DETAIL_EXPORT_RECORDS } from './LaborWorkspaceBatchBar'
import { requestBlob, requestJson } from './apiClient'
import { downloadBlob } from './downloadFile'
import { LaborWorkflowActions } from './LaborWorkflowActions'
import { LaborLocalDeleteButton } from './LaborLocalDeleteButton'
import { DocumentHistoryButton } from './DocumentHistoryButton'
import { canBatchUpdateLaborFinalResults, canCreateExcelProductionOrders, excelProductionOrderOriginsForRoles, hasLaborQuoterPowers, laborIsUrgent, type LaborBatchAction } from '../../shared/labor-actions'
import { DesignDevProductionOrderModal } from './DesignDevProductionOrderModal'
import {
  removeSuccessfulLaborIds,
  formatLaborBatchSummary,
  formatLaborStatusMismatchWarning,
  selectedLaborStatusMismatches,
  type LaborBatchResultItem,
} from './laborBatchResults'
import { WorkspaceSelectAllCheckbox, useWorkspaceHeaderSelection } from './WorkspaceSelectAllCheckbox'
import { useOperationCenter } from './OperationCenter'
import { isWithdrawnContract, withdrawnContractAccentClass, withdrawnListRowTone } from './contractTypes'
import {
  defaultLaborColumnOrder,
  defaultLaborVisibleFields,
  laborFieldById,
  laborFields,
  laborFilterFields,
  laborFieldValue,
  laborRecordKey,
  type LaborListRecord,
} from './laborTypes'
import { materialStyleFilterMeta } from './QuoteListColumnFilter'
import {
  mergeWorkspaceFilterMeta,
  WorkspaceFieldControls,
  WorkspacePagination,
  WorkspaceToolbar,
  type WorkspaceHeaderFilterConfig,
  type WorkspaceColumnFilter,
} from './WorkspaceListControls'
import type { WorkspaceFilterLogic, WorkspaceSortRule } from './workspaceListModel'
import { WorkspaceFilterFieldEditor, WorkspaceFilterSortControl } from './WorkspaceFilterSortControl'
import { WorkspaceStatusFilterMenu } from './WorkspaceStatusFilterMenu'
import { applyWorkspaceHeaderFilter, applyWorkspaceHeaderSort } from './workspaceFilterSort'
import { workspaceOrderStatusText } from './workspaceStatusColumn'
import { displayLaborStatus } from '../../shared/workspace-status-labels'
import { useWorkspaceTableWindow } from './tableWindow'
import { WorkspaceTableScroller } from './WorkspaceTableScroller'
import { isWorkspaceFrozenDataColumn, pinWorkspaceFrozenColumns, workspaceFrozenColumnLefts, workspaceStickyClass, workspaceStickyStyle, workspaceStickyTone } from './workspaceStickyColumns'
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
  workspaceListViewReturnTo,
} from './workspaceListViewState'
import { SearchHighlightProvider } from './SearchHighlight'
import { normalizeWorkspaceSearchScope, workspaceSearchScopeOptions } from '../../shared/workspace-search'

const moneyColumns = new Set(['finalAmount', 'purchaseCost', 'plateFee', 'finalPlateFee', 'sampleFee'])
const leftAligned = new Set(['productionRequirements', 'supplier', 'salesperson', 'quoter', 'relatedQuoteId'])

export function LaborWorkspace({ roleCodes = [], currentUnionId = null, canViewTestRecords = false }: { roleCodes?: string[]; currentUnionId?: string | null; canViewTestRecords?: boolean; grayEnabled?: boolean }) {
  const navigate = useNavigate()
  const location = useLocation()
  const openInNewTab = useOpenRecordsInNewTab()
  const selectOnlyFromCheckboxColumn = useSelectOnlyFromCheckboxColumn()
  const listPageVerticalScroll = useListPageVerticalScroll()
  const rowHeight = workspaceListRowHeight(useWorkspaceListDensity())
  const listLayout = workspaceListFillClasses(listPageVerticalScroll)
  const startOperation = useOperationCenter()
  const [initialListView] = useState(() => resolveWorkspaceListView('labor', location.search, emptyWorkspaceListView(), canViewTestRecords))
  const [page, setPage] = useState(initialListView.page)
  const [status, setStatus] = useState(initialListView.status)
  const [category, setCategory] = useState(initialListView.category ?? '')
  const [query, setQuery] = useState(initialListView.query)
  const [searchScope, setSearchScope] = useState(() => normalizeWorkspaceSearchScope('labor', initialListView.searchScope))
  const [error, setError] = useState<string | null>(null)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set(initialListView.selectedIds))
  const selectionRef = useRef<{ clear: () => void } | null>(null)
  const testScope = useWorkspaceTestScope(canViewTestRecords, initialListView.scope, () => {
    setSelectedIds(new Set()); setPage(1); setStatus(''); setCategory('')
  })
  const { scope } = testScope
  const { columnOrder, setColumnOrder, visibleFieldIds, setVisibleFieldIds } = useLaborColumns()
  const [filters, setFilters] = useState<WorkspaceColumnFilter[]>(initialListView.filters)
  const [filterLogic, setFilterLogic] = useState<WorkspaceFilterLogic>(initialListView.filterLogic ?? 'and')
  const [sorts, setSorts] = useState<WorkspaceSortRule[]>(() => initialListView.sorts ?? (initialListView.sort ? [initialListView.sort] : []))
  const [batchReasonAction, setBatchReasonAction] = useState<LaborBatchReasonAction | null>(null)
  const [batchStatusWarning, setBatchStatusWarning] = useState<{ action: LaborBatchAction; urgent?: boolean } | null>(null)
  const [pendingLaborUpdateIds, setPendingLaborUpdateIds] = useState<string[] | null>(null)
  const [batchFinalOpen, setBatchFinalOpen] = useState(false)
  const [designDevOpen, setDesignDevOpen] = useState(false)
  const [listReloadKey, setListReloadKey] = useState(0)
  const [pageSize, setPageSize] = useState(initialListView.pageSize)
  const {
    records, setRecords, summary, total, columnFilterFields, canUpdateLabor, load, loading, failed,
    phase, hasCurrentResult, resultPage, resultPageSize, testTotal, error: listError,
  } = useLaborListQuery({ page, pageSize, query, searchScope, status, category, scope, filters, filterLogic, sorts, reloadKey: listReloadKey, onPageChange: setPage,
    onAccessDenied: () => { selectionRef.current?.clear(); setSelectedIds(new Set()) },
  })
  const { tableRef, onTableScroll, persistNow } = useWorkspaceListViewPersistence(
    'labor',
    { page, pageSize, query, searchScope, status, category, scope, filters, filterLogic, sorts, sort: sorts[0] ?? null, selectedIds: [...selectedIds] },
    { scrollLeft: initialListView.scrollLeft, scrollTop: initialListView.scrollTop },
    !loading,
    listPageVerticalScroll,
  )
  const resetListPage = useMemo(() => () => {
    setPage(1)
    setSelectedIds(new Set())
  }, [])

  useResetPageWhenFiltersChange({ query, searchScope, status, filters, filterLogic, sorts, sort: sorts[0] ?? null, pageSize }, resetListPage)
  useEffect(() => { resetListPage() }, [category, resetListPage])

  const filterMetaById = useMemo(() => {
    const merged = mergeWorkspaceFilterMeta(laborFilterFields, columnFilterFields, (field) => records.map((record) => laborFieldValue(field, record)))
    merged.set('materialStyle', materialStyleFilterMeta(columnFilterFields ?? []))
    return merged
  }, [columnFilterFields, records])
  const visibleColumns = pinWorkspaceStatusColumn(pinWorkspaceFrozenColumns(columnOrder.filter((id) => visibleFieldIds.includes(id))), 'laborStatus').map((id) => laborFieldById.get(id)!).filter(Boolean)
  const renderLaborHeaderFilter = (field: typeof visibleColumns[number]): WorkspaceHeaderFilterConfig | undefined => {
    const selectedFilter = filters.find((item) => item.field === field.id)
    const statusSort = field.id === 'laborStatus'
      ? sorts.find((rule) => rule.field === 'laborStatus' || rule.field === 'orderStatus')
      : undefined
    const selectedSort = sorts.find((rule) => rule.field === field.id)
    return {
      meta: filterMetaById.get(field.id),
      selectedFilter: selectedFilter ?? (statusSort ? filters.find((item) => item.field === statusSort.field) : undefined),
      sortField: statusSort ? field.id : selectedSort?.field ?? '',
      sortDirection: statusSort?.direction ?? selectedSort?.direction,
      onFilter: (next) => setFilters((current) => applyWorkspaceHeaderFilter(current, field.id, next)),
      onSort: (direction) => setSorts((current) => applyWorkspaceHeaderSort(current, field.id, direction)),
      ...(field.id === 'laborStatus' ? {
        renderMenu: (args) => <WorkspaceStatusFilterMenu
          workflowField="laborStatus"
          filters={filters}
          sortField={statusSort?.field ?? ''}
          sortDirection={statusSort?.direction}
          fieldMeta={filterMetaById}
          style={args.style}
          workflowValueLabel={displayLaborStatus}
          onFilter={(targetField, next) => setFilters((current) => applyWorkspaceHeaderFilter(current, targetField, next))}
          onSort={(targetField, direction) => setSorts((current) => applyWorkspaceHeaderSort(current, targetField, direction))}
          onClose={args.onClose}
        />,
      } : {}),
    }
  }
  const frozenColumns = workspaceFrozenColumnLefts(visibleColumns.map((field) => field.id), (id) => laborFieldById.get(id)?.width ?? 128, pinWorkspaceStatusColumn(visibleColumns.map((field) => field.id).filter(isWorkspaceFrozenDataColumn), 'laborStatus'))
  const pageIds = useMemo(() => records.map((record) => record.id), [records])
  const headerSelection = useWorkspaceHeaderSelection({
    pageIds,
    selectedIds,
    setSelectedIds,
  })
  selectionRef.current = headerSelection
  const showLaborActions = hasLaborQuoterPowers(roleCodes)
  const contextMenu = useOperationSettings().workspaceActionMode === 'context-menu'
  const laborActionsWidth = contextMenu ? 0 : showLaborActions ? 178 : 52
  const tableMinWidth = 44 + 52 + visibleColumns.reduce((sum, field) => sum + (field.width ?? 128), 0) + laborActionsWidth
  const listWindow = useWorkspaceTableWindow({
    scrollerRef: tableRef,
    rowCount: records.length,
    rowHeight,
    pageVerticalScroll: listPageVerticalScroll,
  })
  const listColSpan = (contextMenu ? 2 : 3) + visibleColumns.length
  const reorder = (source: string, target: string, after: boolean) => setColumnOrder((current) => { if (source === 'laborStatus' || target === 'laborStatus' && !after) return current; const next = current.filter((id) => id !== source); const targetIndex = next.indexOf(target); next.splice(targetIndex + (after ? 1 : 0), 0, source); return pinWorkspaceStatusColumn(next, 'laborStatus') })
  const toggleColumn = (id: string) => { if (id === 'laborStatus') return; setVisibleFieldIds((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]) }
  const locateColumn = useProductionColumnNavigation(tableRef, visibleColumns.map(field => field.id), id => {
    if (laborFieldById.has(id) && !visibleFieldIds.includes(id)) toggleColumn(id)
  }, records.map(record => record.id))
  const toggleOne = (id: string) => setSelectedIds((current) => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next })
  const canQuoterBatch = hasLaborQuoterPowers(roleCodes)
  const allowedExcelOrigins = excelProductionOrderOriginsForRoles(roleCodes)
  const canCreateLaborEntry = canCreateExcelProductionOrders(roleCodes)
  const canBossBatch = roleCodes.includes('super_admin') || roleCodes.includes('boss')
  const canReaderExport = ['super_admin', 'labor_fee_reader', 'workspace_reader', 'workspace_editor'].some(role => roleCodes.includes(role))
  const canQuoterDetailExport = roleCodes.includes('quoter')
  const canBatchFinalResults = canBatchUpdateLaborFinalResults(roleCodes)
  const batchFinalResultsStatusHint = roleCodes.includes('quoter') && !roleCodes.includes('boss') && !roleCodes.includes('super_admin')
    ? '工费核算中'
    : roleCodes.includes('boss') && !roleCodes.includes('quoter') && !roleCodes.includes('super_admin')
      ? '工费终审中'
      : '工费核算中或工费终审中'
  const returnTo = workspaceListViewReturnTo(location.pathname, { page, pageSize, query, status, category, scope, filters, filterLogic, sorts, sort: sorts[0] ?? null })
  const openDetail = (recordId: string) => {
    persistNow()
    openAppRecord(`/labor-fee/${encodeURIComponent(recordId)}`, navigate, openInNewTab)
  }
  const activateRow = (record: LaborListRecord) => {
    if (shouldToggleWorkspaceRowOnActivate(selectOnlyFromCheckboxColumn)) {
      toggleOne(record.id)
      return
    }
    openDetail(laborRecordKey(record))
  }
  const runRowAction = (record: LaborListRecord, action: 'increase_labor', reason?: string) => {
    const recordId = laborRecordKey(record)
    startOperation({
      label: laborActionLabels[action],
      recordId,
      recordTitle: record.sku,
      entityPath: 'labor-fee',
      execute: async ({ setStage }) => {
        setStage('process')
        const result = await requestJson<{ ok?: boolean; laborId?: string }>(`/api/labor-fee-confirmations/${encodeURIComponent(recordId)}/actions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action, reason: reason ?? '' }) })
        setStage('finish')
        if (action === 'increase_labor' && result.laborId) {
          navigate(`/labor-fee/${encodeURIComponent(result.laborId)}`, { state: { returnTo } })
          return result.laborId
        }
        await load()
        return recordId
      },
    })
  }
  const requestUpdateLabor = () => {
    if (!canUpdateLabor || !selectedIds.size) return
    setPendingLaborUpdateIds([...selectedIds])
  }
  const runUpdateLabor = (recordIds: string[]) => {
    const ids = [...new Set(recordIds)]
    if (!ids.length) return
    const updatedIds = new Set(ids)
    startOperation({
      label: `更新工费（${ids.length} 条）`,
      recordIds: ids,
      entityPath: 'labor-fee',
      execute: async ({ setStage }) => {
        setStage('process')
        await requestJson<{ ok?: boolean; count?: number }>('/api/labor-fee-confirmations/batch-update-labor', {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ recordIds: ids }),
        })
        setStage('finish')
        await load()
        setSelectedIds((current) => new Set([...current].filter((id) => !updatedIds.has(id))))
        return ids[0]
      },
    })
  }
  const runBatch = (action: LaborBatchAction, reason = '', options?: { urgent?: boolean }) => {
    if (!selectedIds.size) return
    if ((action === 'return' || action === 'return_to_follower') && !reason.trim()) return
    const ids = [...selectedIds]
    const label = action === 'submit_review' && options?.urgent ? '加急提交' : laborActionLabels[action]
    startOperation({
      label: `批量${label}（${ids.length} 条）`,
      recordIds: ids,
      entityPath: 'labor-fee',
      execute: async ({ setStage }) => {
        setStage('process')
        const result = await requestJson<{ results: LaborBatchResultItem[]; ok: boolean }>('/api/labor-fee-confirmations/batch-actions', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ recordIds: ids, action, reason, ...(options?.urgent ? { urgent: true } : {}) }) })
        setStage('finish')
        await load()
        setSelectedIds(removeSuccessfulLaborIds(result.results))
        if (!result.ok) throw new Error(formatLaborBatchSummary(label, result.results))
        return ids[0]
      },
    })
  }
  const requestBatch = (action: LaborBatchAction, options?: { urgent?: boolean }) => {
    if (!selectedIds.size) return
    if (selectedLaborStatusMismatches(records, selectedIds, action).length) {
      setBatchStatusWarning({ action, urgent: options?.urgent })
      return
    }
    if (action === 'return' || action === 'return_to_follower') {
      setBatchReasonAction(action)
      return
    }
    runBatch(action, '', options)
  }
  const confirmBatchStatusWarning = () => {
    const warning = batchStatusWarning
    setBatchStatusWarning(null)
    if (!warning) return
    if (warning.action === 'return' || warning.action === 'return_to_follower') {
      setBatchReasonAction(warning.action)
      return
    }
    runBatch(warning.action, '', warning.urgent ? { urgent: true } : undefined)
  }
  const runQuoterDetailExport = () => {
    if (!selectedIds.size || !canQuoterDetailExport) return
    if (selectedIds.size > MAX_LABOR_DETAIL_EXPORT_RECORDS) {
      setError(`一次最多导出 ${MAX_LABOR_DETAIL_EXPORT_RECORDS} 条工费明细。`)
      return
    }
    const ids = [...selectedIds]
    startOperation({
      label: `导出工费明细（${ids.length} 条）`,
      recordIds: ids,
      entityPath: 'labor-fee',
      execute: async ({ setStage }) => {
        setStage('process')
        const result = await requestBlob('/api/labor-fee-confirmations/detail-export', {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ recordIds: ids }),
        })
        downloadBlob(result.blob, result.fileName || '工费审核明细.xlsx')
        setStage('finish')
        return ids[0]
      },
    })
  }
  const batchFinal = useLaborBatchFinalResults({
    unionId: currentUnionId, refresh: load, select: setSelectedIds, openNew: () => setBatchFinalOpen(true),
  })

  return <WorkspaceActionMenu>
    <div className={listLayout.root}>
    {batchFinal.recovery}
    <WorkspaceStatusBar
      testScope={testScope.tab(testTotal)}
      countsUnavailable={!hasCurrentResult}
      label="工费审核工作台分类筛选"
      selected={category ? `category:${category}` : status}
      secondarySelected={category === 'bitable' ? status : undefined}
      onSecondaryChange={category === 'bitable' ? setStatus : undefined}
      onChange={(value) => {
        if (value.startsWith('category:')) {
          const nextCategory = value.slice('category:'.length)
          setCategory(nextCategory)
          setStatus('')
        } else {
          setCategory('')
          setStatus(value)
        }
      }}
      secondaryLabel="流程状态"
      primary={[
        { value: '', label: '全部', count: summary.total, icon: FileText },
        { value: 'category:bulk', label: '大货', count: summary.byCategory?.bulk ?? 0 },
        { value: 'category:sample', label: '样品', count: summary.byCategory?.sample ?? 0 },
        { value: 'category:legacy', label: '历史导入', count: summary.byCategory?.legacy ?? 0 },
        { value: 'category:bitable', label: '来源：多维表格', count: summary.byCategory?.bitable ?? 0 },
        { value: 'category:closed', label: '结单', count: summary.byCategory?.closed ?? 0, icon: PackageCheck },
        { value: 'category:voided', label: '已作废', count: summary.byCategory?.voided ?? 0, icon: Ban },
      ]}
      secondary={[
        { value: '报价处理', label: '工费核算中', count: summary.byStatus.报价处理 ?? 0, icon: Clock3 },
        { value: '老板审核', label: '工费终审中', count: summary.byStatus.老板审核 ?? 0, icon: Clock3 },
        { value: '审核通过', label: '工费已通过', count: summary.byStatus.审核通过 ?? 0, icon: CheckCircle2 },
        { value: '退回报价', label: '已退回核算', count: summary.byStatus.退回报价 ?? 0, icon: Clock3 },
        { value: '退回跟单', label: '已退回跟单', count: summary.byStatus.退回跟单 ?? 0, icon: Undo2 },
        { value: '已作废', label: '已作废', count: summary.byStatus.已作废 ?? 0, icon: Ban },
      ]}
    />
    <section className={listLayout.section}>
      <div className="shrink-0">
      <WorkspaceToolbar workspace="labor" recordScope={scope}
        placeholder="搜索单据编号、原工费单号、关联报价、SKU、供应商、生产要求、款式、材质或人员；多个关键词用空格分隔" query={query} onQueryChange={setQuery} searchScope={searchScope} searchScopeOptions={workspaceSearchScopeOptions('labor')} onSearchScopeChange={setSearchScope} action={<WorkspaceFieldControls lockedFieldIds={['laborStatus']} fields={laborFields} columnOrder={columnOrder} visibleFieldIds={visibleFieldIds} onToggle={toggleColumn} onLocate={locateColumn} onReorder={reorder} onReset={() => { setColumnOrder(defaultLaborColumnOrder); setVisibleFieldIds(defaultLaborVisibleFields) }} />}
        leading={<WorkspaceFilterSortControl
          fields={laborFilterFields.map((field) => ({
            field: field.id,
            label: field.id === 'laborStatus' ? '流程状态' : field.id === 'orderStatus' ? '关联进度' : field.label,
          }))}
          filters={filters}
          filterLogic={filterLogic}
          sorts={sorts}
          filterMeta={filterMetaById}
          onApply={(nextFilters, nextLogic, nextSorts) => { setFilters(nextFilters); setFilterLogic(nextLogic); setSorts(nextSorts) }}
          renderFilterEditor={(args) => <WorkspaceFilterFieldEditor {...args} displayValue={args.field === 'orderStatus' ? workspaceOrderStatusText : args.field === 'laborStatus' ? displayLaborStatus : undefined} />}
        />}
      />
      <LaborWorkspaceBatchBar scope={scope} selectedIds={selectedIds} selectedStatusesOnPage={records.filter((record) => selectedIds.has(record.id)).map((record) => record.laborStatus)} selection={headerSelection}
        permissions={{ canQuoterDetailExport, canReaderExport, canBatchFinalResults, canQuoterBatch, canBossBatch, canCreateLaborEntry, canUpdateLabor }}
        batchFinalBlocked={batchFinal.blocked} batchFinalResultsStatusHint={batchFinalResultsStatusHint}
        onCreate={() => setDesignDevOpen(true)} onUpdateLabor={requestUpdateLabor} onDetailExport={runQuoterDetailExport}
        onFinalResults={() => setBatchFinalOpen(true)} onBatch={requestBatch} onError={setError}
        onSynced={(syncedIds) => {
          const synced = new Set(syncedIds)
          setSelectedIds((current) => new Set([...current].filter((id) => !synced.has(id))))
          setListReloadKey((value) => value + 1)
        }} />
      {error && <div role="alert" className="mt-4 flex items-center justify-between gap-3 rounded-md border border-[#f4c8be] bg-[#fff7f5] px-3 py-2 text-sm text-[#a94a36]"><span className="inline-flex min-w-0 items-center gap-2"><CircleAlert size={15} />{error}</span><button type="button" onClick={() => { setError(null); setListReloadKey((value) => value + 1) }} className="shrink-0 rounded-md border border-[#e6aa9c] bg-white px-3 py-1 text-xs font-semibold hover:bg-[#fff7f5]">重试</button></div>}
      </div>
      <div className={`${error ? 'mt-4 ' : ''}${listLayout.tableCard}`} aria-busy={loading}><LaborListFeedback loading={loading} failed={failed} error={listError} phase={phase} onRetry={() => { void load() }} /><SearchHighlightProvider query={query} scope={searchScope} module="labor"><WorkspaceTableScroller scrollerRef={tableRef} pageVerticalScroll={listPageVerticalScroll} onScroll={onTableScroll}><table className="w-full table-fixed text-sm" style={{ minWidth: tableMinWidth }}><colgroup><col style={{ width: 44 }} /><col style={{ width: 52 }} />{visibleColumns.map((field) => <col key={field.id} style={{ width: field.width ?? 128 }} />)}{!contextMenu && <col style={{ width: laborActionsWidth }} />}</colgroup><WorkspaceRecordTableHead fields={visibleColumns} renderHeaderFilter={renderLaborHeaderFilter} checkbox={<WorkspaceSelectAllCheckbox snapshot={headerSelection.snapshot} noun="工费记录" disabled={!records.length} workspace="labor" checkboxName="选择当前工费记录" onToggle={headerSelection.cycle} />} frozenColumns={frozenColumns} showActions /><tbody>{listWindow.topPad > 0 && <tr aria-hidden="true"><td colSpan={listColSpan} style={{ height: listWindow.topPad, padding: 0 }} /></tr>}{records.slice(listWindow.start, listWindow.end).map((record, offset) => {
      const index = listWindow.start + offset
      const selected = selectedIds.has(record.id)
      const withdrawn = isWithdrawnContract(record.contractStatus)
      const urgent = laborIsUrgent(record.laborStatus, record.urgentAt)
      const { row: rowTone, action: actionTone } = urgentListRowTone({ urgent, selected }) ?? withdrawnListRowTone({ withdrawn, selected })
      const stickyTone = workspaceStickyTone({ selected, withdrawn, urgent })
      const label = record.businessId || record.feishuRecordId || record.id
      return <tr key={record.id} tabIndex={0} data-withdrawn={withdrawn ? 'true' : undefined} data-urgent={urgent ? 'true' : undefined} onClick={(event) => handleWorkspaceRowClick(event, { onOpen: () => openDetail(laborRecordKey(record)), onToggle: () => toggleOne(record.id) }, selectOnlyFromCheckboxColumn)} onDoubleClick={() => handleWorkspaceRowDoubleClick(selectOnlyFromCheckboxColumn, () => openDetail(laborRecordKey(record)))} onKeyDown={(event) => handleWorkspaceRowKeyDown(event, { onOpen: () => openDetail(laborRecordKey(record)), onActivate: () => activateRow(record), onMove: (direction) => focusAdjacentWorkspaceRow(event.currentTarget, direction) })} className={`group cursor-pointer text-text outline-none focus-visible:bg-brand-surface focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand ${rowTone}`}>
        <td {...headerSelection.drag(index)} style={workspaceStickyStyle(frozenColumns.lefts.get('__checkbox'))} className={`${workspaceStickyClass({ last: frozenColumns.lastFrozenId === '__checkbox', tone: stickyTone })} ${urgent ? urgentListAccentClass : withdrawn ? withdrawnContractAccentClass : ''} ${workspaceListRowHeightClass(rowHeight)} px-2 py-2 text-center align-middle`} onClick={(event) => handleWorkspaceSelectCellClick(event, () => toggleOne(record.id))}><input type="checkbox" aria-label={`选择工费记录 ${label}`} checked={selected} onChange={() => toggleOne(record.id)} onClick={(event) => event.stopPropagation()} className="size-4 accent-brand" /></td>
        <td style={workspaceStickyStyle(frozenColumns.lefts.get('__index'))} className={`${workspaceStickyClass({ last: frozenColumns.lastFrozenId === '__index', tone: stickyTone })} ${workspaceListRowHeightClass(rowHeight)} px-2 py-2 text-center align-middle tabular-nums text-muted`}><WorkspaceRowMenuTrigger id={record.id} label={label}>{(resultPage - 1) * resultPageSize + index + 1}</WorkspaceRowMenuTrigger></td>{visibleColumns.map((field) => { const frozenLeft = frozenColumns.lefts.get(field.id); return <td key={field.id} style={workspaceStickyStyle(frozenLeft)} className={`${frozenLeft == null ? '' : `${workspaceStickyClass({ last: frozenColumns.lastFrozenId === field.id, tone: stickyTone })} `}${workspaceListRowHeightClass(rowHeight)} max-w-0 px-2 py-2 align-middle ${moneyColumns.has(field.id) ? 'text-right font-semibold tabular-nums text-[#263c43]' : leftAligned.has(field.id) ? 'text-left' : 'text-center'} text-sm text-muted`}>{displayValue(field.id, record)}</td> })}
        <WorkspaceRowActionMenu id={record.id} documentNo={record.businessId} sku={record.sku} cell={(contents) => <td className={`sticky right-0 z-[2] ${workspaceListRowHeightClass(rowHeight)} px-2 py-2 text-right align-middle shadow-[-1px_0_0_var(--color-border),-4px_0_10px_-4px_rgb(31_35_41/0.12)] ${actionTone}`}><div className="inline-flex items-center gap-1">{contents}</div></td>}>
            {contextMenu && <WorkspaceIconAction menuLabel="查看详情" onClick={() => openDetail(laborRecordKey(record))}><Eye size={16} aria-hidden="true" /></WorkspaceIconAction>}
            {showLaborActions && <>
              <LaborWorkflowActions variant="row" roleCodes={roleCodes} currentUnionId={currentUnionId} assignedQuoterUnionId={record.quoter?.unionId} laborStatus={record.laborStatus} onAction={(action, reason) => { if (action !== 'increase_labor') return; runRowAction(record, action, reason) }} />
              <LaborLocalDeleteButton record={record} roleCodes={roleCodes} currentUnionId={currentUnionId} onDeleted={(id) => { setRecords((current) => current.filter((item) => item.id !== id)); setSelectedIds((current) => new Set([...current].filter((item) => item !== id))); if (records.length === 1 && page > 1) setPage(page - 1); setListReloadKey((value) => value + 1) }} />
            </>}
            <DocumentHistoryButton record={{ kind: 'labor', id: record.id, businessId: record.businessId ?? null }} historyId={laborRecordKey(record)} />
        </WorkspaceRowActionMenu>
      </tr>
    })}{listWindow.bottomPad > 0 && <tr aria-hidden="true"><td colSpan={listColSpan} style={{ height: listWindow.bottomPad, padding: 0 }} /></tr>}</tbody></table>{!records.length && !error && !failed && (phase === 'initial' || hasCurrentResult) && <p className="px-4 py-14 text-center text-sm text-muted">{loading && !hasCurrentResult ? <LoadingStatus>正在加载工费队列...</LoadingStatus> : '当前没有符合条件的工费记录。'}</p>}</WorkspaceTableScroller></SearchHighlightProvider><WorkspacePagination page={resultPage} pageSize={resultPageSize} total={total} separateFeedback unavailable={!hasCurrentResult} disabled={loading} onPageChange={setPage} onPageSizeChange={setPageSize} /></div>
    </section>
    </div>
    {batchStatusWarning && <ConfirmDialog title="部分记录状态不允许此操作" message={formatLaborStatusMismatchWarning(batchStatusWarning.urgent && batchStatusWarning.action === 'submit_review' ? '加急提交' : laborActionLabels[batchStatusWarning.action], selectedLaborStatusMismatches(records, selectedIds, batchStatusWarning.action), selectedIds.size)} confirmLabel="仍要继续" variant="danger" busy={false} onCancel={() => setBatchStatusWarning(null)} onConfirm={confirmBatchStatusWarning} />}
    {batchReasonAction && <ConfirmDialog title={batchReasonCopy[batchReasonAction].title} message={batchReasonCopy[batchReasonAction].message} confirmLabel={batchReasonCopy[batchReasonAction].confirmLabel} variant="warning" reasonRequired busy={false} onCancel={() => setBatchReasonAction(null)} onConfirm={(reason) => { const action = batchReasonAction; setBatchReasonAction(null); runBatch(action, reason ?? '') }} />}
    {pendingLaborUpdateIds && <ConfirmDialog title="更新工费" message={`将按确认时勾选的 ${pendingLaborUpdateIds.length} 条工费记录办理。工费会回到工费核算中，原有关联合同进入「待提交变更」。`} confirmLabel="更新工费" variant="warning" busy={false} onCancel={() => setPendingLaborUpdateIds(null)} onConfirm={() => { const ids = pendingLaborUpdateIds; setPendingLaborUpdateIds(null); runUpdateLabor(ids) }} />}
    {batchFinalOpen && <LaborBatchFinalResultsDialog count={selectedIds.size} statusHint={batchFinalResultsStatusHint} onCancel={() => setBatchFinalOpen(false)} onConfirm={(values) => { setBatchFinalOpen(false); batchFinal.submit(values, [...selectedIds]) }} />}
    {designDevOpen && canCreateLaborEntry && <DesignDevProductionOrderModal allowedOrigins={allowedExcelOrigins} roleCodes={roleCodes} onClose={() => setDesignDevOpen(false)} onCreated={() => setListReloadKey((value) => value + 1)} />}
  </WorkspaceActionMenu>
}

export default LaborWorkspace
