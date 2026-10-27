import { LoadingStatus } from './LoadingStatus'
import { displayValue, laborActionLabels, batchReasonCopy, type LaborBatchReasonAction } from './laborWorkspacePresentation'
import { WorkspaceStatusBar } from './WorkspaceStatusBar'
import { workspaceRefreshMessage } from './workspaceRefreshMessage'
import { WorkspaceRecordTableHead } from './WorkspaceRecordTableHead'
import { useWorkspaceListRequest } from './useWorkspaceListRequest'
import { useWorkspaceColumnPersistence } from './useWorkspaceColumnPersistence'
import { createPortal } from 'react-dom'
import { useEffect, useMemo, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { openAppRecord } from './openAppTab'
import { useListPageVerticalScroll, useOpenRecordsInNewTab, useSelectOnlyFromCheckboxColumn, useWorkspaceListDensity } from './operationSettings'
import { workspaceListRowHeight, workspaceListRowHeightClass } from './workspaceListDensity'
import { Check, CheckCircle2, CircleAlert, Clock3, FileOutput, FileText, Pencil, Plus, RotateCcw, Send, Undo2, Zap } from 'lucide-react'
import { UiButton } from './UiButton'
import { UiSplitButton } from './UiSplitButton'
import { urgentListAccentClass, urgentListRowTone } from './workspaceUrgentRow'
import { ConfirmDialog } from './ConfirmDialog'
import { LaborBatchFinalResultsDialog } from './LaborBatchFinalResultsDialog'
import {
  laborBatchFinalResultsBodies,
  mergeLaborBatchFieldResults,
  type LaborBatchFinalResultsValues,
} from './laborBatchFinalResults'
import { LaborBatchSync } from './LaborBatchSync'
import { requestBlob, requestJson } from './apiClient'
import { downloadBlob } from './downloadFile'
import { LaborWorkflowActions } from './LaborWorkflowActions'
import { canBatchUpdateLaborFinalResults, canCreateExcelProductionOrders, excelProductionOrderOriginsForRoles, hasLaborQuoterPowers, laborIsUrgent, type LaborBatchAction } from '../../shared/labor-actions'
import { DesignDevProductionOrderModal } from './DesignDevProductionOrderModal'
import {
  failedLaborBatchIds,
  formatLaborBatchSummary,
  formatLaborStatusMismatchWarning,
  selectedLaborStatusMismatches,
  type LaborBatchResultItem,
} from './laborBatchResults'
import { WorkspaceSelectAllCheckbox, WorkspaceSelectionStatus, useWorkspaceHeaderSelection } from './WorkspaceSelectAllCheckbox'
import { workspaceListIdsUrl } from './workspaceListSelection'
import { useOperationCenter } from './OperationCenter'
import { isWithdrawnContract, withdrawnContractAccentClass, withdrawnListRowTone } from './contractTypes'
import {
  defaultLaborColumnOrder,
  defaultLaborVisibleFields,
  laborColumnStorageKey,
  laborFieldById,
  laborFields,
  laborFieldValue,
  laborRecordKey,
  type LaborListRecord,
  type LaborQueueResponse as QueueResponse,
} from './laborTypes'
import { columnFilterValueLabel, materialStyleFilterMeta } from './QuoteListColumnFilter'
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
  workspaceListViewReturnTo,
} from './workspaceListViewState'

type ColumnMenuState = { field: string; rect: DOMRect } | null

const MAX_LABOR_READER_EXPORT_RECORDS = 5000
const MAX_LABOR_DETAIL_EXPORT_RECORDS = 100

const moneyColumns = new Set(['finalAmount', 'purchaseCost', 'plateFee', 'finalPlateFee'])
const leftAligned = new Set(['productionRequirements', 'supplier', 'quoter', 'relatedQuoteId'])

