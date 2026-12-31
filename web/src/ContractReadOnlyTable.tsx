import { GitFork, History, Send } from 'lucide-react'
import { memo, useEffect, useState, type CSSProperties, type ReactNode, type RefObject } from 'react'
import { contractCell, contractLeftAligned, contractRightAligned } from './ContractListCell'
import { CONTRACT_ISSUE_ACTION, CONTRACT_ISSUE_LABEL, CONTRACT_ISSUE_RESULT, isWithdrawnContract, withdrawnContractAccentClass, withdrawnListRowTone, type ContractListRecord } from './contractTypes'
import { ProductionColumnResizeHandle } from './ProductionColumnResizeHandle'
import { PRODUCTION_MAX_COLUMN_WIDTH } from './productionColumnWidths'
import { useContractCellSelection } from './useContractCellSelection'
import type { useCheckboxDrag } from './useCheckboxDrag'
import { contractMinColumnWidth, type useContractTableColumns } from './useContractTableColumns'
import { WorkspaceRecordTableHead } from './WorkspaceRecordTableHead'
import { WorkspaceRowActionMenu, WorkspaceRowMenuTrigger } from './WorkspaceActionMenu'
import { WorkspaceActionButton, WorkspaceIconAction } from './WorkspaceActionButton'
import { useWorkspaceActionMenu } from './workspaceActionMenuContext'
import type { WorkspaceField } from './workspaceListModel'
import type { WorkspaceHeaderFilterConfig } from './WorkspaceListControls'
import { workspaceStickyClass, workspaceStickyStyle, workspaceStickyTone, type workspaceFrozenColumnLefts } from './workspaceStickyColumns'

const ContractCellContent = memo(function ContractCellContent({ field, record }: { field: string; record: ContractListRecord }) {
  return <div className="contract-row-cell"><div className="contract-row-cell-scroll">{contractCell(field, record)}</div></div>
})

