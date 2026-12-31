import { isProductionTimelinessColumn } from '../../shared/production-custom-export'
import { ProductionTableBody } from './ProductionTableBody'
import { ProductionBatchSubmitButton, ProductionBatchSubmitFlow } from './ProductionBatchSubmitButton'
import { ProductionBatchVoidButton } from './ProductionBatchVoidButton'
import { ProductionCopyDialog } from './ProductionCopyDialog'
import { useProductionNotificationNavigation } from './useProductionNotificationNavigation'
import { ProductionNotificationNotice } from './ProductionNotificationNotice'
import { ProductionDraftBar } from './ProductionDraftBar'
import { ProductionContractReturn } from './ProductionContractReturn'
import { ProductionUpdateLaborDialog } from './ProductionUpdateLaborDialog'
import { useProductionDraftTransition } from './useProductionDraftTransition'
import { ProductionPersonalViews } from './ProductionPersonalViews'
import { useWorkspaceTestScope } from './useWorkspaceTestScope'
import type { ProductionViewState } from './productionSavedViews'
import { useProductionIssueNavigation } from './useProductionIssueNavigation'
import { UnsavedChangesDialog } from './UnsavedChangesDialog'
import { useProductionViewColumns } from './useProductionViewColumns'
import { reorderProductionListColumns } from './productionListColumnPreferences'
import { ProductionPublicColumnsStatus } from './ProductionPublicColumnsStatus'
import { useProductionColumnNavigation } from './useProductionColumnNavigation'
import { ProductionColumnResizeHandle } from './ProductionColumnResizeHandle'
import { useUnsavedChangesWarning } from './useUnsavedChangesWarning'
import { useProductionAttachmentPaste } from './useProductionAttachmentPaste'
import { useOperationNotify } from './OperationCenter'
import { useProductionScopedTableChoices } from './productionScopedTableChoices'
import { LoadingStatus } from './LoadingStatus'
import { PRODUCTION_ACTION_COLUMN_WIDTH } from './ProductionRowActions'
import { findProductionRowTask, isProductionPreSupplierDirectVoid, productionReturnLabels, productionRowActions, type ProductionRowTask } from './productionRowAction'
import { ProductionInventoryExportButton } from './ProductionInventoryExportButton'
import { ProductionCustomExportButton } from './ProductionCustomExportButton'
import { WorkspaceOperationDropdowns } from './WorkspaceOperationDropdowns'
import { ProductionSelectedActionButton } from './ProductionSelectedActionQueue'
import { ProductionTableSaveStatus } from './ProductionEditableCell'
import { useProductionTableEditing } from './useProductionTableEditing'
import { ProductionOnboarding } from './ProductionOnboarding'
import { ProductionProcessGuide } from './ProductionProcessGuide'
import { ProductionPasteFeedback } from './ProductionPasteFeedback'
import { ProductionCellClearFeedback } from './ProductionCellClearFeedback'
import { useProductionTableFill } from './useProductionTableFill'
import { useProductionCellSelection } from './productionCellSelection'
import { useProductionSelectionDismissal } from './useProductionSelectionDismissal'
import { canExportProductionInventory } from '../../shared/production-inventory-export'
import { WorkspaceSelectAllCheckbox, WorkspaceSelectionStatus, useWorkspaceHeaderSelection } from './WorkspaceSelectAllCheckbox'
import { useProductionComments } from './useProductionComments'
import { canSeeProductionConfirmedLaborFee } from '../../shared/production-list-fields'
import { isMobileProductionClient } from '../../shared/production-media'
import { WorkspaceRecordTableHead } from './WorkspaceRecordTableHead'
import { WorkspaceTableScroller } from './WorkspaceTableScroller'
import { ProductionColumnHelpTooltip } from './ProductionColumnHelpTooltip'
import { productionColumnHeaderClassName } from './productionColumnOwnership'
import { workspaceRefreshMessage } from './workspaceRefreshMessage'
import { pinWorkspaceFrozenColumns, workspaceFrozenColumnLefts } from './workspaceStickyColumns'
import { useProductionListQuery } from './useProductionListQuery'
import { productionListConditions } from './productionListConditions'
import { lazy, Suspense, useMemo, useRef, useState, type CSSProperties } from 'react'
import { useLocation } from 'react-router'
import { Ban, CheckCircle2, Copy, MessageSquareText, PauseCircle, Plus, RefreshCw, RotateCw, Send } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { useListPageVerticalScroll, useOperationSettings, useSelectOnlyFromCheckboxColumn } from './operationSettings'
import { WorkspaceActionMenu } from './WorkspaceActionMenu'
import { WorkspaceActionButton } from './WorkspaceActionButton'
import { useProductionRowHeights } from './useProductionRowHeights'
import { ProductionStatusFilters } from './ProductionStatusFilters'
import { UiButton } from './UiButton'
import { ProductionManualDialog } from './ProductionManualDialog'
import { ProductionListCommentDrawer, PRODUCTION_LIST_COMMENT_WIDTH } from './ProductionListCommentDrawer'
import { ProductionFilterSortControl } from './ProductionFilterSortControl'
import { WorkspaceStatusFilterMenu } from './WorkspaceStatusFilterMenu'
import { applyWorkspaceHeaderFilter, applyWorkspaceHeaderSort } from './workspaceFilterSort'
import { isProductionView, productionStatusDisplayLabel } from '../../shared/production-order-workflow'
import { isProductionCategory } from '../../shared/production-workspace-views'
import {
  mergeWorkspaceFilterMeta,
  WorkspaceBatchBar,
  WorkspaceFieldControls,
  WorkspacePagination,
  WorkspaceToolbar,
  workspaceListSearchParams,
  type WorkspaceHeaderFilterConfig,
  type WorkspaceColumnFilter,
} from './WorkspaceListControls'
import { activeWorkspaceSearchScope, type WorkspaceFilterLogic, type WorkspaceSortRule } from './workspaceListModel'
import {
  emptyWorkspaceListView,
  resolveWorkspaceListView,
  useResetPageWhenFiltersChange,
  useWorkspaceListViewPersistence,
  workspaceListFillClasses,
} from './workspaceListViewState'
import {
  defaultProductionColumnOrder,
  defaultProductionFrozenFieldIds,
  defaultProductionVisibleFields,
  productionFieldById,
  productionOrderStatusFilterField,
  productionFieldValue,
  productionAvailableFields,
  type ProductionListRecord,
} from './productionWorkspaceTypes'
import type { ProductionView } from '../../shared/production-order-workflow'
import type { ProductionCategory } from '../../shared/production-workspace-views'
import { useOperationSettingsReturnState } from './useOperationSettingsReturnState'
import type { WorkspaceListViewState } from './workspaceListViewState'
import type { ProductionColumns } from './productionPublicColumns'
import { SearchHighlightProvider } from './SearchHighlight'
import { normalizeWorkspaceSearchScope, workspaceSearchScopeOptions } from '../../shared/workspace-search'
import { requestJson } from './apiClient'
import { readableApiError } from './errorMessages'

