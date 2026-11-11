import { ProductionCopyDialog } from './ProductionCopyDialog'
import { canCopyProduction } from './productionCopy'
import { ProductionDraftBar } from './ProductionDraftBar'
import { useProductionDraftTransition } from './useProductionDraftTransition'
import { ProductionPersonalViews } from './ProductionPersonalViews'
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
import { productionTableUploadSlot } from './productionTableFieldPolicy'
import { productionCellEditor } from './productionTableEditing'
import { useOperationNotify } from './OperationCenter'
import { useProductionTableChoices } from './useProductionTableChoices'
import { LoadingStatus } from './LoadingStatus'
import { ProductionRowActions, PRODUCTION_ACTION_COLUMN_WIDTH } from './ProductionRowActions'
import type { ProductionRowTask } from './productionRowAction'
import { ProductionInventoryExportButton } from './ProductionInventoryExportButton'
import { ProductionCustomExportButton } from './ProductionCustomExportButton'
import { ProductionEditableCell, ProductionTableSaveStatus } from './ProductionEditableCell'
import { useProductionTableEditing } from './useProductionTableEditing'
import { ProductionOnboarding } from './ProductionOnboarding'
import { ProductionPasteFeedback } from './ProductionPasteFeedback'
import { ProductionCellClearFeedback } from './ProductionCellClearFeedback'
import { useProductionTableFill } from './useProductionTableFill'
import { useProductionCellSelection } from './productionCellSelection'
import { useProductionSelectionDismissal } from './useProductionSelectionDismissal'
import { canExportProductionInventory } from '../../shared/production-inventory-export'
import { canUseProductionCustomExport } from '../../shared/production-custom-export'
import { WorkspaceSelectAllCheckbox, WorkspaceSelectionStatus, useWorkspaceHeaderSelection } from './WorkspaceSelectAllCheckbox'
import { workspaceListIdsUrl } from './workspaceListSelection'
import type { ProductionAttachmentCellEdit } from './ProductionListAttachments'
import { productionCell } from './ProductionListCell'
import { useProductionComments } from './useProductionComments'
import { canSeeProductionConfirmedLaborFee, productionListFieldVisible } from '../../shared/production-list-fields'
import { isMobileProductionClient } from '../../shared/production-media'
import { WorkspaceRecordTableHead } from './WorkspaceRecordTableHead'
import { ProductionColumnHelpTooltip } from './ProductionColumnHelpTooltip'
import { productionColumnHeaderClassName } from './productionColumnOwnership'
import { workspaceRefreshMessage } from './workspaceRefreshMessage'
import { pinWorkspaceFrozenColumns, workspaceFrozenColumnLefts, workspaceStickyClass, workspaceStickyStyle, workspaceStickyTone } from './workspaceStickyColumns'
import { useWorkspaceListRequest } from './useWorkspaceListRequest'
import { createPortal } from 'react-dom'
import { lazy, Suspense, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { useLocation } from 'react-router'
import { MessageSquareText, Plus } from 'lucide-react'
import { useListPageVerticalScroll, useSelectOnlyFromCheckboxColumn } from './operationSettings'
import { workspaceListTextLineCount } from './workspaceListDensity'
import { useProductionRowHeights } from './useProductionRowHeights'
import { ProductionRowHeightResizeHandle } from './ProductionRowHeightResizeHandle'
import { ProductionStatusFilters } from './ProductionStatusFilters'
import { UiButton } from './UiButton'
import { ProductionManualDialog } from './ProductionManualDialog'
import { ProductionColumnFilterMenu } from './ProductionColumnFilterMenu'
import { ProductionListCommentDrawer, PRODUCTION_LIST_COMMENT_WIDTH } from './ProductionListCommentDrawer'
import { columnFilterValueLabel } from './QuoteListColumnFilter'
import { isProductionView, productionStatusDisplayLabel } from '../../shared/production-order-workflow'
import { isProductionCategory } from '../../shared/production-workspace-views'
import {
  applyWorkspaceColumnFilter,
  columnFilterMenuStyle,
  mergeWorkspaceFilterMeta,
  WorkspaceAppliedFilters,
  WorkspaceBatchBar,
  WorkspaceFieldControls,
  WorkspacePagination,
  WorkspaceToolbar,
  workspaceListSearchParams,
  type WorkspaceColumnFilter,
  type WorkspaceSort,
} from './WorkspaceListControls'
import {
  emptyWorkspaceListView,
  focusAdjacentWorkspaceRow,
  handleWorkspaceRowClick,
  handleWorkspaceRowKeyDown,
  handleWorkspaceSelectCellClick,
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
  productionFieldValue,
  normalizeProductionColumnFilters,
  productionAvailableFields,
  productionLeftAlignedFields,
  type ProductionListRecord,
  type ProductionListResponse,
} from './productionWorkspaceTypes'
import type { ProductionView } from '../../shared/production-order-workflow'
import type { ProductionCategory } from '../../shared/production-workspace-views'

const ProductionListActionDialog = lazy(() => import('./ProductionListActionDialog'))
const ProductionMobileMediaTasks = lazy(() => import('./ProductionMobileMediaTasks').then((module) => ({ default: module.ProductionMobileMediaTasks })))

type ProductionWorkspaceProps = {
  canCreateManual: boolean
  roleCodes?: string[]
  currentUnionId?: string | null
}

function DesktopProductionWorkspace({
  roleCodes = ['sales'], currentUnionId, canCreateManual,
}: ProductionWorkspaceProps) {
  const location = useLocation()
  const notify = useOperationNotify()
  const commentAnchorRef = useRef<HTMLDivElement>(null)
  const listPageVerticalScroll = useListPageVerticalScroll()
  const selectOnlyFromCheckboxColumn = useSelectOnlyFromCheckboxColumn()
  const listLayout = workspaceListFillClasses(listPageVerticalScroll)
  const [initialListView] = useState(() => resolveWorkspaceListView('production', location.search, emptyWorkspaceListView({ status: 'all' })))
  const [view, setView] = useState<ProductionView>(() => initialListView.status === 'done' ? 'inbound' : isProductionView(initialListView.status) ? initialListView.status : 'all')
  const [category, setCategory] = useState<ProductionCategory | ''>(() => isProductionCategory(initialListView.category ?? '') ? initialListView.category as ProductionCategory : '')
  const [query, setQuery] = useState(initialListView.query)
  const [page, setPage] = useState(initialListView.page)
  const [pageSize, setPageSize] = useState(initialListView.pageSize)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set(initialListView.selectedIds))
  const [activePersonalViewId, setActivePersonalViewId] = useState<string | null>(null)
  const [data, setData] = useState<ProductionListResponse | null>(null)
  const rowHeights = useProductionRowHeights((id, rowHeight) => {
    setData((current) => current ? { ...current, records: current.records.map((record) => record.id === id ? { ...record, rowHeight } : record) } : current)
    void reload()
  })
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [createOpen, setCreateOpen] = useState(false)
  const [copyId, setCopyId] = useState<string | null>(null)
  const [commentsRefreshKey, setCommentsRefreshKey] = useState(0)
  const columns = useProductionViewColumns(currentUnionId, activePersonalViewId !== null)
  const { order: columnOrder, setOrder: setColumnOrder, visible: visibleFieldIds, setVisible: setVisibleFieldIds, frozen: frozenFieldIds, setFrozen: setFrozenFieldIds, columnWidths } = columns
  const [storedFilters, setFilters] = useState<WorkspaceColumnFilter[]>(initialListView.filters)
  const [storedSort, setSort] = useState<WorkspaceSort | null>(initialListView.sort)
  const [openMenu, setOpenMenu] = useState<{ field: string; rect: DOMRect } | null>(null)
  const canSeeSupplier = data?.permissions?.canSeeSupplier === true
  const canUseSameOwnerFields = data?.permissions?.canUseSameOwnerFields === true
  const canSeeConfirmedLaborFee = canSeeSupplier && canSeeProductionConfirmedLaborFee(roleCodes)
  const availableFields = useMemo(() => productionAvailableFields(canSeeSupplier, canSeeConfirmedLaborFee, canUseSameOwnerFields), [canSeeSupplier, canSeeConfirmedLaborFee, canUseSameOwnerFields])
  const availableFieldIds = new Set(availableFields.map((field) => field.id))
  const availableColumnOrder = pinWorkspaceFrozenColumns(columnOrder.filter((id) => availableFieldIds.has(id)), frozenFieldIds)
  const filters = useMemo(() => normalizeProductionColumnFilters(storedFilters.filter((filter) => filter.field === 'supplier' && canUseSameOwnerFields || productionListFieldVisible(filter.field, canSeeSupplier, canSeeConfirmedLaborFee))), [storedFilters, canSeeSupplier, canSeeConfirmedLaborFee, canUseSameOwnerFields])
  const sort = storedSort && (storedSort.field === 'cadResult' || !(storedSort.field === 'supplier' && canUseSameOwnerFields || productionListFieldVisible(storedSort.field, canSeeSupplier, canSeeConfirmedLaborFee))) ? null : storedSort

  const { tableRef, onTableScroll } = useWorkspaceListViewPersistence(
    'production',
    { page, pageSize, query, status: view, category, filters, sort, selectedIds: [...selectedIds] },
    { scrollLeft: initialListView.scrollLeft, scrollTop: initialListView.scrollTop },
    !loading,
    listPageVerticalScroll,
  )

  const resetListPage = useMemo(() => () => { setPage(1) }, [])
  useResetPageWhenFiltersChange({ query, status: `${view}:${category}`, filters, sort, pageSize }, resetListPage)

  const listParams = workspaceListSearchParams({ page, pageSize, query, status: view, filters, sort })
  listParams.set('view', view)
  if (category) listParams.set('category', category)
  const reload = useWorkspaceListRequest<ProductionListResponse>({
    supplierRosterUpdates: true,
    url: `/api/production-workspace?${listParams}`, onData: setData, setLoading, setError,
    errorMessage: '生产单列表加载失败，请稍后重试。',
  })

  const records = useMemo(() => data?.records ?? [], [data])
  const comments = useProductionComments(currentUnionId, records)
  const { record: commentRecord, collapsed: commentsCollapsed, select: selectCommentRecord } = comments
  const editing = useProductionTableEditing(reload, records)
  const transition = useProductionDraftTransition(editing)
  const leaveWarning = useUnsavedChangesWarning(editing.hasUnsaved)
  const [actionRecord, setActionRecord] = useState<{ record: ProductionListRecord; task: ProductionRowTask } | null>(null)
  const baseEditAccess = { permissions: data?.permissions, roleCodes, unionId: currentUnionId }
  const tableChoices = useProductionTableChoices(baseEditAccess)
  const editAccess = { ...baseEditAccess, choices: tableChoices.choices }
  useProductionAttachmentPaste(tableRef, records, editAccess, editing.attachments, editing.batchSaving || editing.saving > 0)
  const fill = useProductionTableFill(records, editAccess, editing, tableRef)
  const summary = data?.summary ?? { all: 0, todo: 0, assign: 0, cad_submit: 0, cad: 0, supplier: 0, sample: 0, follow: 0, done: 0, inbound: 0, returned: 0, void: 0 }
  const showManualCreate = data?.permissions?.createManual ?? (data ? canCreateManual : false)
  const total = data?.total ?? 0
  const pageIds = useMemo(() => records.map((record) => record.id), [records])
  const headerSelection = useWorkspaceHeaderSelection({
    pageIds, selectedIds, total, idsUrl: workspaceListIdsUrl(`/api/production-workspace?${listParams}`),
    setSelectedIds, onError: setError,
  })
  const visibleColumnIds = availableColumnOrder.filter((id) => visibleFieldIds.includes(id))
  const navigationRecordIds = useMemo(() => records.map((record) => record.id), [records])
  const locateColumn = useProductionColumnNavigation(tableRef, visibleColumnIds, (id) => setVisibleFieldIds((current) => current.includes(id) ? current : [...current, id]), navigationRecordIds)
  const issueNavigation = useProductionIssueNavigation({ records, loading, error, allowedFields: availableFields.map((field) => field.id), locate: locateColumn, search: (id) => { setQuery(id); setView('all'); setCategory(''); setFilters([]); setSort(null); setPage(1) } })
  const savedViewState: ProductionViewState = { order: columnOrder, visible: visibleFieldIds, frozen: frozenFieldIds, widths: columnWidths.widths, query, status: view, category, filters, sort, pageSize }
  const applySavedView = (next: ProductionViewState) => {
    columns.applyPersonal(next)
    setQuery(next.query); setView(next.status); setCategory(next.category); setFilters(next.filters); setSort(next.sort); setPageSize(next.pageSize); setPage(1); setSelectedIds(new Set())
  }
  const selectPublicView = () => { setActivePersonalViewId(null); setQuery(''); setFilters([]); setSort(null); setPage(1); setSelectedIds(new Set()) }
  const orderedFrozenFieldIds = frozenFieldIds.filter((id) => availableFieldIds.has(id))
  const hasCustomFrozenFieldSelection = frozenFieldIds.length !== defaultProductionFrozenFieldIds.length || defaultProductionFrozenFieldIds.some((id) => !frozenFieldIds.includes(id))
  const visibleColumns = pinWorkspaceFrozenColumns(visibleColumnIds, orderedFrozenFieldIds).map((id) => productionFieldById.get(id)!).filter(Boolean)
  const cellSelection = useProductionCellSelection(records, visibleColumns.map((field) => field.id), { ids: selectedIds, clear: headerSelection.clear }, { access: editAccess, editing, notify })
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
  const tableMinWidth = 96 + columnWidths.widthOf('__actions', PRODUCTION_ACTION_COLUMN_WIDTH) + visibleColumns.reduce((sum, field) => sum + columnWidths.widthOf(field.id, field.width ?? 128), 0)
  const filterMetaById = useMemo(
    () => mergeWorkspaceFilterMeta(availableFields, data?.columnFilterFields ?? [], (field) => records.map((record) => productionFieldValue(field, record))),
    [availableFields, data?.columnFilterFields, records],
  )
  const reorder = (source: string, target: string, after: boolean) => {
    const next = reorderProductionListColumns(columnOrder, frozenFieldIds, source, target, after)
    if (next.order === columnOrder) return
    setColumnOrder(next.order)
    setFrozenFieldIds(next.frozen)
  }
  const toggleColumn = (id: string) => setVisibleFieldIds((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id])
  const toggleFrozenField = (id: string) => setFrozenFieldIds((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id])
  const openFilter = (event: React.MouseEvent<HTMLButtonElement>, field: string) => {
    setOpenMenu({ field, rect: event.currentTarget.getBoundingClientRect() })
  }
  useEffect(() => {
    if (!openMenu) return
    const close = (event: PointerEvent) => {
      if (event.target instanceof Element && event.target.closest('[data-quote-column-filter-menu], [data-quote-column-filter-trigger]')) return
      setOpenMenu(null)
    }
    document.addEventListener('pointerdown', close, true)
    return () => document.removeEventListener('pointerdown', close, true)
  }, [openMenu])

  const menuStyle = openMenu ? columnFilterMenuStyle(openMenu.rect) : null
  return (
    <div ref={commentAnchorRef} className={`${listLayout.root ?? ''} production-workbench production-comment-list-space`} style={{ '--production-comment-width': commentsCollapsed ? '0px' : `${PRODUCTION_LIST_COMMENT_WIDTH}px` } as CSSProperties}>
      <div data-production-onboarding="status">
        <ProductionStatusFilters countsUnavailable={!records.length && (loading || Boolean(error))} summary={summary} categories={data?.categories} view={view} category={category} roleCodes={roleCodes} personalSelectedId={activePersonalViewId} onPersonalSelected={selectPublicView} onRequestChange={transition.request} personalSlot={<ProductionPersonalViews unionId={currentUnionId} roleCodes={roleCodes} current={savedViewState} hasUnsaved={editing.hasUnsaved} selectedId={activePersonalViewId} onApply={applySavedView} onRequestChange={transition.request} onPublicSelect={selectPublicView} onActiveChange={setActivePersonalViewId} shouldApplyDefault={new URLSearchParams(location.search).size === 0} />} onChange={(value) => { setView(value); setPage(1) }} onCategoryChange={(value) => { setCategory(value); setPage(1) }} action={commentsCollapsed ? <button type="button" aria-label="展开评论区" aria-expanded="false" title="展开评论区" onClick={comments.toggle} className="grid size-9 place-items-center rounded-control text-brand hover:bg-brand-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2"><MessageSquareText size={18} aria-hidden="true" /></button> : undefined} />
      </div>
      <section className={listLayout.section}>
        <div className="production-workbench-controls shrink-0">
          <WorkspaceToolbar
            showRowHeight={false}
            placeholder="搜索 SKU、记录 ID、业务生产要求或跟单生产要求；多个关键词用空格分隔"
            query={query}
            commitSearchOnBlur
            onboardingTarget="search"
            onQueryChange={(value) => { setQuery(value); setPage(1) }}
            status={view}
            onStatusChange={() => undefined}
            onReset={() => { setQuery(''); setFilters([]); setSort(null); setPage(1) }}
            action={<div data-production-onboarding="fields" className="flex items-center gap-2"><WorkspaceFieldControls fields={availableFields} columnOrder={availableColumnOrder} visibleFieldIds={visibleFieldIds} frozenFieldIds={frozenFieldIds} onToggle={toggleColumn} onToggleFrozen={toggleFrozenField} onLocate={locateColumn} onReorder={reorder} onReset={() => { setColumnOrder(defaultProductionColumnOrder); setVisibleFieldIds(defaultProductionVisibleFields); setFrozenFieldIds([...defaultProductionFrozenFieldIds]); columnWidths.reset() }} /></div>}
          />
          {(filters.length > 0 || sort) ? (
            <div className="mt-2">
              <WorkspaceAppliedFilters
                filters={filters}
                sort={sort}
                fieldLabel={(field) => productionFieldById.get(field)?.label ?? field}
                valueLabel={(filter) => columnFilterValueLabel(filter.field === 'status' ? { ...filter, values: filter.values.map((value) => productionStatusDisplayLabel(value)) } : filter, filterMetaById.get(filter.field)?.type)}
                onRemoveFilter={(field) => setFilters((current) => current.filter((item) => item.field !== field))}
                onClearSort={() => setSort(null)}
                onClearAll={() => { setFilters([]); setSort(null) }}
              />
            </div>
          ) : null}
          <WorkspaceBatchBar label="批量生产单操作" end={<div className="flex shrink-0 items-center gap-2 self-end md:self-auto"><ProductionOnboarding unionId={currentUnionId} ready={Boolean(data) && !loading} />{showManualCreate && <UiButton variant="primary" icon={Plus} className="shrink-0" onClick={() => setCreateOpen(true)}>新建生产单</UiButton>}</div>}>
            {canUseProductionCustomExport(roleCodes) && <div data-production-onboarding="custom-export"><ProductionCustomExportButton ready={Boolean(data)} selectedIds={selectedIds} selecting={headerSelection.busy} visibleFieldIds={visibleColumns.map((field) => field.id)} canSeeSupplier={canSeeSupplier} canSeeConfirmedLaborFee={canSeeConfirmedLaborFee} /></div>}
            {canSeeSupplier && canExportProductionInventory(roleCodes) && <ProductionInventoryExportButton selectedIds={selectedIds} selecting={headerSelection.busy} />}
            <WorkspaceSelectionStatus snapshot={headerSelection.snapshot} progress={headerSelection.progress} onClear={headerSelection.clear} />
          </WorkspaceBatchBar>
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
          <div ref={tableRef} data-page-vertical-scroll={listPageVerticalScroll ? 'true' : 'false'} onScroll={onTableScroll} className="min-h-0 flex-1 overflow-auto">
            <table data-production-custom-frozen={hasCustomFrozenFieldSelection || undefined} className="production-workspace-table w-full table-fixed text-[13px]" style={{ width: tableMinWidth, minWidth: tableMinWidth }} onFocusCapture={(event) => { if (event.target instanceof HTMLTableCellElement) event.target.querySelector<HTMLElement>('[data-production-input-sink]')?.focus({ preventScroll: true }) }} onCopy={cellSelection.onCopy} onPaste={cellSelection.onPaste} onKeyDownCapture={cellSelection.onKeyDownCapture} onClickCapture={cellSelection.onClickCapture} onDoubleClick={cellSelection.onDoubleClick} onCompositionStartCapture={cellSelection.onCompositionStartCapture}>
              <colgroup>
                <col style={{ width: 44 }} />
                <col style={{ width: 52 }} />
                {visibleColumns.map((field) => <col key={field.id} style={{ width: columnWidths.widthOf(field.id, field.width ?? 128) }} />)}
                <col style={{ width: columnWidths.widthOf('__actions', PRODUCTION_ACTION_COLUMN_WIDTH) }} />
              </colgroup>
              <WorkspaceRecordTableHead fieldHeaderClassName={productionColumnHeaderClassName} columnAlignment={() => 'center'} wrapFieldLabels renderFieldLabel={(field) => <ProductionColumnHelpTooltip field={field} records={records} access={editAccess} wrap />} fields={visibleColumns} onSelectColumn={selectColumn} focusedField={focusedCell?.field} checkbox={<WorkspaceSelectAllCheckbox snapshot={headerSelection.snapshot} noun="生产单" total={total} busy={headerSelection.busy} disabled={loading || !records.length} workspace="production" checkboxName="选择当前生产单" onToggle={selectAllRows} />} filters={filters} sort={sort} onOpenFilter={openFilter} frozenColumns={frozenColumns} renderColumnResize={(field) => <ProductionColumnResizeHandle field={field.id} label={field.label} width={columnWidths.widthOf(field.id, field.width ?? 128)} onChange={columnWidths.change} onReset={columnWidths.reset} />} actionsResizeHandle={<ProductionColumnResizeHandle field="__actions" label="操作" width={columnWidths.widthOf('__actions', PRODUCTION_ACTION_COLUMN_WIDTH)} onChange={columnWidths.change} onReset={columnWidths.reset} />} showActions />
              <tbody>
                {records.map((record, index) => {
                  const rowHeight = rowHeights.heightOf(record)
                  const editingText = activeDraft?.record.id === record.id && activeDraft.editor.kind === 'textarea'
                  const displayRowHeight = editingText ? Math.max(rowHeight, 168) : rowHeight
                  const selected = selectedIds.has(record.id)
                  const stickyTone = workspaceStickyTone({ selected })
                  return (
                    <tr
                      key={record.id}
                      data-production-record={record.id}
                      style={{ '--production-row-height': displayRowHeight + 'px', '--workspace-list-text-lines': workspaceListTextLineCount(displayRowHeight) } as CSSProperties}
                      data-production-focus-row={focusedCell?.record.id === record.id}
                      data-production-selected-row={selected || undefined}
                      tabIndex={0}
                      className={`group text-[#40525b] outline-none focus-visible:bg-[#eef8f5] ${selected ? 'bg-[#f0faf6] hover:bg-[#e8f6f0]' : 'hover:bg-[#f8fafb]'}`}
                      onClick={(event) => handleWorkspaceRowClick(event, { onOpen: () => selectCommentRecord(record.id), onToggle: () => { toggleOne(record.id); selectCommentRecord(record.id) } }, selectOnlyFromCheckboxColumn)}
                      onKeyDown={(event) => handleWorkspaceRowKeyDown(event, { onOpen: () => selectCommentRecord(record.id), onActivate: () => { toggleOne(record.id); selectCommentRecord(record.id) }, onMove: (direction) => focusAdjacentWorkspaceRow(event.currentTarget, direction) })}
                    >
                      <td style={workspaceStickyStyle(frozenColumns.lefts.get('__checkbox'))} className={`${workspaceStickyClass({ tone: stickyTone })}  px-2 text-center`} onClick={(event) => handleWorkspaceSelectCellClick(event, () => toggleOne(record.id))}>
                        <input type="checkbox" aria-label={`选择生产单 ${record.businessId || record.feishuRecordId || record.id}`} checked={selected} onChange={() => toggleOne(record.id)} onClick={(event) => event.stopPropagation()} className="size-4 accent-[#087f68]" />
                      </td>
                      <td style={workspaceStickyStyle(frozenColumns.lefts.get('__index'))} className={`${workspaceStickyClass({ last: frozenColumns.lastFrozenId === '__index', tone: stickyTone })}  px-2 text-center tabular-nums text-[#607078]`}>{(page - 1) * pageSize + index + 1}<ProductionRowHeightResizeHandle rowLabel={record.businessId || record.sku || record.id} height={rowHeight} disabled={rowHeights.saving.has(record.id)} onPreview={(height) => rowHeights.preview(record.id, height)} onCancel={() => rowHeights.cancel(record.id)} onCommit={(height) => { void rowHeights.save(record, height) }} /></td>
                      {visibleColumns.map((field) => {
                        const uploadSlot = productionTableUploadSlot(field.id, record, editAccess)
                        const pending = editing.attachments.drafts[record.id + ':' + field.id]
                        const attachmentEdit = uploadSlot ? {
                          removedFileTokens: new Set(pending?.removals.map((item) => item.fileToken) ?? []),
                          disabled: editing.batchSaving || editing.saving > 0,
                          onToggleRemoval: (file: import('./productionWorkspaceTypes').ProductionAttachment) => editing.attachments.toggleRemoval(record, field.id, field.label, uploadSlot, file),
                        } satisfies ProductionAttachmentCellEdit : undefined
                        return <td key={field.id} tabIndex={-1} data-production-field={field.id} data-production-active-cell={cellSelection.focusedCell?.row === record.id && cellSelection.focusedCell?.field === field.id || undefined} onClick={(event) => { event.stopPropagation(); selectCommentRecord(record.id, true) }} data-production-focus-column={focusedCell?.field === field.id} data-production-focus-cell={focusedCell?.record.id === record.id && focusedCell?.field === field.id} data-production-range-selected={cellSelection.isSelected(record.id, field.id) || undefined} data-production-readonly={!productionCellEditor(field.id, record, editAccess) && !uploadSlot} title={uploadSlot ? '选中此格后按 Ctrl+V / ⌘V 粘贴文件，点击页面保存按钮后提交' : undefined} data-production-fill={fill.cellState(field.id, record.id)} onPointerDown={(event) => cellSelection.onCellPointerDown(event, record.id, field.id)} onPointerEnter={() => cellSelection.onCellPointerEnter(record.id, field.id)} style={{ ...workspaceStickyStyle(frozenColumns.lefts.get(field.id)), position: frozenColumns.lefts.has(field.id) ? 'sticky' : 'relative', ...fill.cellStyle(field.id, record.id) }} className={`${frozenColumns.lefts.has(field.id) ? `${workspaceStickyClass({ last: frozenColumns.lastFrozenId === field.id, tone: stickyTone })} ` : ''} border-b border-r border-[#e4ecef] data-[production-range-selected=true]:bg-[#dff4ee] data-[production-range-selected=true]:text-[#234d42] data-[production-paste-target=true]:outline data-[production-paste-target=true]:outline-2 data-[production-paste-target=true]:-outline-offset-2 data-[production-paste-target=true]:outline-[#087f68] group/fill max-w-0 px-2 align-middle ${productionLeftAlignedFields.has(field.id) ? 'text-left' : 'text-center'} text-sm text-[#607078]`}><div className="production-row-cell"><div className="production-row-cell-scroll"><ProductionEditableCell onClear={() => cellSelection.clearing.clearCell({ row: record.id, field: field.id })} field={field.id} label={field.label} record={record} access={editAccess} editing={editing} fill={fill} focused={cellSelection.focusedCell?.row === record.id && cellSelection.focusedCell?.field === field.id}>{productionCell(field.id, record, attachmentEdit)}</ProductionEditableCell></div></div></td>
                      })}
                      <ProductionRowActions onCopy={showManualCreate && canCopyProduction(record, roleCodes, currentUnionId) ? () => transition.request(() => setCopyId(record.id), 'action') : undefined} record={record} selected={selected} rowHeight={displayRowHeight} blockedReason={editing.batchSaving || editing.saving ? '正在保存业务数据，请稍候' : undefined} saveBeforeAction={editing.hasUnsaved} onAction={(task) => transition.request(() => setActionRecord({ record, task }), 'action')} />
                    </tr>
                  )
                })}
              </tbody>
            </table>
            {!records.length && !error && <p className="px-4 py-14 text-center text-sm text-[#607078]">{loading ? <LoadingStatus>正在加载生产单...</LoadingStatus> : '当前没有符合条件的生产单。'}</p>}
          </div>
          <WorkspacePagination page={page} pageSize={pageSize} total={total} loading={loading} error={error} onPageChange={setPage} onPageSizeChange={(next) => { setPageSize(next); setPage(1) }} />
        </div>
      </section>
      <ProductionDraftBar editing={editing} />
      {transition.dialog}
      {leaveWarning && <UnsavedChangesDialog warning={leaveWarning} busy={editing.batchSaving || editing.saving > 0} />}
      {actionRecord && <Suspense fallback={<div role="status" className="fixed bottom-5 right-5 z-50 rounded-lg border bg-white p-4 shadow-lg">正在加载办理弹窗…</div>}><ProductionListActionDialog record={actionRecord.record} task={actionRecord.task} onClose={() => setActionRecord(null)} onSaved={async () => { setCommentsRefreshKey((value) => value + 1); await reload() }} /></Suspense>}
      {copyId && <ProductionCopyDialog id={copyId} roles={roleCodes} unionId={currentUnionId} onClose={() => setCopyId(null)} onCreated={() => { setCopyId(null); void reload() }} />}
      {createOpen && <ProductionManualDialog roleCodes={roleCodes} currentUnionId={currentUnionId} authorizedRoles={data?.permissions?.creationRoles} onClose={() => setCreateOpen(false)} onCreated={() => { setCreateOpen(false); void reload() }} />}
      {openMenu && menuStyle && availableFieldIds.has(openMenu.field) && createPortal(
        <ProductionColumnFilterMenu
          field={openMenu.field}
          meta={filterMetaById.get(openMenu.field)}
          selectedFilter={filters.find((filter) => filter.field === openMenu.field)}
          sortField={sort?.field === openMenu.field ? openMenu.field : ''}
          style={menuStyle}
          onFilter={(next) => setFilters((current) => applyWorkspaceColumnFilter(current, openMenu.field, next))}
          onSort={(direction) => { setSort(direction ? { field: openMenu.field, direction } : null); setOpenMenu(null) }}
          onClose={() => setOpenMenu(null)}
        />,
        document.body,
      )}
      {!commentsCollapsed && <ProductionListCommentDrawer anchorRef={commentAnchorRef} record={commentRecord} canEdit={roleCodes.some((role) => ['sales', 'super_admin', 'order_follower', 'design_dev', 'quoter'].includes(role))} refreshKey={commentsRefreshKey} onToggleCollapsed={comments.toggle} />}
    </div>
  )
}

export function ProductionWorkspace(props: ProductionWorkspaceProps) {
  const mobile = typeof navigator !== 'undefined' && isMobileProductionClient(navigator.userAgent, navigator.platform, navigator.maxTouchPoints)
  if (mobile) return <ProductionMobileMediaTasks />
  return <DesktopProductionWorkspace {...props} />
}