export function ContractReadOnlyTable({ drag, records, fields, columns, viewport, frozenColumns, selectedIds, page, pageSize, rowHeight, checkbox, onToggle, onClearRows, onHistory, canIssue, issueUnavailable, onIssue, renderHeaderFilter }: {
  drag: ReturnType<typeof useCheckboxDrag>
  records: ContractListRecord[]
  fields: WorkspaceField[]
  columns: ReturnType<typeof useContractTableColumns>
  viewport: RefObject<HTMLDivElement | null>
  frozenColumns: ReturnType<typeof workspaceFrozenColumnLefts>
  selectedIds: ReadonlySet<string>
  page: number; pageSize: number; rowHeight: number
  checkbox: ReactNode
  onToggle: (id: string) => void
  onClearRows: () => void
  onHistory: (record: ContractListRecord, relationships: boolean) => void
  canIssue: (record: ContractListRecord) => boolean
  issueUnavailable: boolean
  onIssue: (record: ContractListRecord) => void
  renderHeaderFilter?: (field: WorkspaceField) => WorkspaceHeaderFilterConfig | undefined
}) {
  const menu = useWorkspaceActionMenu()
  const selection = useContractCellSelection(records, fields.map((field) => field.id), viewport, onClearRows)
  useEffect(() => {
    const table = viewport.current?.querySelector('table')
    const scrollCell = (event: WheelEvent) => {
      if (event.ctrlKey || event.shiftKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return
      const content = event.target instanceof Element ? event.target.closest<HTMLElement>('.contract-row-cell-scroll') : null
      if (content && (event.deltaY < 0 ? content.scrollTop > 0 : content.scrollTop + content.clientHeight < content.scrollHeight)) event.stopPropagation()
    }
    table?.addEventListener('wheel', scrollCell)
    return () => table?.removeEventListener('wheel', scrollCell)
  }, [viewport])
  const [viewportWidth, setViewportWidth] = useState(0)
  useEffect(() => {
    const scroller = viewport.current
    if (!scroller) return
    const update = () => setViewportWidth(scroller.clientWidth)
    update()
    const observer = new ResizeObserver(update)
    observer.observe(scroller)
    return () => observer.disconnect()
  }, [viewport])
  const frozenRight = fields.reduce((right, field) => {
    const left = frozenColumns.lefts.get(field.id)
    return left == null ? right : Math.max(right, left + columns.widthOf(field.id, field.width ?? 128))
  }, 96)
  const minActionsWidth = contractMinColumnWidth('__actions')
  const configuredActionsWidth = columns.widthOf('__actions', 216)
  const availableActionsWidth = viewportWidth > 0 ? viewportWidth - frozenRight - 36 : PRODUCTION_MAX_COLUMN_WIDTH
  const maxActionsWidth = Math.max(minActionsWidth, Math.min(PRODUCTION_MAX_COLUMN_WIDTH, availableActionsWidth))
  const actionsWidth = menu ? 0 : Math.min(configuredActionsWidth, maxActionsWidth)
  const width = 96 + actionsWidth + fields.reduce((sum, field) => sum + columns.widthOf(field.id, field.width ?? 128), 0)
  const resize = (field: string, label: string, fallback: number) => <ProductionColumnResizeHandle field={field} label={label} width={columns.widthOf(field, fallback)} minWidth={contractMinColumnWidth(field)} onChange={columns.changeWidth} onReset={columns.resetWidth} />
  return <>
    <span role="status" className="sr-only">{selection.message}</span>
    <table aria-label="合同只读表格" className="contract-workspace-table w-full table-fixed text-sm" style={{ width, minWidth: width }} onCopy={selection.onCopy} onPaste={selection.onPaste} onKeyDownCapture={selection.onKeyDown}>
      <colgroup>
        <col style={{ width: 44 }} /><col style={{ width: 52 }} />
        {fields.map((field) => <col key={field.id} style={{ width: columns.widthOf(field.id, field.width ?? 128) }} />)}
        {!menu && <col style={{ width: actionsWidth }} />}
      </colgroup>
      <WorkspaceRecordTableHead fields={fields} checkbox={<span onPointerDown={selection.clear}>{checkbox}</span>} frozenColumns={frozenColumns} renderHeaderFilter={renderHeaderFilter} onSelectColumn={selection.selectColumn} renderColumnResize={(field) => resize(field.id, field.label, field.width ?? 128)} actionsResizeHandle={
        <ProductionColumnResizeHandle field="__actions" label="操作" width={actionsWidth} minWidth={minActionsWidth} maxWidth={maxActionsWidth}
          onChange={(field, next) => columns.changeWidth(field, Math.min(next, maxActionsWidth))} onReset={columns.resetWidth} />
      } showActions />
      <tbody>
        {records.map((record, index) => {
          const selected = selectedIds.has(record.id)
          const withdrawn = isWithdrawnContract(record.contractStatus)
          const tone = workspaceStickyTone({ selected, withdrawn })
          const label = record.sku || record.businessId || record.feishuRecordId || record.id
          return <tr key={record.id} data-production-record={record.id} data-withdrawn={withdrawn || undefined} data-selected={selected || undefined} style={{ '--contract-row-height': rowHeight + 'px' } as CSSProperties} className={`group text-text ${withdrawnListRowTone({ withdrawn, selected }).row}`}>
            <td {...drag(index, selection.clear)} style={workspaceStickyStyle(frozenColumns.lefts.get('__checkbox'))} className={`${workspaceStickyClass({ tone })} ${withdrawn ? withdrawnContractAccentClass : ''} px-2 text-center`} onClick={() => { selection.clear(); onToggle(record.id) }}>
              <input type="checkbox" aria-label={`选择合同记录 ${record.businessId || record.feishuRecordId || record.id}`} checked={selected} onChange={() => { selection.clear(); onToggle(record.id) }} onClick={(event) => event.stopPropagation()} className="size-4 accent-brand" />
            </td>
            <td style={workspaceStickyStyle(frozenColumns.lefts.get('__index'))} className={`${workspaceStickyClass({ last: frozenColumns.lastFrozenId === '__index', tone })} px-2 text-center tabular-nums text-muted`}><WorkspaceRowMenuTrigger id={record.id} label={label}>{(page - 1) * pageSize + index + 1}</WorkspaceRowMenuTrigger></td>
            {fields.map((field, column) => <td key={field.id} tabIndex={0} aria-readonly="true" data-production-field={field.id} data-range-selected={selection.isSelected(index, column) || undefined} data-active-cell={selection.range?.focus.row === record.id && selection.range.focus.field === field.id || undefined} onPointerDown={(event) => selection.onPointerDown(event, record.id, field.id)} onPointerEnter={() => selection.onPointerEnter(record.id, field.id)} style={workspaceStickyStyle(frozenColumns.lefts.get(field.id))} className={`${frozenColumns.lefts.has(field.id) ? workspaceStickyClass({ last: frozenColumns.lastFrozenId === field.id, tone }) : 'relative'} max-w-0 border-r border-border-subtle px-2 align-middle outline-none ${contractRightAligned.has(field.id) ? 'text-right font-semibold tabular-nums text-ink' : contractLeftAligned.has(field.id) ? 'text-left' : 'text-center'} text-sm text-muted`}>
              <ContractCellContent field={field.id} record={record} />
            </td>)}
            <WorkspaceRowActionMenu id={record.id} documentNo={record.businessId} sku={record.sku} cell={(contents) => <td data-production-actions style={{ position: 'sticky', right: 0, zIndex: 2 }} className={`${withdrawnListRowTone({ withdrawn, selected }).action} px-2 text-center align-middle shadow-[-1px_0_0_var(--color-border),-4px_0_10px_-4px_rgb(31_35_41/0.12)]`}><div className="flex min-w-0 items-center gap-1">{contents}</div></td>}>
              {canIssue(record) && <WorkspaceActionButton icon={menu || actionsWidth >= 208 ? Send : undefined} iconSize={15} variant="primary" size="sm"
                className="h-auto! min-h-8 min-w-0 max-w-[calc(100%-2.25rem)] whitespace-normal px-1! py-1! text-center leading-tight [&>svg]:shrink-0"
                aria-label={menu ? undefined : `${CONTRACT_ISSUE_LABEL} ${label}`} disabled={issueUnavailable} onClick={() => onIssue(record)}>
                {menu ? CONTRACT_ISSUE_LABEL : <span className="flex min-w-0 flex-wrap justify-center">
                  <span className="whitespace-nowrap">{CONTRACT_ISSUE_ACTION}</span>
                  <span className="whitespace-nowrap">{CONTRACT_ISSUE_RESULT}</span>
                </span>}
              </WorkspaceActionButton>}
              <WorkspaceIconAction menuLabel="历史记录" aria-label={`单据关系与历史 ${label}`} title={menu ? '历史记录' : '单据关系与历史'} onClick={() => onHistory(record, !menu)} className="ml-auto inline-grid size-8 shrink-0 place-items-center rounded-md text-[#52666d] hover:bg-[#e8f5f1] hover:text-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand">{menu ? <History size={16} aria-hidden="true" /> : <GitFork size={16} aria-hidden="true" />}</WorkspaceIconAction>
              {menu && <WorkspaceIconAction menuLabel="单据关系" onClick={() => onHistory(record, true)}><GitFork size={16} aria-hidden="true" /></WorkspaceIconAction>}
            </WorkspaceRowActionMenu>
          </tr>
        })}
      </tbody>
    </table>
  </>
}