const ProductionListActionDialog = lazy(() => import('./ProductionListActionDialog'))
const ProductionMobileMediaTasks = lazy(() => import('./ProductionMobileMediaTasks').then((module) => ({ default: module.ProductionMobileMediaTasks })))

type ProductionWorkspaceProps = {
  canCreateManual: boolean
  canViewTestRecords?: boolean
  roleCodes?: string[]
  currentUnionId?: string | null
}

function DesktopProductionWorkspace({
  roleCodes = ['sales'], currentUnionId, canCreateManual, canViewTestRecords = false,
}: ProductionWorkspaceProps) {
  const location = useLocation()
  const [settingsReturn, settingsReturnRef] = useOperationSettingsReturnState<{ list: WorkspaceListViewState; personalViewId: string | null; columns: ProductionColumns }>()
  const notify = useOperationNotify()
  const commentAnchorRef = useRef<HTMLDivElement>(null)
  const listPageVerticalScroll = useListPageVerticalScroll()
  const selectOnlyFromCheckboxColumn = useSelectOnlyFromCheckboxColumn()
  const listLayout = workspaceListFillClasses(listPageVerticalScroll)
  const [initialListView] = useState(() => settingsReturn?.list ?? resolveWorkspaceListView('production', location.search, emptyWorkspaceListView({ status: 'all' }), canViewTestRecords))
  const [shouldApplyDefaultPersonalView] = useState(() => !settingsReturn && !initialListView.scope && new URLSearchParams(location.search).size === 0)
  const [view, setView] = useState<ProductionView>(() => isProductionView(initialListView.status) ? initialListView.status : 'all')
  const [category, setCategory] = useState<ProductionCategory | ''>(() => isProductionCategory(initialListView.category ?? '') ? initialListView.category as ProductionCategory : '')
  const [query, setQuery] = useState(initialListView.query)
  const [searchScope, setSearchScope] = useState(() => normalizeWorkspaceSearchScope('production', initialListView.searchScope))
  const [page, setPage] = useState(initialListView.page)
  const [pageSize, setPageSize] = useState(initialListView.pageSize)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set(initialListView.selectedIds))
  const [activePersonalViewId, setActivePersonalViewId] = useState<string | null>(settingsReturn?.personalViewId ?? null)
  const testScope = useWorkspaceTestScope(canViewTestRecords, initialListView.scope, active => {
    setSelectedIds(new Set()); setPage(1); setView('all'); setCategory('')
    if (active) setActivePersonalViewId(null)
  })
  const { scope } = testScope
  const rowHeights = useProductionRowHeights((id, rowHeight) => {
    setData((current) => current ? { ...current, records: current.records.map((record) => record.id === id ? { ...record, rowHeight } : record) } : current)
    void reload()
  })
  const [createOpen, setCreateOpen] = useState(false)
  const [copyIds, setCopyIds] = useState<string[] | null>(null)
  const [updateLaborIds, setUpdateLaborIds] = useState<string[] | null>(null)
  const [commentsRefreshKey, setCommentsRefreshKey] = useState(0)
  const [generatingSkuIds, setGeneratingSkuIds] = useState<Set<string>>(() => new Set())
  const generatingSkuIdsRef = useRef(new Set<string>())
  const columns = useProductionViewColumns(currentUnionId, activePersonalViewId !== null, settingsReturn?.columns)
  const { order: columnOrder, setOrder: setColumnOrder, visible: visibleFieldIds, setVisible: setVisibleFieldIds, frozen: frozenFieldIds, setFrozen: setFrozenFieldIds, columnWidths } = columns
  const [storedFilters, setFilters] = useState<WorkspaceColumnFilter[]>(initialListView.filters)
  const [storedFilterLogic, setFilterLogic] = useState<WorkspaceFilterLogic>(initialListView.filterLogic ?? 'and')
  const [storedSorts, setSorts] = useState<WorkspaceSortRule[]>(() => initialListView.sorts ?? (initialListView.sort ? [initialListView.sort] : []))
  const listQuery = useProductionListQuery((previous) => {
    const conditions = productionListConditions(storedFilters, storedFilterLogic, storedSorts, previous?.permissions, roleCodes)
    const canSearchSupplier = previous ? (previous.permissions?.canSeeSupplier === true || previous.permissions?.canUseSameOwnerFields === true) : !roleCodes.includes('sales') || roleCodes.includes('super_admin')
    const effectiveScope = normalizeWorkspaceSearchScope('production', searchScope, { canSeeSupplier: canSearchSupplier })
    const params = workspaceListSearchParams({ page, pageSize, query, searchScope: activeWorkspaceSearchScope(query, effectiveScope), scope, status: view, ...conditions })
    params.set('view', view)
    if (activePersonalViewId !== null) params.set('sortScope', 'personal')
    if (category) params.set('category', category)
    return `/api/production-workspace?${params}`
  }, setPage)
  const { data, setData, loading, load: reload } = listQuery
  const error = listQuery.error
  const canSeeSupplier = data?.permissions?.canSeeSupplier === true
  const canUseSameOwnerFields = data?.permissions?.canUseSameOwnerFields === true
  const canSearchSupplier = canSeeSupplier || canUseSameOwnerFields
  const effectiveSearchScope = normalizeWorkspaceSearchScope('production', searchScope, { canSeeSupplier: canSearchSupplier })
  const canSeeConfirmedLaborFee = canSeeSupplier && canSeeProductionConfirmedLaborFee(roleCodes)
  const availableFields = useMemo(() => productionAvailableFields(canSeeSupplier, canSeeConfirmedLaborFee, canUseSameOwnerFields), [canSeeSupplier, canSeeConfirmedLaborFee, canUseSameOwnerFields])
  const availableFieldIds = useMemo(() => new Set(availableFields.map((field) => field.id)), [availableFields])
  const availableColumnOrder = useMemo(() => pinWorkspaceFrozenColumns(columnOrder.filter((id) => availableFieldIds.has(id)), frozenFieldIds), [columnOrder, availableFieldIds, frozenFieldIds])
  const { filters, filterLogic, sorts } = useMemo(() => productionListConditions(storedFilters, storedFilterLogic, storedSorts, data?.permissions, roleCodes), [storedFilters, storedFilterLogic, storedSorts, data?.permissions, roleCodes])
  settingsReturnRef.current = {
    list: { ...initialListView, page, pageSize, query, searchScope: effectiveSearchScope, status: view, category, scope, filters: storedFilters, filterLogic: storedFilterLogic, sorts: storedSorts, sort: storedSorts[0] ?? null, selectedIds: [...selectedIds] },
    personalViewId: activePersonalViewId,
    columns: { order: columnOrder, visible: visibleFieldIds, frozen: frozenFieldIds, widths: columnWidths.widths, requiredColumnsVersion: columns.requiredColumnsVersion },
  }

  const { tableRef, onTableScroll } = useWorkspaceListViewPersistence(
    'production',
    { page, pageSize, query, searchScope: effectiveSearchScope, status: view, category, scope, filters, filterLogic, sorts, sort: sorts[0] ?? null, selectedIds: [...selectedIds] },
    { scrollLeft: initialListView.scrollLeft, scrollTop: initialListView.scrollTop },
    !loading,
    listPageVerticalScroll,
  )

  const resetListPage = useMemo(() => () => { setPage(1) }, [])
  useResetPageWhenFiltersChange({ query, searchScope: effectiveSearchScope, status: `${view}:${category}`, scope, filters, filterLogic, sorts, sort: sorts[0] ?? null, pageSize }, resetListPage)

  const records = useMemo(() => listQuery.hasCurrentResult ? data?.records ?? [] : [], [data, listQuery.hasCurrentResult])
  const generateSku = async (record: ProductionListRecord) => {
    if (generatingSkuIdsRef.current.has(record.id)) return
    generatingSkuIdsRef.current.add(record.id)
    setGeneratingSkuIds((current) => new Set(current).add(record.id))
    try {
      const result = await requestJson<{ aiGeneratedSku: string }>(`/api/production-workspace/${encodeURIComponent(record.id)}/generate-sku`, { method: 'POST' })
      listQuery.setData((current) => current ? { ...current, records: current.records.map((item) => item.id === record.id ? { ...item, aiGeneratedSku: result.aiGeneratedSku } : item) } : current)
      notify('success', 'AI生成SKU完成', '生成结果已写回当前单元格。')
    } catch (error) {
      notify('failure', 'AI生成SKU失败', readableApiError(error, '请检查跟单生产要求和本地AI接口配置后重试。'))
    } finally {
      generatingSkuIdsRef.current.delete(record.id)
      setGeneratingSkuIds((current) => { const next = new Set(current); next.delete(record.id); return next })
    }
  }
  const comments = useProductionComments(currentUnionId, records)
  const { record: commentRecord, collapsed: commentsCollapsed, select: selectCommentRecord } = comments
  const editing = useProductionTableEditing(reload, records, JSON.stringify([currentUnionId, roleCodes, data?.permissions]))
  const transition = useProductionDraftTransition(editing)
  const canUpdateLabor = roleCodes.includes('order_follower') && data?.permissions?.actions?.includes('update_labor')
  const openUpdateLabor = (ids: string[]) => transition.request(() => setUpdateLaborIds(ids), 'action')
  useProductionNotificationNavigation(next => transition.request(() => {
    testScope.change(false)
    setQuery(next.query); setSearchScope('all'); setView(isProductionView(next.status) ? next.status : 'all'); setCategory(''); setFilters([]); setFilterLogic('and'); setSorts([]); setPage(1); setSelectedIds(new Set()); setActivePersonalViewId(null)
  }))
  const leaveWarning = useUnsavedChangesWarning(editing.hasUnsaved)
  const [actionRecord, setActionRecord] = useState<{ record: ProductionListRecord; task: ProductionRowTask } | null>(null)
  const resubmissionAttempts = useRef(new Map<string, string>())
  const openRowAction = (record: ProductionListRecord, task: ProductionRowTask) => transition.request(() => setActionRecord({ record, task }), 'action')
  const removeSelection = (ids: string[]) => setSelectedIds(current => {
    const remaining = new Set(current)
    for (const id of ids) remaining.delete(id)
    return remaining.size === current.size ? current : remaining
  })
  const lockedSkuCells = useMemo(() => new Set([...generatingSkuIds].map((id) => id + ':aiGeneratedSku')), [generatingSkuIds])
  const baseEditAccess = useMemo(() => ({ permissions: data?.permissions, roleCodes, unionId: currentUnionId, lockedCells: lockedSkuCells }), [data?.permissions, roleCodes, currentUnionId, lockedSkuCells])
  const tableChoices = useProductionScopedTableChoices(baseEditAccess, records)
  const editAccess = useMemo(() => ({ ...baseEditAccess, choices: tableChoices.choices }), [baseEditAccess, tableChoices.choices])
  useProductionAttachmentPaste(tableRef, records, editAccess, editing.attachments, editing.batchSaving || editing.saving > 0)
  const fill = useProductionTableFill(records, editAccess, editing, tableRef)
  const summary = listQuery.hasCurrentResult && data?.summary || { all: 0, todo: 0, assign: 0, cad_submit: 0, cad: 0, supplier: 0, sample: 0, follow: 0, done: 0, inbound: 0, closed: 0, close_pending: 0, returned: 0, void: 0 }
  const showManualCreate = data?.permissions?.createManual ?? (data ? canCreateManual : false)
  const total = listQuery.hasCurrentResult ? data?.total ?? 0 : 0
  const pageIds = useMemo(() => records.map((record) => record.id), [records])
  const headerSelection = useWorkspaceHeaderSelection({
    pageIds, selectedIds, setSelectedIds,
  })
  const visibleColumnIds = useMemo(() => availableColumnOrder.filter((id) => visibleFieldIds.includes(id)), [availableColumnOrder, visibleFieldIds])
  const navigationRecordIds = useMemo(() => records.map((record) => record.id), [records])
  const locateColumn = useProductionColumnNavigation(tableRef, visibleColumnIds, (id) => setVisibleFieldIds((current) => current.includes(id) ? current : [...current, id]), navigationRecordIds)
  const issueNavigation = useProductionIssueNavigation({ records, loading, error, allowedFields: availableFields.map((field) => field.id), locate: locateColumn, search: (id) => { setQuery(id); setSearchScope('all'); setView('all'); setCategory(''); setFilters([]); setFilterLogic('and'); setSorts([]); setPage(1) } })
  const savedViewState: ProductionViewState = { order: columnOrder, visible: visibleFieldIds, frozen: frozenFieldIds, widths: columnWidths.widths, requiredColumnsVersion: columns.requiredColumnsVersion, query, ...(effectiveSearchScope !== 'all' ? { searchScope: effectiveSearchScope } : {}), status: view, category, filters, filterLogic, sorts, sort: sorts[0] ?? null, pageSize }
  const applySavedView = (next: ProductionViewState) => {
    testScope.change(false)
    columns.applyPersonal(next)
    setQuery(next.query); setSearchScope(normalizeWorkspaceSearchScope('production', next.searchScope)); setView(next.status); setCategory(next.category); setFilters(next.filters); setFilterLogic(next.filterLogic); setSorts(next.sorts); setPageSize(next.pageSize); setPage(1); setSelectedIds(new Set())
  }
  const selectPublicView = () => { setActivePersonalViewId(null); setQuery(''); setSearchScope('all'); setFilters([]); setFilterLogic('and'); setSorts([]); setPage(1); setSelectedIds(new Set()) }
  const orderedFrozenFieldIds = useMemo(() => frozenFieldIds.filter((id) => availableFieldIds.has(id)), [frozenFieldIds, availableFieldIds])
  const hasCustomFrozenFieldSelection = frozenFieldIds.length !== defaultProductionFrozenFieldIds.length || defaultProductionFrozenFieldIds.some((id) => !frozenFieldIds.includes(id))
  const visibleColumns = useMemo(() => pinWorkspaceFrozenColumns(visibleColumnIds, orderedFrozenFieldIds).map((id) => productionFieldById.get(id)!).filter(Boolean), [visibleColumnIds, orderedFrozenFieldIds])
  const selectionFields = useMemo(() => visibleColumns.map((field) => field.id), [visibleColumns])
  const cellSelection = useProductionCellSelection(records, selectionFields, { ids: selectedIds, clear: headerSelection.clear }, { access: editAccess, editing, notify })
  useProductionSelectionDismissal(tableRef, ({ preserveRows }) => {
    cellSelection.clear()
    if (!preserveRows) headerSelection.clear()
    if (editing.active) editing.finish(editing.active)
  })
  const toggleOne = (id: string) => {
    cellSelection.clear()
    setSelectedIds((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id); else next.add(id)
      return next
    })
  }
  const selectColumn = (field: string) => { headerSelection.clear(); cellSelection.selectColumn(field) }
  const selectAllRows = () => { cellSelection.clear(); void headerSelection.cycle() }
  const activeDraft = editing.active ? editing.drafts[editing.active] : undefined
  const focusedCell = activeDraft && records.some((record) => record.id === activeDraft.record.id) && visibleColumnIds.includes(activeDraft.field) ? activeDraft : undefined
  const frozenColumns = workspaceFrozenColumnLefts(visibleColumns.map((field) => field.id), (id) => columnWidths.widthOf(id, productionFieldById.get(id)?.width ?? 128), orderedFrozenFieldIds)
  const contextMenu = useOperationSettings().workspaceActionMode === 'context-menu'
  const actionColumnWidth = contextMenu ? 0 : PRODUCTION_ACTION_COLUMN_WIDTH
  const tableMinWidth = 96 + actionColumnWidth + visibleColumns.reduce((sum, field) => sum + columnWidths.widthOf(field.id, field.width ?? 128), 0)
  const queryFields = useMemo(() => [...availableFields.filter(({ id }) => !isProductionTimelinessColumn(id)), productionOrderStatusFilterField], [availableFields])
  const filterMetaById = useMemo(
    () => mergeWorkspaceFilterMeta(queryFields, data?.columnFilterFields ?? [], (field) => records.map((record) => productionFieldValue(field, record))),
    [queryFields, data?.columnFilterFields, records],
  )
  const productionFilterFields = useMemo(
    () => queryFields.map((field) => ({
      field: field.id,
      label: field.id === 'status' ? '流程状态' : field.id === 'orderStatus' ? '下单状态' : field.label,
    })),
    [queryFields],
  )
  const renderProductionHeaderFilter = (field: typeof visibleColumns[number]): WorkspaceHeaderFilterConfig | undefined => {
    if (isProductionTimelinessColumn(field.id)) return undefined
    const selectedFilter = filters.find((item) => item.field === field.id)
    const statusSort = field.id === 'status'
      ? sorts.find((rule) => rule.field === 'status' || rule.field === 'orderStatus')
      : undefined
    const selectedSort = sorts.find((rule) => rule.field === field.id)
    return {
      meta: filterMetaById.get(field.id),
      selectedFilter: selectedFilter ?? (statusSort ? filters.find((item) => item.field === statusSort.field) : undefined),
      sortField: statusSort ? field.id : selectedSort?.field ?? '',
      sortDirection: statusSort?.direction ?? selectedSort?.direction,
      onFilter: (next) => setFilters((current) => applyWorkspaceHeaderFilter(current, field.id, next)),
      onSort: (direction) => setSorts((current) => applyWorkspaceHeaderSort(current, field.id, direction)),
      ...(field.id === 'status' ? {
        renderMenu: (args) => <WorkspaceStatusFilterMenu
          workflowField="status"
          filters={filters}
          sortField={statusSort?.field ?? ''}
          sortDirection={statusSort?.direction}
          fieldMeta={filterMetaById}
          style={args.style}
          workflowValueLabel={productionStatusDisplayLabel}
          onFilter={(targetField, next) => setFilters((current) => applyWorkspaceHeaderFilter(current, targetField, next))}
          onSort={(targetField, direction) => setSorts((current) => applyWorkspaceHeaderSort(current, targetField, direction))}
          onClose={args.onClose}
        />,
      } : {}),
    }
  }
  const reorder = (source: string, target: string, after: boolean) => {
    const next = reorderProductionListColumns(columnOrder, frozenFieldIds, source, target, after)
    if (next.order === columnOrder) return
    setColumnOrder(next.order)
    setFrozenFieldIds(next.frozen)
  }
  const toggleColumn = (id: string) => { if (id === 'status') return; setVisibleFieldIds((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]) }
  const toggleFrozenField = (id: string) => { if (id === 'status') return; setFrozenFieldIds((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]) }
  return (
    <div ref={commentAnchorRef} className={`${listLayout.root ?? ''} production-workbench production-comment-list-space`} style={{ '--production-comment-width': commentsCollapsed ? '0px' : `${PRODUCTION_LIST_COMMENT_WIDTH}px` } as CSSProperties}>
      <div data-production-onboarding="status">
        <ProductionStatusFilters testScope={testScope.tab(data?.testTotal, transition.request)} countsUnavailable={!records.length && (loading || Boolean(error))} summary={summary} categories={listQuery.hasCurrentResult ? data?.categories : undefined} view={view} category={category} roleCodes={roleCodes} personalSelectedId={activePersonalViewId} onPersonalSelected={selectPublicView} onRequestChange={transition.request} personalSlot={<ProductionPersonalViews unionId={currentUnionId} roleCodes={roleCodes} current={savedViewState} hasUnsaved={editing.hasUnsaved} selectedId={activePersonalViewId} onApply={applySavedView} onRequestChange={transition.request} onPublicSelect={selectPublicView} onActiveChange={setActivePersonalViewId} shouldApplyDefault={shouldApplyDefaultPersonalView} />} onChange={(value) => { setView(value); setPage(1) }} onCategoryChange={(value) => { setCategory(value); setPage(1) }} action={commentsCollapsed ? <button type="button" aria-label="展开评论区" aria-expanded="false" title="展开评论区" onClick={comments.toggle} className="grid size-9 place-items-center rounded-control text-brand hover:bg-brand-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2"><MessageSquareText size={18} aria-hidden="true" /></button> : undefined} />
      </div>
      <section className={listLayout.section}>
        <ProductionNotificationNotice query={query} loading={loading} error={error} total={total} archivedCount={view === 'all' && !category ? summary.void : 0} onOpenArchived={() => transition.request(() => { setView('void'); setPage(1); setSelectedIds(new Set()); setActivePersonalViewId(null) })} />
        <div className="production-workbench-controls shrink-0">
          <WorkspaceToolbar
            workspace="production" recordScope={scope}
            showRowHeight={false}
            placeholder="搜索 SKU、马帮单号、单据编号、生产要求、人员或备注；多个关键词用空格分隔"
            query={query}
            searchScope={effectiveSearchScope}
            searchScopeOptions={workspaceSearchScopeOptions('production', { canSeeSupplier: canSearchSupplier })}
            onSearchScopeChange={(nextScope) => {
              setSearchScope(nextScope)
              if (query.trim()) setPage(1)
            }}
            commitSearchOnBlur
            onboardingTarget="search"
            onQueryChange={(value) => { setQuery(value); setPage(1) }}
            leading={<ProductionFilterSortControl
              compact
              scope={{ view, category, query, searchScope: effectiveSearchScope }}
              onScopeChange={(next) => { setView(next.view); setCategory(next.category); setQuery(next.query); if (next.searchScope !== undefined) setSearchScope(next.searchScope); setPage(1) }}
              fields={productionFilterFields}
              filters={filters}
              filterLogic={filterLogic}
              sorts={sorts}
              filterMeta={filterMetaById}
              onApply={(nextFilters, nextLogic, nextSorts) => { setFilters(nextFilters); setFilterLogic(nextLogic); setSorts(nextSorts) }}
            />}
            action={<div data-production-onboarding="fields" className="production-field-controls flex items-center gap-2"><WorkspaceFieldControls lockedFieldIds={['status']} fieldClassName={productionColumnHeaderClassName} fields={availableFields} columnOrder={availableColumnOrder} visibleFieldIds={visibleFieldIds} frozenFieldIds={frozenFieldIds} onToggle={toggleColumn} onToggleFrozen={toggleFrozenField} onLocate={locateColumn} onReorder={reorder} onReset={() => { setColumnOrder(defaultProductionColumnOrder); setVisibleFieldIds(defaultProductionVisibleFields); setFrozenFieldIds([...defaultProductionFrozenFieldIds]); columnWidths.reset() }} /></div>}
            help={<><ProductionProcessGuide /><ProductionOnboarding unionId={currentUnionId} ready={Boolean(data) && !loading} /></>}
          />
          {(() => {
            const actionBlocked = loading || editing.batchSaving || editing.saving > 0
            const canReturnContract = roleCodes.some(role => role === 'order_follower' || role === 'super_admin')
            const onWorkflowSaved = async () => { setCommentsRefreshKey(value => value + 1); await reload() }
            const onRequestOpen = (run: () => void) => transition.request(run, 'action')
            const listOrder = { sorts, personalView: activePersonalViewId !== null }
            return <ProductionBatchSubmitFlow supplierPreflightDefault={view === 'supplier'} onUnselectIds={removeSelection}
              resubmissionAttempts={resubmissionAttempts.current} onRequestOpen={onRequestOpen} onSaved={onWorkflowSaved}>
              {submission => <WorkspaceBatchBar label="生产单操作" selectedIds={selectedIds}
              end={showManualCreate ? <WorkspaceActionButton variant="primary" icon={Plus} disabled={loading} onClick={() => setCreateOpen(true)}>新建生产单</WorkspaceActionButton> : undefined}
              persistent={<ProductionDraftBar editing={editing} />} selection={<WorkspaceSelectionStatus snapshot={headerSelection.snapshot} onClear={headerSelection.clear} />}>
              {({ ids, rowId, singleRowTarget }) => {
                const row = rowId ? records.find(record => record.id === rowId) : undefined
                const singleRecord = singleRowTarget
                const canRunBatchWorkflow = (action: string) => data?.permissions?.actions.includes(action) || records.some(record => record.actions?.includes(action))
                const rowAction = (task: ProductionRowTask, label: string, icon: LucideIcon, danger = false) => row && <WorkspaceActionButton
                  icon={icon} variant={danger ? 'danger' : undefined} disabled={actionBlocked} onClick={() => openRowAction(row, task)}>{label}</WorkspaceActionButton>
                const workflowAction = (action: string, label: string, rowLabel: string, icon: LucideIcon, onSubmitted?: (id: string) => void) => {
                  if (singleRecord) {
                    const task = row && findProductionRowTask(row, action)
                    return task ? rowAction(task, rowLabel, icon, action === 'confirm_void') : null
                  }
                  return canRunBatchWorkflow(action) ? <ProductionSelectedActionButton action={action} label={label} icon={icon} selectedIds={ids} disabled={actionBlocked}
                    onRequestOpen={onRequestOpen} onSaved={onWorkflowSaved} onSubmitted={onSubmitted} /> : null
                }
                const submitTask = row && productionRowActions(row).submit
                const resubmitTask = row && findProductionRowTask(row, 'resubmit')
                const submitBatch = (mode: 'submit' | 'resubmit') => <ProductionBatchSubmitButton mode={mode} selectedIds={ids} singleRecord={singleRecord}
                  disabled={actionBlocked || submission.busy} checking={mode === 'submit' && submission.preflightBusy} onOpen={submission.open} />
                const submitCurrentStep = singleRecord ? submitTask ? submitBatch('submit') : null : submitBatch('submit')
                const resubmit = singleRecord ? resubmitTask ? submitBatch('resubmit') : null : submitBatch('resubmit')
                const requestClose = workflowAction('request_close', '申请生产单结单', '申请本单结单', CheckCircle2)
                const returnToSales = workflowAction('return_to_step', productionReturnLabels.reassignFollower, productionReturnLabels.reassignFollower, RotateCw)
                const withdrawSupplier = workflowAction('withdraw_submission', productionReturnLabels.reconfirmSupplier, productionReturnLabels.reconfirmSupplier, RotateCw)
                const voidTask = row && findProductionRowTask(row, 'void')
                const voidOrder = singleRecord
                  ? row && voidTask && rowAction(voidTask, isProductionPreSupplierDirectVoid(row) ? '直接作废本单' : '作废本单', Ban, true)
                  : canRunBatchWorkflow('void') && <ProductionBatchVoidButton selectedIds={ids} disabled={actionBlocked} onRequestOpen={onRequestOpen}
                    onSaved={async (archivedIds) => { removeSelection(archivedIds); await onWorkflowSaved() }} />
                const confirmVoid = workflowAction('confirm_void', '确认作废生产单', '确认作废本单', CheckCircle2, id => removeSelection([id]))
                const requestPause = workflowAction('request_pause', '申请暂停生产', '申请暂停本单生产', PauseCircle)
                const requestResume = workflowAction('request_resume', '申请启用生产', '申请启用本单生产', Send)
                const blockedTargets = actionBlocked || !ids.size || ids.size > 100

                return <WorkspaceOperationDropdowns groups={{
                  submit: submitCurrentStep || resubmit || requestClose ? <>{submitCurrentStep}{resubmit}{requestClose}</> : null,
                  export: <>
                    <ProductionCustomExportButton ready={Boolean(data)} selectedIds={ids} singleRecord={singleRecord} visibleFieldIds={visibleColumnIds}
                      canSeeSupplier={canSeeSupplier} canSeeConfirmedLaborFee={canSeeConfirmedLaborFee} listOrder={listOrder} />
                    {canSeeSupplier && canExportProductionInventory(roleCodes) && <ProductionInventoryExportButton selectedIds={ids} singleRecord={singleRecord} listOrder={listOrder} />}
                  </>,
                  copy: showManualCreate && roleCodes.includes('sales') && currentUnionId ? <WorkspaceActionButton icon={Copy} disabled={blockedTargets}
                    title={singleRecord ? '沿用本单资料新建生产单' : '复制全部已勾选且归属本人的生产单，最多 100 条'}
                    onClick={() => { const targets = [...ids]; onRequestOpen(() => setCopyIds(targets)) }}>{singleRecord ? '复制本生产单' : '复制已选生产单'}</WorkspaceActionButton> : null,
                  sendBack: canUpdateLabor || canReturnContract || returnToSales || withdrawSupplier ? <>
                    {canUpdateLabor && <WorkspaceActionButton data-production-preserve-rows icon={RefreshCw} disabled={blockedTargets}
                      title={singleRecord ? '由本单报价员重新核算工费' : '一次最多选择 100 条本人跟单的生产单，由各单的报价员重新核算工费'}
                      onClick={() => openUpdateLabor([...ids])}>{productionReturnLabels.recalculateLabor}</WorkspaceActionButton>}
                    {canReturnContract && <ProductionContractReturn selectedIds={ids} currentRecord={singleRowTarget ? row : undefined} disabled={actionBlocked || (singleRowTarget && !row)}
                      onRequestOpen={onRequestOpen} onSaved={async targets => { removeSelection(targets); await onWorkflowSaved() }} />}
                    {returnToSales}{withdrawSupplier}
                  </> : null,
                  void: voidOrder || confirmVoid ? <>{voidOrder}{confirmVoid}</> : null,
                  other: requestPause || requestResume ? <>{requestPause}{requestResume}</> : null,
                }} />
              }}
              </WorkspaceBatchBar>}
            </ProductionBatchSubmitFlow>
          })()}
          <ProductionTableSaveStatus editing={editing} fill={fill} onLocate={issueNavigation.locate} />
          {issueNavigation.message && <p role="status" className="mt-2 text-xs text-brand">{issueNavigation.message}</p>}
          <ProductionPasteFeedback state={cellSelection.paste} />
          <ProductionCellClearFeedback state={cellSelection.clearing} />
          {rowHeights.saving.size > 0 && <p role="status" className="mt-2 text-xs text-brand">正在保存行高…</p>}
          {rowHeights.error && <p role="alert" className="mt-2 text-xs text-danger">{rowHeights.error}</p>}
          {tableChoices.error && <div role="alert" className="mt-2 text-xs text-danger">{tableChoices.error}<button type="button" className="ml-2 underline" onClick={tableChoices.retry}>重新加载选项</button></div>}
          {!activePersonalViewId && <ProductionPublicColumnsStatus preference={columns.preference} onRetry={columns.retry} />}
          {error && <div role="alert" className="mt-3 flex items-center justify-between gap-3 text-sm text-danger"><span>{workspaceRefreshMessage(error, records.length > 0)}</span><UiButton size="sm" onClick={() => void reload()}>重试</UiButton></div>}
        </div>
        <div className={`mt-2 ${listLayout.tableCard}`}>
          <WorkspaceTableScroller scrollerRef={tableRef} pageVerticalScroll={listPageVerticalScroll} onScroll={onTableScroll}>
            <table data-production-custom-frozen={hasCustomFrozenFieldSelection || undefined} className="production-workspace-table w-full table-fixed text-sm" style={{ width: tableMinWidth, minWidth: tableMinWidth }} onFocusCapture={(event) => { if (event.target instanceof HTMLTableCellElement) event.target.querySelector<HTMLElement>('[data-production-input-sink]')?.focus({ preventScroll: true }) }} onCopy={cellSelection.onCopy} onPaste={cellSelection.onPaste} onKeyDownCapture={cellSelection.onKeyDownCapture} onClickCapture={(event) => { if (event.currentTarget.contains(event.target as Node)) cellSelection.onClickCapture(event) }} onDoubleClick={cellSelection.onDoubleClick} onCompositionStartCapture={cellSelection.onCompositionStartCapture}>
              <colgroup>
                <col style={{ width: 44 }} />
                <col style={{ width: 52 }} />
                {visibleColumns.map((field) => <col key={field.id} style={{ width: columnWidths.widthOf(field.id, field.width ?? 128) }} />)}
                {!contextMenu && <col style={{ width: actionColumnWidth }} />}
              </colgroup>
              <WorkspaceRecordTableHead fieldHeaderClassName={productionColumnHeaderClassName} columnAlignment={() => 'center'} wrapFieldLabels renderFieldLabel={(field) => <ProductionColumnHelpTooltip field={field} records={records} access={editAccess} wrap />} fields={visibleColumns} renderHeaderFilter={renderProductionHeaderFilter} onSelectColumn={selectColumn} focusedField={focusedCell?.field} checkbox={<WorkspaceSelectAllCheckbox snapshot={headerSelection.snapshot} noun="生产单" disabled={loading || !records.length} workspace="production" checkboxName="选择当前生产单" onToggle={selectAllRows} />} frozenColumns={frozenColumns} renderColumnResize={(field) => <ProductionColumnResizeHandle field={field.id} label={field.label} width={columnWidths.widthOf(field.id, field.width ?? 128)} onChange={columnWidths.change} onReset={columnWidths.reset} />} showActions />
              <SearchHighlightProvider query={query} scope={effectiveSearchScope} module="production">
              <ProductionTableBody drag={headerSelection.drag} records={records} visibleColumns={visibleColumns} editAccess={editAccess} rowHeights={rowHeights} cellSelection={cellSelection} editing={editing} fill={fill} frozenColumns={frozenColumns} selectedIds={selectedIds} focusedRow={focusedCell?.record.id} focusedField={focusedCell?.field} page={page} pageSize={pageSize} selectOnlyFromCheckboxColumn={selectOnlyFromCheckboxColumn} selectCommentRecord={selectCommentRecord} toggleOne={toggleOne}
                generatingSkuIds={generatingSkuIds} onGenerateSku={generateSku}
                onAction={openRowAction} />
              </SearchHighlightProvider>
            </table>
            {!records.length && !error && <p className="px-4 py-14 text-center text-sm text-muted">{loading ? <LoadingStatus>正在加载生产单...</LoadingStatus> : '当前没有符合条件的生产单。'}</p>}
          </WorkspaceTableScroller>
          <WorkspacePagination page={page} pageSize={pageSize} total={total} loading={loading} error={error} unavailable={!listQuery.hasCurrentResult} disabled={!listQuery.hasCurrentResult} onPageChange={setPage} onPageSizeChange={(next) => { setPageSize(next); setPage(1) }} />
        </div>
      </section>
      {transition.dialog}
      {leaveWarning && <UnsavedChangesDialog warning={leaveWarning} busy={editing.batchSaving || editing.saving > 0} />}
      {actionRecord && <Suspense fallback={<div role="status" className="fixed bottom-5 right-5 z-50 rounded-lg border bg-white p-4 shadow-lg">正在加载办理弹窗…</div>}><ProductionListActionDialog record={actionRecord.record} task={actionRecord.task} onClose={() => setActionRecord(null)} onSubmitted={() => {
        const { record, task } = actionRecord
        if (task.action === 'confirm_void' || (task.action === 'void' && isProductionPreSupplierDirectVoid(record))) {
          removeSelection([record.id])
        }
      }} onSaved={async () => { setCommentsRefreshKey((value) => value + 1); await reload() }} /></Suspense>}
      {updateLaborIds && canUpdateLabor && <ProductionUpdateLaborDialog ids={updateLaborIds} onCancel={() => setUpdateLaborIds(null)} onSaved={() => {
        setUpdateLaborIds(null)
        setSelectedIds(current => new Set([...current].filter(id => !updateLaborIds.includes(id))))
        setCommentsRefreshKey(value => value + 1)
        notify('success', `已退回 ${updateLaborIds.length} 条，等待报价员重新核算。`)
        void reload()
      }} />}
      {copyIds && <ProductionCopyDialog ids={copyIds} roles={roleCodes} unionId={currentUnionId} onClose={() => setCopyIds(null)} onCreated={() => { setCopyIds(null); setSelectedIds(current => new Set([...current].filter(id => !copyIds.includes(id)))); void reload() }} />}
      {createOpen && <ProductionManualDialog roleCodes={roleCodes} currentUnionId={currentUnionId} authorizedRoles={data?.permissions?.creationRoles} onClose={() => setCreateOpen(false)} onCreated={() => { setCreateOpen(false); void reload() }} />}
      {!commentsCollapsed && <ProductionListCommentDrawer anchorRef={commentAnchorRef} record={commentRecord} canEdit={roleCodes.some((role) => ['sales', 'super_admin', 'order_follower', 'design_dev', 'quoter'].includes(role))} refreshKey={commentsRefreshKey} onToggleCollapsed={comments.toggle} />}
    </div>
  )
}

export function ProductionWorkspace(props: ProductionWorkspaceProps) {
  const mobile = typeof navigator !== 'undefined' && isMobileProductionClient(navigator.userAgent, navigator.platform, navigator.maxTouchPoints)
  if (mobile) return <ProductionMobileMediaTasks canViewTestRecords={props.canViewTestRecords} />
  return <WorkspaceActionMenu><DesktopProductionWorkspace {...props} /></WorkspaceActionMenu>
}
