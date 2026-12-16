import { LoadingStatus } from './LoadingStatus'
import { WorkspaceHeaderCell, WorkspaceTableHead } from './WorkspaceTableHead'
import { Copy, Eye, FileOutput, Send, Trash2 } from 'lucide-react'
import type { ReactNode, RefObject, UIEvent } from 'react'
import { useWorkspaceTableWindow } from './tableWindow'
import { workspaceListRowHeightClass } from './workspaceListDensity'
import type { QuoteRow } from './quoteTypes'
import { QuoteTypeIcon, quoteTableColumns, type QuoteColumnId } from './QuoteListControls'
import { WorkspaceHeaderFilterCell, WorkspacePagination, type WorkspaceHeaderFilterConfig } from './WorkspaceListControls'
import { WorkspaceTableScroller } from './WorkspaceTableScroller'
import { workspaceFrozenColumnLefts, workspaceStickyClass, workspaceStickyStyle, workspaceStickyTone } from './workspaceStickyColumns'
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
import { DocumentHistoryButton } from './DocumentHistoryButton'
import { WorkspaceIconAction } from './WorkspaceActionButton'
import { WorkspaceRowActionMenu, WorkspaceRowMenuTrigger } from './WorkspaceActionMenu'
import { useWorkspaceActionMenu } from './workspaceActionMenuContext'

