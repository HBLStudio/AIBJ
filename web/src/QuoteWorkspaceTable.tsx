import { LoadingStatus } from './LoadingStatus'
import { WorkspaceHeaderCell, WorkspaceTableHead } from './WorkspaceTableHead'
import { Copy, Eye, Filter, Send, Trash2 } from 'lucide-react'
import type { RefObject, UIEvent } from 'react'
import { useWorkspaceTableWindow } from './tableWindow'
import { workspaceListRowHeightClass } from './workspaceListDensity'
import type { QuoteRow } from './quoteTypes'
import { QuoteTypeIcon, quoteTableColumns, type QuoteColumnId } from './QuoteListControls'
import { WorkspacePagination } from './WorkspaceListControls'
import { WorkspaceTableScroller } from './WorkspaceTableScroller'
import { workspaceFrozenColumnLefts, workspaceStickyClass, workspaceStickyStyle, workspaceStickyTone } from './workspaceStickyColumns'
import { canFilterQuoteColumn, type QuoteListColumnFilter, type QuoteListColumnFilterField } from './QuoteListColumnFilter'
import { quoteProgressFilterActive } from './QuoteProgressFilterMenu'
import { WorkspaceSelectAllCheckbox, useWorkspaceHeaderSelection } from './WorkspaceSelectAllCheckbox'
import {
  focusAdjacentWorkspaceRow,
  handleWorkspaceRowClick,
  handleWorkspaceRowDoubleClick,
  handleWorkspaceRowKeyDown,
  handleWorkspaceSelectCellClick,
} from './workspaceListViewState'
import { isQuoteRecognizing, QUOTE_RECOGNITION_BLOCKED_MESSAGE, quoteListRowTone } from './quoteRecognitionUi'
import { renderQuoteCell } from './quoteWorkspaceUi'
import { quoteIsUrgent } from '../../shared/quote-urgent'
import { urgentListAccentClass } from './workspaceUrgentRow'
import { workspaceStatusFilterActive } from './workspaceStatusColumn'

