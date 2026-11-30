import { DataWorkspaceControls } from './DataWorkspaceControls'
import { DataWorkspaceHeader } from './DataWorkspaceHeader'
import './referenceWorkspace.css'
import { dataWorkspaceField, type DataTable, type ListResponse } from './dataWorkspaceListModel'
import { useDataWorkspaceRecordRequests } from './useDataWorkspaceRecordRequests'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router'
import { RotateCcw, Search } from 'lucide-react'
import { DataWorkspaceChangeLogPanel, type DataWorkspaceChangeLogFilter } from './DataWorkspaceChangeLogPanel'
import { useDataWorkspaceRecordDialogs } from './useDataWorkspaceRecordDialogs'
import { DataWorkspaceNav } from './DataWorkspaceNav'
import { DataWorkspaceTable } from './DataWorkspaceTable'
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
import type { ReferenceColumnFilter } from './quote-detail-model'
import type { ReferenceTableFilterField } from './ReferenceTableFilters'
import { WorkspaceFilterSortControl } from './WorkspaceFilterSortControl'
import { applyWorkspaceHeaderFilter, applyWorkspaceHeaderSort } from './workspaceFilterSort'
import { useWorkspaceFilterInteractionMode } from './workspaceFilterMode'
import { handleSearchInputEscape, useFocusSearchOnFind } from './focusSearchShortcut'
import { referenceColumnFilterType } from '../../shared/reference-field-types'
import type { WorkspaceColumnFilter, WorkspaceColumnFilterMeta } from './workspaceListModel'
import type { WorkspaceHeaderFilterConfig } from './WorkspaceListControls'
import { DataTablePermissions } from './DataTablePermissions'
import { referenceColumnDisplayLabel, SUPPLIER_ROSTER_TABLE } from '../../shared/reference-config'
import { useOperationSettingsReturnState } from './useOperationSettingsReturnState'
import type { DataWorkspaceNamedView } from './dataWorkspaceViewStore'
import { SearchHighlightProvider } from './SearchHighlight'
import { isReferenceImageField, isDataWorkspaceDuplicateColumn } from '../../shared/reference-field-types'

const SEARCH_DEBOUNCE_MS = 280

