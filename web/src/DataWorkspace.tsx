import { DataWorkspaceControls } from './DataWorkspaceControls'
import { dataWorkspaceField, type DataTable, type ListResponse } from './dataWorkspaceListModel'
import { useDataWorkspaceRecordRequests } from './useDataWorkspaceRecordRequests'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router'
import { RotateCcw, Search } from 'lucide-react'
import { requestJson } from './apiClient'
import { DataWorkspaceDeleteConfirm } from './DataWorkspaceDeleteConfirm'
import { DataWorkspaceChangeLogPanel, type DataWorkspaceChangeLogFilter } from './DataWorkspaceChangeLogPanel'
import { DataWorkspaceCreateDialog } from './DataWorkspaceCreateDialog'
import { DataWorkspaceNav } from './DataWorkspaceNav'
import { DataWorkspaceTable, type DataWorkspaceRow } from './DataWorkspaceTable'
import { dataWorkspaceActiveGroupFields, sanitizeDataWorkspaceGroupField } from './dataWorkspaceGroup'
import { dataWorkspaceSchemaColumns } from './dataWorkspaceRecords'
import { sanitizeDataWorkspaceDuplicateKeyFields } from '../../shared/data-workspace-duplicate'
import { useDataWorkspaceCellSave } from './useDataWorkspaceCellSave'
import { DataWorkspaceKanban } from './DataWorkspaceKanban'
import { DataWorkspaceViews } from './DataWorkspaceViews'
import { DataWorkspaceFeedback } from './DataWorkspaceFeedback'
import { useDataWorkspaceNavOrder } from './useDataWorkspaceNavOrder'
import { useDataWorkspaceViews } from './useDataWorkspaceViews'
import {
  emptyDataWorkspaceViewState,
  orderedDataWorkspaceColumns,
  readDataWorkspaceChangeLogCollapsed,
  readDataWorkspaceNavCollapsed,
  visibleDataWorkspaceColumns,
  writeDataWorkspaceChangeLogCollapsed,
  writeDataWorkspaceNavCollapsed,
  type DataWorkspaceSyncFilter,
  type DataWorkspaceViewState,
} from './dataWorkspaceViewStore'
import { readableApiError } from './errorMessages'
import { columnFilterValueLabel } from './QuoteListColumnFilter'
import type { ReferenceColumnFilter } from './quote-detail-model'
import type { ReferenceTableFilterField } from './ReferenceTableFilters'
import { WorkspaceAppliedFilters } from './WorkspaceListControls'
import { handleSearchInputEscape, useFocusSearchOnFind } from './focusSearchShortcut'
import { referenceColumnFilterType } from '../../shared/reference-field-types'
import { DataTablePermissions } from './DataTablePermissions'

const SEARCH_DEBOUNCE_MS = 280