export const quoteActionsWidth = (includeWorkflowActions: boolean) => includeWorkflowActions ? 156 : 52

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
  quoteListLoading,
  quoteListError,
  selectOnlyFromCheckboxColumn,
  onToggleSelection,
  onOpenQuote,
  onActivateQuote,
  onOpenProductionOrder,
  onCopyQuote,
  onDeleteQuote,
  renderRowWorkflowMenu,
  onExportQuote,
  onPageChange,
  onPageSizeChange,
  renderHeaderFilter,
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
  quoteListLoading: boolean
  quoteListError?: string | null
  selectOnlyFromCheckboxColumn: boolean
  onToggleSelection: (id: string) => void
  onOpenQuote: (quote: QuoteRow) => void
  onActivateQuote: (quote: QuoteRow) => void
  onOpenProductionOrder: (quote: QuoteRow) => void
  onCopyQuote: (detailId: string) => void
  onDeleteQuote: (detailId: string) => void
  renderRowWorkflowMenu: (quote: QuoteRow, detailId: string) => ReactNode
  onExportQuote: (detailId: string) => void
  onPageChange: (page: number) => void
  onPageSizeChange: (pageSize: number) => void
  renderHeaderFilter?: (field: QuoteColumnId) => WorkspaceHeaderFilterConfig | undefined
}) {
  const listWindow = useWorkspaceTableWindow({
    scrollerRef: tableRef,
    rowCount: pageQuotes.length,
    rowHeight,
    pageVerticalScroll,
  })
  const menu = useWorkspaceActionMenu()
  const actionsWidth = quoteActionsWidth(showQuoteActions)
  const quoteColSpan = (menu ? 2 : 3) + visibleColumns.length
  return (
    <>
      <WorkspaceTableScroller scrollerRef={tableRef} pageVerticalScroll={pageVerticalScroll} onScroll={onTableScroll}>
        <table className="w-full table-fixed text-sm" style={{ minWidth: quoteTableMinWidth - (menu ? actionsWidth : 0) }}>
          <colgroup>
            <col style={{ width: 44 }} />
            <col style={{ width: 52 }} />
            {visibleColumns.map((columnId) => <col key={columnId} style={{ width: quoteTableColumns.find((column) => column.id === columnId)?.width }} />)}
            {!menu && <col style={{ width: actionsWidth }} />}
          </colgroup>
          <WorkspaceTableHead>
              <WorkspaceHeaderCell scope="col" style={workspaceStickyStyle(frozenColumns.lefts.get('__checkbox'))} className={`${workspaceStickyClass({ header: true, last: frozenColumns.lastFrozenId === '__checkbox' })} h-[42px] border-b border-border px-2 text-center`}>
                <WorkspaceSelectAllCheckbox snapshot={headerSelection.snapshot} noun="报价" disabled={pageQuoteIds.length === 0} workspace="quote" checkboxName="选择当前页报价" onToggle={headerSelection.cycle} />
              </WorkspaceHeaderCell>
              <WorkspaceHeaderCell scope="col" style={workspaceStickyStyle(frozenColumns.lefts.get('__index'))} className={`${workspaceStickyClass({ header: true, last: frozenColumns.lastFrozenId === '__index' })} h-[42px] border-b border-border px-2 text-center text-xs font-semibold text-muted`}>#</WorkspaceHeaderCell>
              {visibleColumns.map((columnId) => {
                const column = quoteTableColumns.find((item) => item.id === columnId)!
                const frozenLeft = frozenColumns.lefts.get(columnId)
                const headerClassName = `${frozenLeft == null ? 'sticky top-0 z-[3] bg-surface-muted' : workspaceStickyClass({ header: true, last: frozenColumns.lastFrozenId === columnId })} h-[42px] whitespace-nowrap border-b border-border px-2 text-center text-xs font-semibold text-muted`
                return (
                  <WorkspaceHeaderFilterCell key={columnId} field={columnId} headerFilter={renderHeaderFilter?.(columnId)} data-workspace-column={columnId} scope="col" style={workspaceStickyStyle(frozenLeft)} className={headerClassName}>
                    <div className="inline-flex items-center justify-center gap-[5px]">
                      <span className="shrink-0 text-muted"><QuoteTypeIcon column={column} size={14} /></span>
                      <span className="whitespace-nowrap">{column.label}</span>
                    </div>
                  </WorkspaceHeaderFilterCell>
                )
              })}
                {!menu && <WorkspaceHeaderCell scope="col" className="sticky top-0 right-0 z-[5] h-[42px] border-b border-border bg-surface-muted px-2 text-center text-xs font-semibold text-muted shadow-[-1px_0_0_#dce5e6]">
                  <span className="inline-flex items-center justify-center gap-[5px] whitespace-nowrap"><Eye size={14} aria-hidden="true" className="text-muted" /><span>操作</span></span>
                </WorkspaceHeaderCell>}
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
                  data-selected={selected || undefined}
                  data-urgent={urgent ? 'true' : undefined}
                  title={recognizing ? QUOTE_RECOGNITION_BLOCKED_MESSAGE : undefined}
                  onClick={(event) => { if (!detailId || recognizing) return; handleWorkspaceRowClick(event, { onOpen: () => onOpenQuote(quote), onToggle: () => onToggleSelection(detailId) }, selectOnlyFromCheckboxColumn) }}
                  onDoubleClick={() => { if (!detailId || recognizing) return; handleWorkspaceRowDoubleClick(selectOnlyFromCheckboxColumn, () => onOpenQuote(quote)) }}
                  onKeyDown={(event) => { if (!detailId || recognizing) return; handleWorkspaceRowKeyDown(event, { onOpen: () => onOpenQuote(quote), onActivate: () => onActivateQuote(quote), onMove: (direction) => focusAdjacentWorkspaceRow(event.currentTarget, direction) }) }}
                  className={`group text-text outline-none focus-visible:bg-brand-surface focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand ${recognizing ? 'cursor-not-allowed' : 'cursor-pointer'} ${rowTone}`}
                >
                  <td {...headerSelection.drag(index)} style={workspaceStickyStyle(frozenColumns.lefts.get('__checkbox'))} className={`${workspaceStickyClass({ last: frozenColumns.lastFrozenId === '__checkbox', tone: stickyTone })} ${urgent ? urgentListAccentClass : ''} ${workspaceListRowHeightClass(rowHeight)} px-2 py-2 text-center align-middle`} onClick={(event) => handleWorkspaceSelectCellClick(event, () => { if (detailId && (!recognizing || selected)) onToggleSelection(detailId) })}>
                    <input type="checkbox" aria-label={`选择报价 ${displayId ?? quote.item}`} checked={selected} disabled={!detailId || (recognizing && !selected)} title={recognizing ? '识别未完成，不能提交审核' : undefined} onChange={() => { if (detailId && (!recognizing || selected)) onToggleSelection(detailId) }} onClick={(event) => event.stopPropagation()} className="size-4 accent-brand" />
                  </td>
                  <td style={workspaceStickyStyle(frozenColumns.lefts.get('__index'))} className={`${workspaceStickyClass({ last: frozenColumns.lastFrozenId === '__index', tone: stickyTone })} ${workspaceListRowHeightClass(rowHeight)} px-2 py-2 text-center align-middle tabular-nums text-muted`}><WorkspaceRowMenuTrigger id={detailId ?? quote.item} label={displayId ?? quote.item}>{(currentPage - 1) * pageSize + index + 1}</WorkspaceRowMenuTrigger></td>
                  {visibleColumns.map((columnId) => {
                    const frozenLeft = frozenColumns.lefts.get(columnId)
                    return (
                      <td key={columnId} style={workspaceStickyStyle(frozenLeft)} className={`${frozenLeft == null ? '' : `${workspaceStickyClass({ last: frozenColumns.lastFrozenId === columnId, tone: stickyTone })} `}${workspaceListRowHeightClass(rowHeight)} px-2 py-2 align-middle ${columnId === 'materialStyle' ? 'max-w-0 ' : ''}${columnId === 'description' ? 'text-left' : 'text-center'} text-sm`}>
                        {renderQuoteCell(columnId, quote, nowMs)}
                      </td>
                    )
                  })}
                    <WorkspaceRowActionMenu id={detailId ?? quote.item} documentNo={quote.businessId} sku={quote.sku} cell={(contents) => <td className={`sticky right-0 z-[2] ${workspaceListRowHeightClass(rowHeight)} px-2 py-2 text-right align-middle shadow-[-1px_0_0_var(--color-border),-4px_0_10px_-4px_rgb(31_35_41/0.12)] ${actionTone}`}><div className="inline-flex items-center gap-1">{contents}</div></td>}>
                        {(!menu || menu.mode !== 'row-batch') && showQuoteActions && canCreateProductionOrder && quote.status === '审核通过' && <WorkspaceIconAction menuLabel="转生产单" accent aria-label="转生产单" title="转生产单" onClick={(event) => { event.stopPropagation(); void onOpenProductionOrder(quote) }} className="grid size-8 place-items-center rounded-md text-brand hover:bg-[#eaf8f3]"><Send size={15} /></WorkspaceIconAction>}
                        {menu && <>
                          {menu.mode !== 'row-batch' && detailId && renderRowWorkflowMenu(quote, detailId)}
                          <WorkspaceIconAction menuLabel="查看详情" disabled={!detailId || recognizing} onClick={() => onOpenQuote(quote)}><Eye size={15} aria-hidden="true" /></WorkspaceIconAction>
                          {menu.mode !== 'row-batch' && detailId && <WorkspaceIconAction menuLabel="导出本单 Excel" disabled={recognizing} onClick={() => onExportQuote(detailId)}><FileOutput size={15} aria-hidden="true" /></WorkspaceIconAction>}
                        </>}
                        {(!menu || menu.mode !== 'row-batch') && showQuoteActions && <>
                          {quote.canCopy && <WorkspaceIconAction menuLabel="复制本单" aria-label={`复制 ${displayId ?? ''}`} title="复制报价" onClick={(event) => { event.stopPropagation(); if (detailId) void onCopyQuote(detailId) }} className="grid size-8 place-items-center rounded-md text-muted hover:bg-[#eaf8f3] hover:text-brand"><Copy size={15} /></WorkspaceIconAction>}
                          {quote.canDelete && <WorkspaceIconAction menuLabel="删除本单" danger aria-label={`删除 ${displayId ?? ''}`} title="删除报价" onClick={(event) => { event.stopPropagation(); if (detailId) void onDeleteQuote(detailId) }} className="grid size-8 place-items-center rounded-md text-[#a94a36] hover:bg-[#fff7f5]"><Trash2 size={15} /></WorkspaceIconAction>}
                        </>}
                        {quote.localId && detailId && <DocumentHistoryButton record={{ kind: 'quotation', id: quote.localId, businessId: quote.businessId ?? null }} historyId={detailId} />}
                    </WorkspaceRowActionMenu>
                </tr>
              )
            })}
            {listWindow.bottomPad > 0 && <tr aria-hidden="true"><td colSpan={quoteColSpan} style={{ height: listWindow.bottomPad, padding: 0 }} /></tr>}
          </tbody>
        </table>
        {pageQuotes.length === 0 && !quoteListError && <p className="px-4 py-14 text-center text-sm text-muted">{quoteListLoading ? <LoadingStatus>正在加载报价列表...</LoadingStatus> : '当前没有符合条件的报价记录。'}</p>}
      </WorkspaceTableScroller>
      <WorkspacePagination page={currentPage} pageSize={pageSize} total={quoteTotal} loading={quoteListLoading} error={quoteListError} onPageChange={onPageChange} onPageSizeChange={onPageSizeChange} />
    </>
  )
}