export function DataWorkspace() {
  const [settingsReturn, settingsReturnRef] = useOperationSettingsReturnState<{ category: string; view: DataWorkspaceNamedView }>()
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
  const [filterInteractionMode] = useWorkspaceFilterInteractionMode()
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [changeLog, setChangeLog] = useState<DataWorkspaceChangeLogFilter>({})
  const appliedCategoryRef = useRef<string | null>(null)
  const viewStateRef = useRef(viewState)
  viewStateRef.current = viewState
  const listQueryKey = JSON.stringify({
    search: viewState.search,
    searchScope: viewState.searchScope ?? '',
    columnFilters: viewState.columnFilters,
    filterLogic: viewState.filterLogic,
    sorts: viewState.sorts,
    groupField: viewState.groupField,
    syncStatus: viewState.syncStatus,
    duplicateKeyFields: viewState.duplicateKeyFields,
  })
  const category = useMemo(() => {
    if (requestedTable && tables.some((item) => item.category === requestedTable)) return requestedTable
    if (!requestedTable && settingsReturn && tables.some((item) => item.category === settingsReturn.category)) return settingsReturn.category
    return tables[0]?.category ?? null
  }, [requestedTable, settingsReturn, tables])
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
    settingsReturn,
    onHydrate: (view) => {
      setViewState(view.state)
      setSearchInput(view.state.search)
    },
  })
  if (category && activeView && !viewsLoading) settingsReturnRef.current = { category, view: { ...activeView, state: { ...viewState, search: searchInput } } }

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
    setParams({ table: next })
  }

  const toggleNav = (collapsed: boolean) => {
    setNavCollapsed(collapsed)
    writeDataWorkspaceNavCollapsed(collapsed)
  }

  const toggleChangeLog = (collapsed: boolean) => {
    setChangeLogCollapsed(collapsed)
    writeDataWorkspaceChangeLogCollapsed(collapsed)
  }

  const activeList = list?.category === category ? list : null
  const tableRecords = activeList?.records ?? []
  const allColumns = dataWorkspaceSchemaColumns(
    category ?? '',
    activeList?.columns.length
      ? activeList.columns
      : (category && columnsByTable.current[category]) || (currentTable ? [currentTable.idField] : []),
  )
  const { openCreate, openDelete, dialogs } = useDataWorkspaceRecordDialogs({
    category, canEdit, columns: allColumns, idField: currentTable?.idField ?? activeList?.idField ?? '',
    filterFields, createRecord, afterCreate: afterMutate,
    afterDelete: () => { if (category) void load(category, 1, viewStateRef.current, false) },
  })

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
  const fieldControls = orderedColumns.map((column) => ({
    ...dataWorkspaceField(column, filterFields),
    label: referenceColumnDisplayLabel(category, column),
  }))
  const dataFilterFields = fieldControls.map((field) => ({ field: field.id, label: field.label, preserveOrder: true }))
  const dataFilterMeta = useMemo(() => new Map<string, WorkspaceColumnFilterMeta>(fieldControls.map((field) => {
    const detected = filterFields.find((item) => item.label === field.id)
    return [field.id, {
      field: field.id,
      type: referenceColumnFilterType(field.id, detected?.type),
      options: detected?.options ?? [],
    }]
  })), [fieldControls, filterFields])
  const renderDataHeaderFilter = (field: string): WorkspaceHeaderFilterConfig | undefined => {
    if (filterInteractionMode !== 'header') return undefined
    const selectedSort = viewState.sorts.find((rule) => rule.field === field)
    return {
      meta: dataFilterMeta.get(field),
      selectedFilter: (viewState.columnFilters as WorkspaceColumnFilter[]).find((item) => item.field === field),
      sortField: selectedSort?.field ?? '',
      sortDirection: selectedSort?.direction,
      onFilter: (next) => setViewState((current) => ({
        ...current,
        columnFilters: applyWorkspaceHeaderFilter(current.columnFilters as WorkspaceColumnFilter[], field, next) as ReferenceColumnFilter[],
      })),
      onSort: (direction) => setViewState((current) => {
        const nextSorts = applyWorkspaceHeaderSort(current.sorts, field, direction)
        return {
          ...current,
          sorts: nextSorts,
          sortField: nextSorts[0]?.field ?? '',
          sortDirection: nextSorts[0]?.direction ?? 'asc',
        }
      }),
    }
  }
  const searchScopeOptions = useMemo(() => [
    { value: '', label: '全部' },
    ...orderedColumns
      .filter((column) => !isReferenceImageField(column) && !isDataWorkspaceDuplicateColumn(column))
      .map((column) => ({ value: column, label: referenceColumnDisplayLabel(category, column) })),
  ], [category, orderedColumns])
  const activeSearchScope = viewState.searchScope && searchScopeOptions.some((option) => option.value === viewState.searchScope)
    ? viewState.searchScope
    : ''
  const searchPlaceholder = currentTable
    ? `搜索${currentTable.idField}或其他字段，多个关键词用空格分隔`
    : '搜索参考记录，多个关键词用空格分隔'

  return (
    <div data-data-workspace className="flex min-h-0 flex-1 gap-3">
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
        <DataWorkspaceHeader category={category} loading={loading} canEdit={canEdit} onCreate={() => { setSaveError(null); openCreate() }} onImported={() => { void load(category, 1, viewStateRef.current, false) }} />
        <div className="mb-2 flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-card border border-border bg-surface px-3 py-2">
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
          <div role="group" aria-label="数据表工具" className="data-workspace-tools flex max-w-full flex-wrap items-center gap-2 [&_button]:shrink-0 [&_button]:whitespace-nowrap">
            {category && <DataTablePermissions category={category} canManage={Boolean(currentTable?.permissions?.canManage)} onChanged={() => { void load(category, 1, viewStateRef.current, false) }} />}
            <DataWorkspaceControls category={category} allColumns={allColumns} viewState={viewState} setViewState={setViewState} changeLogCollapsed={changeLogCollapsed} changeLog={changeLog} setChangeLog={setChangeLog} toggleChangeLog={toggleChangeLog} fieldControls={fieldControls} orderedColumns={orderedColumns} visibleFieldIds={visibleFieldIds} />
          </div>
        </div>
        <div data-workspace-condition-toolbar className="mb-2 grid shrink-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 md:grid-cols-[auto_minmax(180px,1fr)_auto] xl:grid-cols-[minmax(208px,1fr)_minmax(220px,640px)_minmax(208px,1fr)]">
          <div className="col-span-2 flex min-w-0 items-center gap-2 md:col-span-1">
            <WorkspaceFilterSortControl
              compact
              fields={dataFilterFields}
              filters={viewState.columnFilters as WorkspaceColumnFilter[]}
              filterLogic={viewState.filterLogic}
              sorts={viewState.sorts}
              filterMeta={dataFilterMeta}
              onApply={(nextFilters, nextLogic, nextSorts) => setViewState((current) => ({
                ...current,
                columnFilters: nextFilters as ReferenceColumnFilter[],
                filterLogic: nextLogic,
                sorts: nextSorts,
                sortField: nextSorts[0]?.field ?? '',
                sortDirection: nextSorts[0]?.direction ?? 'asc',
              }))}
              interactionMode={filterInteractionMode}
            />
          </div>
          <div className="flex h-9 min-w-0 items-center gap-1.5 rounded-control border border-border bg-surface px-2.5 text-muted transition-colors focus-within:border-brand focus-within:ring-2 focus-within:ring-brand-surface-hover">
            <select
              aria-label="搜索范围"
              title="选择搜索范围"
              value={activeSearchScope}
              onChange={(event) => {
                const nextScope = event.target.value
                setViewState((current) => current.searchScope === nextScope ? current : { ...current, searchScope: nextScope })
                searchRef.current?.focus()
              }}
              className="h-6 max-w-[74px] shrink-0 cursor-pointer border-r border-border bg-transparent pr-1.5 text-xs font-medium text-text outline-none hover:text-brand focus:text-brand xl:max-w-[96px]"
            >
              {searchScopeOptions.map((option) => (
                <option key={option.value || 'all'} value={option.value}>{option.label}</option>
              ))}
            </select>
            <Search size={15} aria-hidden="true" className="shrink-0 text-muted" />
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
              className="min-w-0 flex-1 bg-transparent text-sm text-ink outline-none placeholder:text-muted"
            />
          </div>
          <div className="flex min-w-0 items-center justify-end gap-2 md:justify-self-end">
          {category !== SUPPLIER_ROSTER_TABLE && <div className="inline-flex shrink-0 rounded-control border border-border bg-surface p-0.5 text-xs" role="group" aria-label="同步状态">
            {([['', '全部'], ['pending', '待同步'], ['failed', '失败']] as const).map(([value, label]) => (
              <button
                key={value || 'all'}
                type="button"
                aria-pressed={viewState.syncStatus === value}
                onClick={() => setViewState((current) => ({ ...current, syncStatus: value as DataWorkspaceSyncFilter }))}
                className={`h-8 rounded px-2.5 ${viewState.syncStatus === value ? 'bg-brand-surface font-semibold text-brand' : 'text-muted hover:bg-surface-muted'}`}
              >
                {label}
              </button>
            ))}
          </div>}
          <button type="button" aria-label="重置筛选" title="重置筛选" onClick={resetQuery} className="grid size-9 place-items-center rounded-control border border-border bg-surface text-muted transition-colors hover:border-border-strong hover:bg-brand-surface hover:text-brand">
            <RotateCcw size={16} />
          </button>
          </div>
        </div>
        {error && (
          <div role="alert" className="mb-2 flex shrink-0 items-center justify-between gap-3 rounded-md border border-danger-border bg-danger-surface px-3 py-2 text-sm text-danger">
            <span>{error}</span>
            <button type="button" onClick={() => void load(category, 1, viewState, false)} className="inline-flex items-center gap-1 text-brand"><RotateCcw size={14} />重新加载列表</button>
          </div>
        )}
        <DataWorkspaceFeedback saveError={saveError} syncError={syncError} canEdit={canEdit} viewHasChanges={viewHasChanges} viewBusy={viewBusy} setSaveError={setSaveError} saveView={saveView} reloadViews={reloadViews} />
        <SearchHighlightProvider query={viewState.search} scope={activeSearchScope || 'all'} module="data">
        {activeView?.kind === 'kanban' ? (
        <DataWorkspaceKanban
          category={category}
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
          renderHeaderFilter={renderDataHeaderFilter}
          groupFields={dataWorkspaceActiveGroupFields(viewState.groupField, viewState.duplicateKeyFields)}
          savingRecordIds={savingRecordIds}
          filling={filling}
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
          onDelete={openDelete}
          onViewHistory={(record) => {
            setChangeLog({ recordId: record.id, businessId: record.businessId || record.values[currentTable?.idField ?? ''] || '' })
            toggleChangeLog(false)
          }}
        />
        )}
        </SearchHighlightProvider>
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
      {dialogs}
    </div>
  )
}