export function DataWorkspace() {
  const [params, setParams] = useSearchParams()
  const requestedTable = params.get('table')
  const [tables, setTables] = useState<DataTable[]>([])
  const [tableQuery, setTableQuery] = useState('')
  const [navCollapsed, setNavCollapsed] = useState(readDataWorkspaceNavCollapsed)
  const [changeLogCollapsed, setChangeLogCollapsed] = useState(readDataWorkspaceChangeLogCollapsed)
  const [list, setList] = useState<ListResponse | null>(null)
  const [filterFields, setFilterFields] = useState<ReferenceTableFilterField[]>([])
  const [searchInput, setSearchInput] = useState('')
  const searchRef = useRef<HTMLInputElement>(null)
  useFocusSearchOnFind(searchRef)
  const [viewState, setViewState] = useState<DataWorkspaceViewState>(emptyDataWorkspaceViewState)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [creating, setCreating] = useState(false)
  const [changeLog, setChangeLog] = useState<DataWorkspaceChangeLogFilter>({})
  const [deleting, setDeleting] = useState<DataWorkspaceRow | null>(null)
  const appliedCategoryRef = useRef<string | null>(null)
  const viewStateRef = useRef(viewState)
  viewStateRef.current = viewState
  const listQueryKey = JSON.stringify({
    search: viewState.search,
    columnFilters: viewState.columnFilters,
    sortField: viewState.sortField,
    sortDirection: viewState.sortDirection,
    groupField: viewState.groupField,
    syncStatus: viewState.syncStatus,
    duplicateKeyFields: viewState.duplicateKeyFields,
  })
  const category = useMemo(() => {
    if (requestedTable && tables.some((item) => item.category === requestedTable)) return requestedTable
    return tables[0]?.category ?? null
  }, [requestedTable, tables])
  const currentTable = tables.find((item) => item.category === category) ?? null
  const canEdit = Boolean(currentTable?.permissions?.canEdit)
  const visibleTables = tables.filter((item) => !tableQuery.trim() || item.category.includes(tableQuery.trim()))
  const pinTable = useCallback((next: string) => { setParams({ table: next }) }, [setParams])
  const { applyIncomingTables, reorder: reorderNav } = useDataWorkspaceNavOrder({
    tables,
    setTables,
    category,
    requestedTable,
    pinTable,
    setError,
  })
  const { views, activeViewId, activeView, syncError, savedMessage: viewSavedMessage, busy: viewBusy, loading: viewsLoading, hasChanges: viewHasChanges, reload: reloadViews, applyView, addView, renameView, duplicateView, deleteView, setViewKind, saveView, restoreView, setDefaultView, reorderViews } = useDataWorkspaceViews({
    category,
    viewState: { ...viewState, search: searchInput },
    canEdit,
    onHydrate: (view) => {
      setViewState(view.state)
      setSearchInput(view.state.search)
    },
  })

  const { load, refreshDuplicateMarks, cancelLoad, columnsByTable, pageRef } = useDataWorkspaceRecordRequests({
    applyIncomingTables, setList, setLoading, setLoadingMore, setError, setFilterFields,
  })

  const { saveError, savingRecordIds, filling, bindList, createRecord, setSaveError, saveCell, saveFill, savePaste, saveImages } = useDataWorkspaceCellSave({
    category,
    setList,
    setTables,
    reload: () => { if (category) void load(category, 1, viewStateRef.current, false) },
  })
  bindList(list)

  const afterMutate = () => {
    if (!category) return
    void refreshDuplicateMarks(category, viewStateRef.current.duplicateKeyFields)
  }

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setViewState((current) => current.search === searchInput.trim() ? current : { ...current, search: searchInput.trim() })
    }, SEARCH_DEBOUNCE_MS)
    return () => window.clearTimeout(timer)
  }, [searchInput])

  useEffect(() => {
    if (category && appliedCategoryRef.current !== category) {
      setFilterFields([])
      setList(null)
      setCreating(false)
      setChangeLog({})
      appliedCategoryRef.current = category
    }
    void load(category, 1, viewStateRef.current, false)
    return cancelLoad
  }, [category, listQueryKey, load, cancelLoad])

  const resetQuery = () => {
    const next = emptyDataWorkspaceViewState()
    setSearchInput('')
    setViewState(next)
  }

  const selectTable = (next: string) => {
    setParams(next === tables[0]?.category ? {} : { table: next })
  }

  const toggleNav = (collapsed: boolean) => {
    setNavCollapsed(collapsed)
    writeDataWorkspaceNavCollapsed(collapsed)
  }

  const toggleChangeLog = (collapsed: boolean) => {
    setChangeLogCollapsed(collapsed)
    writeDataWorkspaceChangeLogCollapsed(collapsed)
  }

  const confirmDelete = async () => {
    if (!category || !deleting) return
    setSaving(true)
    try {
      await requestJson(`/api/data/tables/${encodeURIComponent(category)}/records/${deleting.id}`, { method: 'DELETE' })
      setDeleting(null)
      await load(category, 1, viewState, false)
    } catch (reason) {
      setError(readableApiError(reason, '删除失败，请稍后重试。'))
      setDeleting(null)
    } finally {
      setSaving(false)
    }
  }

  const activeList = list?.category === category ? list : null
  const tableRecords = activeList?.records ?? []
  const allColumns = dataWorkspaceSchemaColumns(
    category ?? '',
    activeList?.columns.length
      ? activeList.columns
      : (category && columnsByTable.current[category]) || (currentTable ? [currentTable.idField] : []),
  )

  const orderedColumns = orderedDataWorkspaceColumns(allColumns, viewState.columnOrder)
  const columns = visibleDataWorkspaceColumns(allColumns, viewState)
  const schemaColumnsKey = allColumns.join('\0')
  useEffect(() => {
    if (!activeList?.columns.length || !viewState.groupField) return
    const schemaColumns = schemaColumnsKey.split('\0')
    const next = sanitizeDataWorkspaceGroupField(viewState.groupField, schemaColumns)
    if (next === viewState.groupField) return
    setViewState((current) => {
      const sanitized = sanitizeDataWorkspaceGroupField(current.groupField, schemaColumns)
      return sanitized === current.groupField ? current : { ...current, groupField: sanitized }
    })
  }, [activeList?.columns.length, schemaColumnsKey, viewState.groupField])
  useEffect(() => {
    if (!activeList?.columns.length) return
    const schemaColumns = schemaColumnsKey.split('\0')
    const next = sanitizeDataWorkspaceDuplicateKeyFields(viewState.duplicateKeyFields, schemaColumns)
    if (next.join('\0') === viewState.duplicateKeyFields.join('\0')) return
    setViewState((current) => {
      const sanitized = sanitizeDataWorkspaceDuplicateKeyFields(current.duplicateKeyFields, schemaColumns)
      return sanitized.join('\0') === current.duplicateKeyFields.join('\0') ? current : { ...current, duplicateKeyFields: sanitized }
    })
  }, [activeList?.columns.length, schemaColumnsKey, viewState.duplicateKeyFields])
  const visibleFieldIds = orderedColumns.filter((column) => !viewState.hiddenColumns.includes(column))
  const fieldControls = orderedColumns.map((column) => dataWorkspaceField(column, filterFields))
  const searchPlaceholder = currentTable
    ? `搜索${currentTable.idField}或其他字段，多个关键词用空格分隔`
    : '搜索参考记录，多个关键词用空格分隔'

  return (
    <div className="flex min-h-0 flex-1 gap-3">
      <DataWorkspaceNav
        collapsed={navCollapsed}
        tableQuery={tableQuery}
        tables={visibleTables}
        category={category}
        canReorder={!tableQuery.trim()}
        onQueryChange={setTableQuery}
        onSelect={selectTable}
        onToggle={toggleNav}
        onReorder={reorderNav}
      />
      <section className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="mb-2 flex shrink-0 flex-wrap items-center justify-between gap-2">
          <DataWorkspaceViews
            key={category}
            views={views}
            activeViewId={activeViewId}
            canEdit={canEdit}
            busy={viewBusy}
            loading={viewsLoading}
            hasChanges={viewHasChanges}
            savedMessage={viewSavedMessage}
            syncError={syncError}
            onSelect={(viewId) => {
              if (viewId === activeViewId) return
              const view = views.find((item) => item.id === viewId)
              if (view) applyView(view)
            }}
            onAdd={addView}
            onRename={renameView}
            onDuplicate={duplicateView}
            onDelete={deleteView}
            onKindChange={setViewKind}
            onSave={saveView}
            onRestore={restoreView}
            onDefault={setDefaultView}
            onReorder={reorderViews}
          />
          <div role="group" aria-label="数据表工具" className="flex max-w-full flex-wrap items-center gap-2 [&_button]:shrink-0 [&_button]:whitespace-nowrap">
            {category && <DataTablePermissions category={category} canManage={Boolean(currentTable?.permissions?.canManage)} onChanged={() => { void load(category, 1, viewStateRef.current, false) }} />}
            {category && !canEdit && <span className="shrink-0 text-xs text-[#607078]">只读</span>}
            <DataWorkspaceControls category={category} onImported={() => { void load(category, 1, viewStateRef.current, false) }} canCreate={canEdit} allColumns={allColumns} viewState={viewState} setViewState={setViewState} changeLogCollapsed={changeLogCollapsed} changeLog={changeLog} setChangeLog={setChangeLog} toggleChangeLog={toggleChangeLog} fieldControls={fieldControls} orderedColumns={orderedColumns} visibleFieldIds={visibleFieldIds} onCreate={() => { setSaveError(null); setCreating(true) }} />
          </div>
        </div>
        <div className="mb-2 flex shrink-0 flex-wrap items-center gap-2">
          <label className="relative min-w-[220px] flex-1">
            <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#849087]" />
            <input
              ref={searchRef}
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              onKeyDown={(event) => handleSearchInputEscape(event, searchInput, {
                onClear: () => {
                  setSearchInput('')
                  setViewState((current) => current.search === '' ? current : { ...current, search: '' })
                },
                onBlur: () => event.currentTarget.blur(),
              })}
              placeholder={searchPlaceholder}
              aria-label="搜索"
              className="h-9 w-full rounded-md border border-[#dce5e6] bg-white pl-9 pr-3 text-sm outline-none focus:border-[#6fb9aa]"
            />
          </label>
          <div className="inline-flex rounded-md border border-[#dce5e6] bg-white p-0.5 text-xs" role="group" aria-label="同步状态">
            {([['', '全部'], ['pending', '待同步'], ['failed', '失败']] as const).map(([value, label]) => (
              <button
                key={value || 'all'}
                type="button"
                onClick={() => setViewState((current) => ({ ...current, syncStatus: value as DataWorkspaceSyncFilter }))}
                className={`h-8 rounded px-2.5 ${viewState.syncStatus === value ? 'bg-[#edf6ef] font-semibold text-[#1f5f46]' : 'text-[#61727b] hover:bg-[#f4f7f6]'}`}
              >
                {label}
              </button>
            ))}
          </div>
          <button type="button" aria-label="重置筛选" title="重置筛选" onClick={resetQuery} className="grid size-9 place-items-center rounded-md border border-[#dce5e6] bg-white text-[#61727b] hover:border-[#8fbcb0] hover:text-[#087f68]">
            <RotateCcw size={16} />
          </button>
        </div>
        {(viewState.columnFilters.length > 0 || viewState.sortField || (viewState.groupField && viewState.duplicateKeyFields.length === 0)) && (
          <div className="mb-2 shrink-0">
            <WorkspaceAppliedFilters
              filters={viewState.columnFilters}
              sort={viewState.sortField ? { field: viewState.sortField, direction: viewState.sortDirection } : null}
              group={viewState.duplicateKeyFields.length ? null : (viewState.groupField || null)}
              fieldLabel={(field) => field}
              valueLabel={(filter) => columnFilterValueLabel(filter, referenceColumnFilterType(filter.field, filterFields.find((item) => item.label === filter.field)?.type))}
              onRemoveFilter={(field) => setViewState((current) => ({ ...current, columnFilters: current.columnFilters.filter((item) => item.field !== field) }))}
              onClearSort={() => setViewState((current) => ({ ...current, sortField: '', sortDirection: 'asc' }))}
              onClearGroup={() => setViewState((current) => ({ ...current, groupField: '' }))}
              onClearAll={() => setViewState((current) => ({ ...current, columnFilters: [], sortField: '', sortDirection: 'asc', groupField: '' }))}
            />
          </div>
        )}
        {error && (
          <div role="alert" className="mb-2 flex shrink-0 items-center justify-between gap-3 rounded-md border border-[#f4c8be] bg-danger-surface px-3 py-2 text-sm text-danger">
            <span>{error}</span>
            <button type="button" onClick={() => void load(category, 1, viewState, false)} className="inline-flex items-center gap-1 text-[#1f5f46]"><RotateCcw size={14} />重试</button>
          </div>
        )}
        <DataWorkspaceFeedback saveError={saveError} syncError={syncError} canEdit={canEdit} viewHasChanges={viewHasChanges} viewBusy={viewBusy} setSaveError={setSaveError} saveView={saveView} reloadViews={reloadViews} />
        {activeView?.kind === 'kanban' ? (
        <DataWorkspaceKanban
          columns={columns}
          idField={currentTable?.idField ?? activeList?.idField ?? ''}
          records={tableRecords}
          groupFields={dataWorkspaceActiveGroupFields(viewState.groupField, viewState.duplicateKeyFields)}
          loading={loading}
          loadingMore={loadingMore}
          hasMore={Boolean(activeList?.hasMore)}
          total={activeList?.total ?? 0}
          onLoadMore={() => {
            if (!category || loadingMore || !activeList?.hasMore) return
            void load(category, pageRef.current + 1, viewState, true)
          }}
        />
        ) : (
        <DataWorkspaceTable
          key={`${category}-${canEdit}`}
          readOnly={!canEdit}
          category={currentTable?.category ?? activeList?.category ?? ''}
          columns={columns}
          idField={currentTable?.idField ?? activeList?.idField ?? ''}
          records={tableRecords}
          loading={loading}
          loadingMore={loadingMore}
          hasMore={Boolean(activeList?.hasMore)}
          total={activeList?.total ?? 0}
          filterFields={filterFields}
          columnFilters={viewState.columnFilters}
          groupFields={dataWorkspaceActiveGroupFields(viewState.groupField, viewState.duplicateKeyFields)}
          sortField={viewState.sortField}
          sortDirection={viewState.sortDirection}
          savingRecordIds={savingRecordIds}
          filling={filling}
          onColumnFiltersChange={(columnFilters: ReferenceColumnFilter[]) => setViewState((current) => ({ ...current, columnFilters }))}
          onSort={(field, direction) => setViewState((current) => ({ ...current, sortField: field, sortDirection: direction ?? 'asc' }))}
          onLoadMore={() => {
            if (!category || loadingMore || !activeList?.hasMore) return
            void load(category, pageRef.current + 1, viewState, true)
          }}
          onSaveCell={async (record, column, value) => {
            const saved = await saveCell(record, column, value)
            afterMutate()
            return saved
          }}
          onSaveFill={async (records, column, value) => {
            await saveFill(records, column, value)
            afterMutate()
          }}
          onSavePaste={async (updates) => {
            const result = await savePaste(updates)
            if (result.ok) afterMutate()
            return result
          }}
          onSaveImages={saveImages}
          onError={setSaveError}
          onDelete={(record) => setDeleting(record)}
          onViewHistory={(record) => {
            setChangeLog({ recordId: record.id, businessId: record.businessId || record.values[currentTable?.idField ?? ''] || '' })
            toggleChangeLog(false)
          }}
        />
        )}
      </section>
      {category && (
        <DataWorkspaceChangeLogPanel
          collapsed={changeLogCollapsed}
          category={category}
          idField={currentTable?.idField ?? activeList?.idField ?? '业务ID'}
          filter={changeLog}
          onToggle={toggleChangeLog}
        />
      )}
      {creating && category && canEdit && (
        <DataWorkspaceCreateDialog
          category={category}
          columns={allColumns}
          idField={currentTable?.idField ?? activeList?.idField ?? ''}
          filterFields={filterFields}
          onClose={() => setCreating(false)}
          onCreate={async ({ values, images }) => {
            await createRecord(values, images)
            setCreating(false)
            afterMutate()
          }}
        />
      )}
      {deleting && canEdit && <DataWorkspaceDeleteConfirm record={deleting} idField={currentTable?.idField ?? ''} busy={saving} onConfirm={() => void confirmDelete()} onCancel={() => { if (!saving) setDeleting(null) }} />}
    </div>
  )
}