export function LaborWorkspace({ roleCodes = [], currentUnionId = null, grayEnabled = false }: { roleCodes?: string[]; currentUnionId?: string | null; grayEnabled?: boolean }) {
  const navigate = useNavigate()
  const location = useLocation()
  const openInNewTab = useOpenRecordsInNewTab()
  const selectOnlyFromCheckboxColumn = useSelectOnlyFromCheckboxColumn()
  const listPageVerticalScroll = useListPageVerticalScroll()
  const rowHeight = workspaceListRowHeight(useWorkspaceListDensity())
  const listLayout = workspaceListFillClasses(listPageVerticalScroll)
  const startOperation = useOperationCenter()
  const [initialListView] = useState(() => resolveWorkspaceListView('labor', location.search, emptyWorkspaceListView()))
  const [records, setRecords] = useState<LaborListRecord[]>([])
  const [summary, setSummary] = useState<QueueResponse['summary']>({ total: 0, byStatus: {} })
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(initialListView.page)
  const [columnFilterFields, setColumnFilterFields] = useState<QueueResponse['columnFilterFields']>([])
  const [status, setStatus] = useState(initialListView.status)
  const [category, setCategory] = useState(initialListView.category ?? '')
  const [query, setQuery] = useState(initialListView.query)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set(initialListView.selectedIds))
  const [columnOrder, setColumnOrder] = useState(defaultLaborColumnOrder)
  const [visibleFieldIds, setVisibleFieldIds] = useState(defaultLaborVisibleFields)
  const [filters, setFilters] = useState<WorkspaceColumnFilter[]>(initialListView.filters)
  const [sort, setSort] = useState<WorkspaceSort | null>(initialListView.sort)
  const [openMenu, setOpenMenu] = useState<ColumnMenuState>(null)
  const [batchReasonAction, setBatchReasonAction] = useState<LaborBatchReasonAction | null>(null)
  const [batchStatusWarning, setBatchStatusWarning] = useState<{ action: LaborBatchAction; urgent?: boolean } | null>(null)
  const [batchFinalOpen, setBatchFinalOpen] = useState(false)
  const [designDevOpen, setDesignDevOpen] = useState(false)
  const [listReloadKey, setListReloadKey] = useState(0)
  const [pageSize, setPageSize] = useState(initialListView.pageSize)
  const [pageCursors, setPageCursors] = useState<Record<number, WorkspaceListTimeCursor>>({})
  const { tableRef, onTableScroll, persistNow } = useWorkspaceListViewPersistence(
    'labor',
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
      const saved = JSON.parse(localStorage.getItem(laborColumnStorageKey) ?? '{}') as { order?: unknown; hidden?: unknown }
      const order = Array.isArray(saved.order) ? saved.order.filter((id): id is string => typeof id === 'string' && laborFieldById.has(id)) : []
      const merged = [...order, ...defaultLaborColumnOrder.filter((id) => !order.includes(id))]
      const hidden = new Set(Array.isArray(saved.hidden) ? saved.hidden.filter((id): id is string => typeof id === 'string') : [])
      setColumnOrder(merged)
      setVisibleFieldIds(merged.filter((id) => !hidden.has(id)))
    } catch { /* invalid local preferences use defaults */ }
  }, [])

  useWorkspaceColumnPersistence(laborColumnStorageKey, columnOrder, visibleFieldIds)

  useResetPageWhenFiltersChange({ query, status, filters, sort, pageSize }, resetListPage)
  useEffect(() => { resetListPage() }, [category, resetListPage])

  const listCursor = !sort && page > 1 ? pageCursors[page] ?? null : null
  const listParams = workspaceListSearchParams({ page, pageSize, query, status, category, filters, sort, cursor: listCursor })
  const listUrl = `/api/labor-fee-confirmations?${listParams}`
  const load = useWorkspaceListRequest<QueueResponse>({
    url: listUrl, reloadKey: listReloadKey, setLoading, setError,
    errorMessage: '工费审核队列暂时不可用，请稍后重试。',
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
    const merged = mergeWorkspaceFilterMeta(laborFields, columnFilterFields, (field) => records.map((record) => laborFieldValue(field, record)))
    merged.set('materialStyle', materialStyleFilterMeta(columnFilterFields ?? []))
    return merged
  }, [columnFilterFields, records])
  const visibleColumns = pinWorkspaceFrozenColumns(columnOrder.filter((id) => visibleFieldIds.includes(id))).map((id) => laborFieldById.get(id)!).filter(Boolean)
  const frozenColumns = workspaceFrozenColumnLefts(visibleColumns.map((field) => field.id), (id) => laborFieldById.get(id)?.width ?? 128)
  const pageIds = useMemo(() => records.map((record) => record.id), [records])
  const idsUrl = useMemo(
    () => workspaceListIdsUrl(`/api/labor-fee-confirmations?${workspaceListSearchParams({ page, pageSize, query, status, filters, sort }).toString()}`),
    [filters, page, pageSize, query, sort, status],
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
  const showLaborActions = hasLaborQuoterPowers(roleCodes)
  const tableMinWidth = 44 + 52 + visibleColumns.reduce((sum, field) => sum + (field.width ?? 128), 0) + (showLaborActions ? 80 : 0)
  const listWindow = useWorkspaceTableWindow({
    scrollerRef: tableRef,
    rowCount: records.length,
    rowHeight,
    pageVerticalScroll: listPageVerticalScroll,
  })
  const listColSpan = 2 + visibleColumns.length + (showLaborActions ? 1 : 0)
  const reorder = (source: string, target: string, after: boolean) => setColumnOrder((current) => { const next = current.filter((id) => id !== source); const targetIndex = next.indexOf(target); next.splice(targetIndex + (after ? 1 : 0), 0, source); return next })
  const toggleColumn = (id: string) => setVisibleFieldIds((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id])
  const toggleOne = (id: string) => setSelectedIds((current) => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next })
  const openFilter = (event: React.MouseEvent<HTMLButtonElement>, field: string) => { const rect = event.currentTarget.getBoundingClientRect(); setOpenMenu((current) => current?.field === field ? null : { field, rect }) }
  const canQuoterBatch = hasLaborQuoterPowers(roleCodes)
  const allowedExcelOrigins = excelProductionOrderOriginsForRoles(roleCodes)
  const canCreateExcelOrder = !grayEnabled && canCreateExcelProductionOrders(roleCodes)
  const canBossBatch = roleCodes.includes('super_admin') || roleCodes.includes('boss')
  const canReaderExport = roleCodes.includes('labor_fee_reader')
  const canQuoterDetailExport = roleCodes.includes('quoter')
  const canBatchFinalResults = canBatchUpdateLaborFinalResults(roleCodes)
  const batchFinalResultsStatusHint = roleCodes.includes('quoter') && !roleCodes.includes('boss') && !roleCodes.includes('super_admin')
    ? '报价处理'
    : roleCodes.includes('boss') && !roleCodes.includes('quoter') && !roleCodes.includes('super_admin')
      ? '老板审核'
      : '报价处理或老板审核'
  const readerExportTooMany = selectedIds.size > MAX_LABOR_READER_EXPORT_RECORDS
  const detailExportTooMany = selectedIds.size > MAX_LABOR_DETAIL_EXPORT_RECORDS
  const returnTo = workspaceListViewReturnTo(location.pathname, { page, pageSize, query, status, category, filters, sort })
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
  const runRowAction = (record: LaborListRecord, action: 'update_labor' | 'increase_labor', reason?: string) => {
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
        setSelectedIds(new Set(failedLaborBatchIds(result.results)))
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
  const runReaderExport = () => {
    if (!selectedIds.size || !canReaderExport) return
    if (selectedIds.size > MAX_LABOR_READER_EXPORT_RECORDS) {
      setError(`一次最多导出 ${MAX_LABOR_READER_EXPORT_RECORDS} 条确认工费。`)
      return
    }
    const ids = [...selectedIds]
    startOperation({
      label: `批量导出工费审核（${ids.length} 条）`,
      recordIds: ids,
      entityPath: 'labor-fee',
      execute: async ({ setStage }) => {
        setStage('process')
        const result = await requestBlob('/api/labor-fee-confirmations/reader-export', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ recordIds: ids }),
        })
        downloadBlob(result.blob, result.fileName || '确认工费.xlsx')
        setStage('finish')
        return ids[0]
      },
    })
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
  const runBatchFinalResults = (values: LaborBatchFinalResultsValues) => {
    if (!selectedIds.size) return
    const ids = [...selectedIds]
    const bodies = laborBatchFinalResultsBodies(values, ids)
    if (!bodies.length) return
    startOperation({
      label: `批量修改（${ids.length} 条）`,
      recordIds: ids,
      entityPath: 'labor-fee',
      execute: async ({ setStage }) => {
        setStage('process')
        const batches: LaborBatchResultItem[][] = []
        for (const body of bodies) {
          const result = await requestJson<{ results: LaborBatchResultItem[]; ok: boolean }>('/api/labor-fee-confirmations/batch/final-results', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
          batches.push(result.results)
        }
        const merged = mergeLaborBatchFieldResults(batches)
        setStage('finish')
        await load()
        setSelectedIds(new Set(failedLaborBatchIds(merged)))
        if (merged.some((item) => !item.ok)) throw new Error(formatLaborBatchSummary('修改', merged))
        return ids[0]
      },
    })
  }

  return <>
    <div className={listLayout.root}>
    <WorkspaceStatusBar
      label="工费审核工作台分类筛选"
      selected={category ? `category:${category}` : status}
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
        { value: 'category:legacy', label: '旧系统导入', count: summary.byCategory?.legacy ?? 0 },
      ]}
      secondary={[
        { value: '报价处理', label: '报价处理', count: summary.byStatus.报价处理 ?? 0, icon: Clock3 },
        { value: '老板审核', label: '老板审核', count: summary.byStatus.老板审核 ?? 0, icon: Clock3 },
        { value: '审核通过', label: '审核通过', count: summary.byStatus.审核通过 ?? 0, icon: CheckCircle2 },
        { value: '退回报价', label: '退回报价', count: summary.byStatus.退回报价 ?? 0, icon: Clock3 },
        { value: '退回跟单', label: '退回跟单', count: summary.byStatus.退回跟单 ?? 0, icon: Undo2 },
      ]}
    />
    <section className={listLayout.section}>
      <div className="shrink-0">
      <WorkspaceToolbar placeholder="搜索记录 ID、SKU、供应商、生产要求、款式或材质；多个关键词用空格分隔" query={query} onQueryChange={setQuery} status={status} onStatusChange={setStatus} onReset={() => { setQuery(''); setStatus(''); setCategory(''); setFilters([]); setSort(null); setListReloadKey((value) => value + 1) }} action={<WorkspaceFieldControls fields={laborFields} columnOrder={columnOrder} visibleFieldIds={visibleFieldIds} onToggle={toggleColumn} onReorder={reorder} onReset={() => { setColumnOrder(defaultLaborColumnOrder); setVisibleFieldIds(defaultLaborVisibleFields) }} />} />
      {(filters.length > 0 || sort) ? <div className="mt-2"><WorkspaceAppliedFilters filters={filters} sort={sort} fieldLabel={(field) => laborFieldById.get(field)?.label ?? field} valueLabel={(filter) => columnFilterValueLabel(filter, filterMetaById.get(filter.field)?.type)} onRemoveFilter={(field) => setFilters((current) => current.filter((item) => item.field !== field))} onClearSort={() => setSort(null)} onClearAll={() => { setFilters([]); setSort(null) }} /></div> : null}
      <WorkspaceBatchBar label="批量工费操作" end={canCreateExcelOrder ? <UiButton variant="primary" icon={Plus} className="shrink-0 self-end md:self-auto" onClick={() => setDesignDevOpen(true)}>新建生产单</UiButton> : undefined}>
        {canQuoterDetailExport && <UiButton disabled={!selectedIds.size || detailExportTooMany} title={detailExportTooMany ? `一次最多导出 ${MAX_LABOR_DETAIL_EXPORT_RECORDS} 条工费明细` : selectedIds.size ? '导出当前选中工费记录的费用明细及图片' : '请先选择工费记录'} icon={FileOutput} onClick={runQuoterDetailExport}>导出明细</UiButton>}
        {canReaderExport && <UiButton disabled={!selectedIds.size || readerExportTooMany} title={readerExportTooMany ? `一次最多导出 ${MAX_LABOR_READER_EXPORT_RECORDS} 条工费` : selectedIds.size ? '按确认工费模板导出 Excel（不含图片）' : '请先选择工费记录'} icon={FileOutput} onClick={() => runReaderExport()}>批量导出</UiButton>}
        {canBatchFinalResults && <UiButton disabled={!selectedIds.size} title={`批量修改${batchFinalResultsStatusHint}状态记录`} icon={Pencil} onClick={() => setBatchFinalOpen(true)}>批量修改</UiButton>}
        {canQuoterBatch && (
          <UiSplitButton
            disabled={!selectedIds.size}
            icon={Send}
            label="提交审核"
            menuAriaLabel="加急提交"
            items={[{ label: '加急提交', onSelect: () => requestBatch('submit_review', { urgent: true }) }]}
            onClick={() => requestBatch('submit_review')}
          />
        )}
        {canQuoterBatch && <UiButton disabled={!selectedIds.size} icon={Zap} onClick={() => requestBatch('urgent')}>加急</UiButton>}
        {canBossBatch && <UiButton disabled={!selectedIds.size} icon={Check} onClick={() => requestBatch('approve')}>工费审核通过</UiButton>}
        <LaborBatchSync
          enabled={canQuoterBatch}
          selectedIds={selectedIds}
          onError={(message) => { setError(message) }}
          onSynced={(syncedIds) => {
            const synced = new Set(syncedIds)
            setSelectedIds((current) => new Set([...current].filter((id) => !synced.has(id))))
            setListReloadKey((value) => value + 1)
          }}
        />
        {canQuoterBatch && <UiButton variant="warning" disabled={!selectedIds.size} icon={RotateCcw} onClick={() => requestBatch('return_to_follower')}>工费退回跟单</UiButton>}
        {canBossBatch && <UiButton variant="warning" disabled={!selectedIds.size} icon={RotateCcw} onClick={() => requestBatch('return')}>工费退回报价</UiButton>}
        {canQuoterBatch && <UiButton variant="warning" disabled={!selectedIds.size} icon={Undo2} onClick={() => requestBatch('withdraw_review')}>撤回审核</UiButton>}
        {canBossBatch && <UiButton variant="warning" disabled={!selectedIds.size} icon={Undo2} onClick={() => requestBatch('withdraw_approval')}>{canQuoterBatch ? '撤回工费审核通过' : '撤回工费审核'}</UiButton>}
        <WorkspaceSelectionStatus snapshot={headerSelection.snapshot} progress={headerSelection.progress} extra={canReaderExport && readerExportTooMany ? `，一次最多 ${MAX_LABOR_READER_EXPORT_RECORDS} 条` : undefined} onClear={headerSelection.clear} />
      </WorkspaceBatchBar>
      {error && <div role="alert" className="mt-4 flex items-center justify-between gap-3 rounded-md border border-[#f4c8be] bg-[#fff7f5] px-3 py-2 text-sm text-[#a94a36]"><span className="inline-flex min-w-0 items-center gap-2"><CircleAlert size={15} />{workspaceRefreshMessage(error, records.length > 0)}</span><button type="button" onClick={() => { setError(null); setListReloadKey((value) => value + 1) }} className="shrink-0 rounded-md border border-[#e6aa9c] bg-white px-3 py-1 text-xs font-semibold hover:bg-[#fff7f5]">重试</button></div>}
      </div>
      <div className={`${error ? 'mt-4 ' : ''}${listLayout.tableCard}`}><WorkspaceTableScroller scrollerRef={tableRef} pageVerticalScroll={listPageVerticalScroll} onScroll={(event) => { onTableScroll(event); setOpenMenu(null) }}><table className="w-full table-fixed text-[13px]" style={{ minWidth: tableMinWidth }}><colgroup><col style={{ width: 44 }} /><col style={{ width: 52 }} />{visibleColumns.map((field) => <col key={field.id} style={{ width: field.width ?? 128 }} />)}{showLaborActions && <col style={{ width: 80 }} />}</colgroup><WorkspaceRecordTableHead fields={visibleColumns} checkbox={<WorkspaceSelectAllCheckbox snapshot={headerSelection.snapshot} noun="工费记录" total={total} busy={headerSelection.busy} disabled={!records.length} workspace="labor" checkboxName="选择当前工费记录" onToggle={() => { void headerSelection.cycle() }} />} filters={filters} sort={sort} onOpenFilter={openFilter} frozenColumns={frozenColumns} showActions={showLaborActions} /><tbody>{listWindow.topPad > 0 && <tr aria-hidden="true"><td colSpan={listColSpan} style={{ height: listWindow.topPad, padding: 0 }} /></tr>}{records.slice(listWindow.start, listWindow.end).map((record, offset) => {
      const index = listWindow.start + offset
      const selected = selectedIds.has(record.id)
      const withdrawn = isWithdrawnContract(record.contractStatus)
      const urgent = laborIsUrgent(record.laborStatus, record.urgentAt)
      const { row: rowTone, action: actionTone } = urgentListRowTone({ urgent, selected }) ?? withdrawnListRowTone({ withdrawn, selected })
      const stickyTone = workspaceStickyTone({ selected, withdrawn, urgent })
      return <tr key={record.id} tabIndex={0} data-withdrawn={withdrawn ? 'true' : undefined} data-urgent={urgent ? 'true' : undefined} onClick={(event) => handleWorkspaceRowClick(event, { onOpen: () => openDetail(laborRecordKey(record)), onToggle: () => toggleOne(record.id) }, selectOnlyFromCheckboxColumn)} onDoubleClick={() => handleWorkspaceRowDoubleClick(selectOnlyFromCheckboxColumn, () => openDetail(laborRecordKey(record)))} onKeyDown={(event) => handleWorkspaceRowKeyDown(event, { onOpen: () => openDetail(laborRecordKey(record)), onActivate: () => activateRow(record), onMove: (direction) => focusAdjacentWorkspaceRow(event.currentTarget, direction) })} className={`group cursor-pointer text-[#40525b] outline-none focus-visible:bg-[#eef8f5] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#087f68] ${rowTone}`}><td style={workspaceStickyStyle(frozenColumns.lefts.get('__checkbox'))} className={`${workspaceStickyClass({ last: frozenColumns.lastFrozenId === '__checkbox', tone: stickyTone })} ${urgent ? urgentListAccentClass : withdrawn ? withdrawnContractAccentClass : ''} ${workspaceListRowHeightClass(rowHeight)} px-2 py-2 text-center align-middle`} onClick={(event) => handleWorkspaceSelectCellClick(event, () => toggleOne(record.id))}><input type="checkbox" aria-label={`选择工费记录 ${record.businessId || record.feishuRecordId}`} checked={selected} onChange={() => toggleOne(record.id)} onClick={(event) => event.stopPropagation()} className="size-4 accent-[#087f68]" /></td><td style={workspaceStickyStyle(frozenColumns.lefts.get('__index'))} className={`${workspaceStickyClass({ last: frozenColumns.lastFrozenId === '__index', tone: stickyTone })} ${workspaceListRowHeightClass(rowHeight)} px-2 py-2 text-center align-middle tabular-nums text-[#607078]`}>{(page - 1) * pageSize + index + 1}</td>{visibleColumns.map((field) => { const frozenLeft = frozenColumns.lefts.get(field.id); return <td key={field.id} style={workspaceStickyStyle(frozenLeft)} className={`${frozenLeft == null ? '' : `${workspaceStickyClass({ last: frozenColumns.lastFrozenId === field.id, tone: stickyTone })} `}${workspaceListRowHeightClass(rowHeight)} max-w-0 px-2 py-2 align-middle ${moneyColumns.has(field.id) ? 'text-right font-semibold tabular-nums text-[#263c43]' : leftAligned.has(field.id) ? 'text-left' : 'text-center'} text-sm text-[#607078]`}>{displayValue(field.id, record)}</td> })}{showLaborActions && <td className={`sticky right-0 z-[1] ${workspaceListRowHeightClass(rowHeight)} px-2 py-2 text-right align-middle shadow-[-1px_0_0_#dce5e6] ${actionTone}`}><div className="inline-flex items-center gap-1"><LaborWorkflowActions variant="row" roleCodes={roleCodes} currentUnionId={currentUnionId} assignedQuoterUnionId={record.quoter?.unionId} laborStatus={record.laborStatus} onAction={(action, reason) => { if (action !== 'update_labor' && action !== 'increase_labor') return; runRowAction(record, action, reason) }} /></div></td>}</tr>
    })}{listWindow.bottomPad > 0 && <tr aria-hidden="true"><td colSpan={listColSpan} style={{ height: listWindow.bottomPad, padding: 0 }} /></tr>}</tbody></table>{!records.length && <p className="px-4 py-14 text-center text-sm text-[#607078]">{loading ? <LoadingStatus>正在加载工费队列...</LoadingStatus> : '当前没有符合条件的工费记录。'}</p>}</WorkspaceTableScroller><WorkspacePagination page={page} pageSize={pageSize} total={total} onPageChange={setPage} onPageSizeChange={setPageSize} /></div>
    </section>
    </div>
    {openMenu && menuStyle && createPortal(<WorkspaceColumnFilterMenu field={openMenu.field} meta={filterMetaById.get(openMenu.field)} selectedFilter={filters.find((filter) => filter.field === openMenu.field)} sortField={sort?.field === openMenu.field ? openMenu.field : ''} style={menuStyle} onFilter={(next) => setFilters((current) => applyWorkspaceColumnFilter(current, openMenu.field, next))} onSort={(direction) => { setSort(direction ? { field: openMenu.field, direction } : null); setOpenMenu(null) }} onClose={() => setOpenMenu(null)} />, document.body)}
    {batchStatusWarning && <ConfirmDialog title="部分记录状态不允许此操作" message={formatLaborStatusMismatchWarning(batchStatusWarning.urgent && batchStatusWarning.action === 'submit_review' ? '加急提交' : laborActionLabels[batchStatusWarning.action], selectedLaborStatusMismatches(records, selectedIds, batchStatusWarning.action), selectedIds.size)} confirmLabel="仍要继续" variant="danger" busy={false} onCancel={() => setBatchStatusWarning(null)} onConfirm={confirmBatchStatusWarning} />}
    {batchReasonAction && <ConfirmDialog title={batchReasonCopy[batchReasonAction].title} message={batchReasonCopy[batchReasonAction].message} confirmLabel={batchReasonCopy[batchReasonAction].confirmLabel} variant="warning" reasonRequired busy={false} onCancel={() => setBatchReasonAction(null)} onConfirm={(reason) => { const action = batchReasonAction; setBatchReasonAction(null); runBatch(action, reason ?? '') }} />}
    {batchFinalOpen && <LaborBatchFinalResultsDialog count={selectedIds.size} statusHint={batchFinalResultsStatusHint} onCancel={() => setBatchFinalOpen(false)} onConfirm={(values) => { setBatchFinalOpen(false); runBatchFinalResults(values) }} />}
    {designDevOpen && <DesignDevProductionOrderModal allowedOrigins={allowedExcelOrigins} roleCodes={roleCodes} onClose={() => setDesignDevOpen(false)} onCreated={() => setListReloadKey((value) => value + 1)} />}
  </>
}

export default LaborWorkspace