export function QuoteWorkspaceTable({
  tableRef,
  pageVerticalScroll,
  onTableScroll,
  quoteTableMinWidth,
  frozenColumns,
  visibleColumns,
  headerSelection,
  quoteTotal,
  pageQuoteIds,
  showQuoteActions,
  canCreateProductionOrder,
  pageQuotes,
  currentPage,
  pageSize,
  rowHeight,
  nowMs,
  selectedQuoteIds,
  columnFilters,
  sortField,
  openColumnFilterField,
  quoteListLoading,
  quoteListError,
  selectOnlyFromCheckboxColumn,
  onOpenColumnFilter,
  onToggleSelection,
  onOpenQuote,
  onActivateQuote,
  onOpenProductionOrder,
  onCopyQuote,
  onDeleteQuote,
  onPageChange,
  onPageSizeChange,
}: {
  tableRef: RefObject<HTMLDivElement | null>
  pageVerticalScroll: boolean
  onTableScroll: (event: UIEvent<HTMLDivElement>) => void
  quoteTableMinWidth: number
  frozenColumns: ReturnType<typeof workspaceFrozenColumnLefts>
  visibleColumns: QuoteColumnId[]
  headerSelection: ReturnType<typeof useWorkspaceHeaderSelection>
  quoteTotal: number
  pageQuoteIds: string[]
  showQuoteActions: boolean
  canCreateProductionOrder: boolean
  pageQuotes: QuoteRow[]
  currentPage: number
  pageSize: number
  rowHeight: number
  nowMs: number
  selectedQuoteIds: Set<string>
  columnFilters: QuoteListColumnFilter[]
  sortField: QuoteListColumnFilterField | ''
  openColumnFilterField: QuoteListColumnFilterField | null
  quoteListLoading: boolean
  quoteListError?: string | null
  selectOnlyFromCheckboxColumn: boolean
  onOpenColumnFilter: (next: { field: QuoteListColumnFilterField; rect: DOMRect } | null) => void
  onToggleSelection: (id: string) => void
  onOpenQuote: (quote: QuoteRow) => void
  onActivateQuote: (quote: QuoteRow) => void
  onOpenProductionOrder: (quote: QuoteRow) => void
  onCopyQuote: (detailId: string) => void
  onDeleteQuote: (detailId: string) => void
  onPageChange: (page: number) => void
  onPageSizeChange: (pageSize: number) => void
}) {
  const listWindow = useWorkspaceTableWindow({
    scrollerRef: tableRef,
    rowCount: pageQuotes.length,
    rowHeight,
    pageVerticalScroll,
  })
  const quoteColSpan = 2 + visibleColumns.length + (showQuoteActions ? 1 : 0)
  return (
    <>
      <WorkspaceTableScroller scrollerRef={tableRef} pageVerticalScroll={pageVerticalScroll} onScroll={(event) => { onTableScroll(event); onOpenColumnFilter(null) }}>
        <table className="w-full table-fixed text-[13px]" style={{ minWidth: quoteTableMinWidth }}>
          <colgroup>
            <col style={{ width: 44 }} />
            <col style={{ width: 52 }} />
            {visibleColumns.map((columnId) => <col key={columnId} style={{ width: quoteTableColumns.find((column) => column.id === columnId)?.width }} />)}
            {showQuoteActions && <col style={{ width: 96 }} />}
          </colgroup>
          <WorkspaceTableHead>
              <WorkspaceHeaderCell scope="col" style={workspaceStickyStyle(frozenColumns.lefts.get('__checkbox'))} className={`${workspaceStickyClass({ header: true, last: frozenColumns.lastFrozenId === '__checkbox' })} h-[42px] border-b border-[#dce5e6] px-2 text-center`}>
                <WorkspaceSelectAllCheckbox snapshot={headerSelection.snapshot} noun="报价" total={quoteTotal} busy={headerSelection.busy} disabled={pageQuoteIds.length === 0} workspace="quote" checkboxName="选择当前页报价" onToggle={() => { void headerSelection.cycle() }} />
              </WorkspaceHeaderCell>
              <WorkspaceHeaderCell scope="col" style={workspaceStickyStyle(frozenColumns.lefts.get('__index'))} className={`${workspaceStickyClass({ header: true, last: frozenColumns.lastFrozenId === '__index' })} h-[42px] border-b border-[#dce5e6] px-2 text-center text-xs font-[650] text-[#607078]`}>#</WorkspaceHeaderCell>
              {visibleColumns.map((columnId) => {
                const column = quoteTableColumns.find((item) => item.id === columnId)!
                const filterable = canFilterQuoteColumn(columnId)
                const active = filterable && (columnId === 'status' ? workspaceStatusFilterActive(columnFilters, sortField) : columnId === 'progress'
                  ? quoteProgressFilterActive(columnFilters, sortField)
                  : columnFilters.some((filter) => filter.field === columnId) || sortField === columnId)
                const frozenLeft = frozenColumns.lefts.get(columnId)
                const headerClassName = `${frozenLeft == null ? 'sticky top-0 z-[3] bg-[#f8fafb]' : workspaceStickyClass({ header: true, last: frozenColumns.lastFrozenId === columnId })} h-[42px] whitespace-nowrap border-b border-[#dce5e6] px-2 text-center text-xs font-[650] text-[#607078]`
                return (
                  <WorkspaceHeaderCell key={columnId} data-workspace-column={columnId} scope="col" style={workspaceStickyStyle(frozenLeft)} className={headerClassName}>
                    <div className="inline-flex items-center justify-center gap-[5px]">
                      <span className="shrink-0 text-muted"><QuoteTypeIcon column={column} size={14} /></span>
                      <span className="whitespace-nowrap">{column.label}</span>
                      {filterable && (
                        <button type="button" data-quote-column-filter-trigger aria-label={`筛选${column.label}`} title={`筛选${column.label}`} onClick={(event) => {
                          const rect = event.currentTarget.getBoundingClientRect()
                          onOpenColumnFilter(openColumnFilterField === columnId ? null : { field: columnId, rect })
                        }} className={`grid size-7 shrink-0 place-items-center rounded ${active ? 'bg-[#eaf8f3] text-[#087f68]' : 'text-muted hover:bg-brand-surface hover:text-brand'}`}>
                          <Filter size={13} />
                        </button>
                      )}
                    </div>
                  </WorkspaceHeaderCell>
                )
              })}
              {showQuoteActions && (
                <WorkspaceHeaderCell scope="col" className="sticky top-0 right-0 z-[5] h-[42px] border-b border-[#dce5e6] bg-[#f8fafb] px-2 text-center text-xs font-[650] text-[#607078] shadow-[-1px_0_0_#dce5e6]">
                  <span className="inline-flex items-center justify-center gap-[5px] whitespace-nowrap"><Eye size={14} aria-hidden="true" className="text-muted" /><span>操作</span></span>
                </WorkspaceHeaderCell>
              )}
            </WorkspaceTableHead>
          <tbody>
            {listWindow.topPad > 0 && <tr aria-hidden="true"><td colSpan={quoteColSpan} style={{ height: listWindow.topPad, padding: 0 }} /></tr>}
            {pageQuotes.slice(listWindow.start, listWindow.end).map((quote, offset) => {
              const index = listWindow.start + offset
              const detailId = quote.feishuRecordId ?? quote.localId
              const displayId = quote.businessId ?? detailId
              const selected = detailId ? selectedQuoteIds.has(detailId) : false
              const recognizing = isQuoteRecognizing(quote)
              const unreadRecognition = quote.recognitionStatus === '识别成功' && !quote.recognitionViewedAt
              const urgent = quoteIsUrgent(quote.status, quote.urgentAt)
              const { row: rowTone, action: actionTone } = quoteListRowTone({ recognizing, unreadRecognition, selected, urgent })
              const stickyTone = workspaceStickyTone({ recognizing, unreadRecognition, selected, urgent })
              return (
                <tr
                  key={detailId ?? quote.item}
                  tabIndex={detailId ? 0 : undefined}
                  data-urgent={urgent ? 'true' : undefined}
                  title={recognizing ? QUOTE_RECOGNITION_BLOCKED_MESSAGE : undefined}
                  onClick={(event) => { if (!detailId || recognizing) return; handleWorkspaceRowClick(event, { onOpen: () => onOpenQuote(quote), onToggle: () => onToggleSelection(detailId) }, selectOnlyFromCheckboxColumn) }}
                  onDoubleClick={() => { if (!detailId || recognizing) return; handleWorkspaceRowDoubleClick(selectOnlyFromCheckboxColumn, () => onOpenQuote(quote)) }}
                  onKeyDown={(event) => { if (!detailId || recognizing) return; handleWorkspaceRowKeyDown(event, { onOpen: () => onOpenQuote(quote), onActivate: () => onActivateQuote(quote), onMove: (direction) => focusAdjacentWorkspaceRow(event.currentTarget, direction) }) }}
                  className={`group text-[#40525b] outline-none focus-visible:bg-[#eef8f5] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#087f68] ${recognizing ? 'cursor-not-allowed' : 'cursor-pointer'} ${rowTone}`}
                >
                  <td style={workspaceStickyStyle(frozenColumns.lefts.get('__checkbox'))} className={`${workspaceStickyClass({ last: frozenColumns.lastFrozenId === '__checkbox', tone: stickyTone })} ${urgent ? urgentListAccentClass : ''} ${workspaceListRowHeightClass(rowHeight)} px-2 py-2 text-center align-middle`} onClick={(event) => handleWorkspaceSelectCellClick(event, () => { if (detailId && (!recognizing || selected)) onToggleSelection(detailId) })}>
                    <input type="checkbox" aria-label={`选择报价 ${displayId ?? quote.item}`} checked={selected} disabled={!detailId || (recognizing && !selected)} title={recognizing ? '识别未完成，不能提交审核' : undefined} onChange={() => { if (detailId && (!recognizing || selected)) onToggleSelection(detailId) }} onClick={(event) => event.stopPropagation()} className="size-4 accent-[#087f68]" />
                  </td>
                  <td style={workspaceStickyStyle(frozenColumns.lefts.get('__index'))} className={`${workspaceStickyClass({ last: frozenColumns.lastFrozenId === '__index', tone: stickyTone })} ${workspaceListRowHeightClass(rowHeight)} px-2 py-2 text-center align-middle tabular-nums text-[#607078]`}>{(currentPage - 1) * pageSize + index + 1}</td>
                  {visibleColumns.map((columnId) => {
                    const frozenLeft = frozenColumns.lefts.get(columnId)
                    return (
                      <td key={columnId} style={workspaceStickyStyle(frozenLeft)} className={`${frozenLeft == null ? '' : `${workspaceStickyClass({ last: frozenColumns.lastFrozenId === columnId, tone: stickyTone })} `}${workspaceListRowHeightClass(rowHeight)} px-2 py-2 align-middle ${columnId === 'materialStyle' ? 'max-w-0 ' : ''}${columnId === 'description' ? 'text-left' : 'text-center'} text-sm`}>
                        {renderQuoteCell(columnId, quote, nowMs)}
                      </td>
                    )
                  })}
                  {showQuoteActions && (
                    <td className={`sticky right-0 z-[1] ${workspaceListRowHeightClass(rowHeight)} px-2 py-2 text-right align-middle shadow-[-1px_0_0_#dce5e6] ${actionTone}`}>
                      <div className="inline-flex items-center gap-1">
                        {canCreateProductionOrder && quote.status === '审核通过' && <button type="button" aria-label="创建生产单" title="创建生产单" onClick={(event) => { event.stopPropagation(); void onOpenProductionOrder(quote) }} className="grid size-8 place-items-center rounded-md text-[#087f68] hover:bg-[#eaf8f3]"><Send size={15} /></button>}
                        {quote.canCopy && <button type="button" aria-label={`复制 ${displayId ?? ''}`} title="复制报价" onClick={(event) => { event.stopPropagation(); if (detailId) void onCopyQuote(detailId) }} className="grid size-8 place-items-center rounded-md text-[#607078] hover:bg-[#eaf8f3] hover:text-[#087f68]"><Copy size={15} /></button>}
                        {quote.canDelete && <button type="button" aria-label={`删除 ${displayId ?? ''}`} title="删除报价" onClick={(event) => { event.stopPropagation(); if (detailId) void onDeleteQuote(detailId) }} className="grid size-8 place-items-center rounded-md text-[#a94a36] hover:bg-[#fff7f5]"><Trash2 size={15} /></button>}
                      </div>
                    </td>
                  )}
                </tr>
              )
            })}
            {listWindow.bottomPad > 0 && <tr aria-hidden="true"><td colSpan={quoteColSpan} style={{ height: listWindow.bottomPad, padding: 0 }} /></tr>}
          </tbody>
        </table>
        {pageQuotes.length === 0 && !quoteListError && <p className="px-4 py-14 text-center text-sm text-[#607078]">{quoteListLoading ? <LoadingStatus>正在加载报价列表...</LoadingStatus> : '当前没有符合条件的报价记录。'}</p>}
      </WorkspaceTableScroller>
      <WorkspacePagination page={currentPage} pageSize={pageSize} total={quoteTotal} loading={quoteListLoading} error={quoteListError} onPageChange={onPageChange} onPageSizeChange={onPageSizeChange} />
    </>
  )
}
