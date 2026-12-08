import { Eye, GitFork, History, RefreshCw } from 'lucide-react'
import { useEffect, type CSSProperties, type ReactNode, type RefObject } from 'react'
import { contractUpdateLaborDenial } from '../../shared/contract-export-access'
import { contractCell, contractLeftAligned, contractRightAligned } from './ContractListCell'
import { isWithdrawnContract, withdrawnContractAccentClass, withdrawnListRowTone, type ContractListRecord } from './contractTypes'
import { ProductionColumnResizeHandle } from './ProductionColumnResizeHandle'
import { useContractCellSelection } from './useContractCellSelection'
import { contractMinColumnWidth, type useContractTableColumns } from './useContractTableColumns'
import { WorkspaceRecordTableHead } from './WorkspaceRecordTableHead'
import { WorkspaceRowActionMenu, WorkspaceRowMenuTrigger } from './WorkspaceActionMenu'
import { WorkspaceIconAction } from './WorkspaceActionButton'
import { useWorkspaceActionMenu } from './workspaceActionMenuContext'
import type { WorkspaceField } from './workspaceListModel'
import type { WorkspaceHeaderFilterConfig } from './WorkspaceListControls'
import { workspaceStickyClass, workspaceStickyStyle, workspaceStickyTone, type workspaceFrozenColumnLefts } from './workspaceStickyColumns'

export function ContractReadOnlyTable({ records, fields, columns, viewport, frozenColumns, selectedIds, page, pageSize, rowHeight, checkbox, onToggle, onClearRows, onOpenDetail, onHistory, canUpdateLabor = false, onUpdateLabor, renderHeaderFilter }: {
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
  onOpenDetail: (record: ContractListRecord) => void
  onHistory: (record: ContractListRecord, relationships: boolean) => void
  canUpdateLabor?: boolean
  onUpdateLabor?: (record: ContractListRecord) => void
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
  const actionsDefaultWidth = canUpdateLabor ? 124 : 96
  const width = 96 + (menu ? 0 : columns.widthOf('__actions', actionsDefaultWidth)) + fields.reduce((sum, field) => sum + columns.widthOf(field.id, field.width ?? 128), 0)
  const resize = (field: string, label: string, fallback: number) => <ProductionColumnResizeHandle field={field} label={label} width={columns.widthOf(field, fallback)} minWidth={contractMinColumnWidth(field)} onChange={columns.changeWidth} onReset={columns.resetWidth} />
  return <>
    <span role="status" className="sr-only">{selection.message}</span>
    <table aria-label="合同只读表格" className="contract-workspace-table w-full table-fixed text-[13px]" style={{ width, minWidth: width }} onCopy={selection.onCopy} onPaste={selection.onPaste} onKeyDownCapture={selection.onKeyDown}>
      <colgroup>
        <col style={{ width: 44 }} /><col style={{ width: 52 }} />
        {fields.map((field) => <col key={field.id} style={{ width: columns.widthOf(field.id, field.width ?? 128) }} />)}
        {!menu && <col style={{ width: columns.widthOf('__actions', actionsDefaultWidth) }} />}
      </colgroup>
      <WorkspaceRecordTableHead fields={fields} checkbox={<span onPointerDown={selection.clear}>{checkbox}</span>} frozenColumns={frozenColumns} renderHeaderFilter={renderHeaderFilter} onSelectColumn={selection.selectColumn} renderColumnResize={(field) => resize(field.id, field.label, field.width ?? 128)} actionsResizeHandle={resize('__actions', '操作', actionsDefaultWidth)} showActions />
      <tbody>
        {records.map((record, index) => {
          const selected = selectedIds.has(record.id)
          const withdrawn = isWithdrawnContract(record.contractStatus)
          const tone = workspaceStickyTone({ selected, withdrawn })
          const label = record.sku || record.businessId || record.feishuRecordId || record.id
          const rowCanUpdateLabor = Boolean(canUpdateLabor && onUpdateLabor && !contractUpdateLaborDenial(record.laborStatus, record.contractStatus, record.hasLaborRecord !== false))
          return <tr key={record.id} data-production-record={record.id} data-withdrawn={withdrawn || undefined} data-selected={selected || undefined} style={{ '--contract-row-height': rowHeight + 'px' } as CSSProperties} className={`group text-text ${withdrawnListRowTone({ withdrawn, selected }).row}`}>
            <td style={workspaceStickyStyle(frozenColumns.lefts.get('__checkbox'))} className={`${workspaceStickyClass({ tone })} ${withdrawn ? withdrawnContractAccentClass : ''} px-2 text-center`} onClick={() => { selection.clear(); onToggle(record.id) }}>
              <input type="checkbox" aria-label={`选择合同记录 ${record.businessId || record.feishuRecordId || record.id}`} checked={selected} onChange={() => { selection.clear(); onToggle(record.id) }} onClick={(event) => event.stopPropagation()} className="size-4 accent-brand" />
            </td>
            <td style={workspaceStickyStyle(frozenColumns.lefts.get('__index'))} className={`${workspaceStickyClass({ last: frozenColumns.lastFrozenId === '__index', tone })} px-2 text-center tabular-nums text-muted`}><WorkspaceRowMenuTrigger id={record.id} label={label}>{(page - 1) * pageSize + index + 1}</WorkspaceRowMenuTrigger></td>
            {fields.map((field, column) => <td key={field.id} tabIndex={0} aria-readonly="true" data-production-field={field.id} data-range-selected={selection.isSelected(index, column) || undefined} data-active-cell={selection.range?.focus.row === record.id && selection.range.focus.field === field.id || undefined} onPointerDown={(event) => selection.onPointerDown(event, record.id, field.id)} onPointerEnter={() => selection.onPointerEnter(record.id, field.id)} style={workspaceStickyStyle(frozenColumns.lefts.get(field.id))} className={`${frozenColumns.lefts.has(field.id) ? workspaceStickyClass({ last: frozenColumns.lastFrozenId === field.id, tone }) : 'relative'} max-w-0 border-r border-[#e4ecef] px-2 align-middle outline-none ${contractRightAligned.has(field.id) ? 'text-right font-semibold tabular-nums text-ink' : contractLeftAligned.has(field.id) ? 'text-left' : 'text-center'} text-sm text-muted`}>
              <div className="contract-row-cell"><div className="contract-row-cell-scroll">{contractCell(field.id, record)}</div></div>
            </td>)}
            <WorkspaceRowActionMenu id={record.id} documentNo={record.businessId} sku={record.sku} cell={(contents) => <td data-production-actions style={{ position: 'sticky', right: 0, zIndex: 5 }} className={`${withdrawnListRowTone({ withdrawn, selected }).action} border-l border-border-subtle px-2 text-center align-middle`}><div className="flex items-center justify-center gap-1">{contents}</div></td>}>
              {rowCanUpdateLabor && <WorkspaceIconAction menuLabel="更新工费" aria-label={`更新工费 ${label}`} title="更新工费" onClick={() => onUpdateLabor?.(record)} className="inline-grid size-8 shrink-0 place-items-center rounded-md text-[#52666d] hover:bg-[#e8f5f1] hover:text-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"><RefreshCw size={15} /></WorkspaceIconAction>}
              <WorkspaceIconAction menuLabel="查看详情" aria-label={`查看合同详情 ${label}`} title="查看详情" onClick={() => onOpenDetail(record)} className="inline-grid size-8 shrink-0 place-items-center rounded-md text-[#52666d] hover:bg-[#e8f5f1] hover:text-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"><Eye size={16} /></WorkspaceIconAction>
              <WorkspaceIconAction menuLabel="历史记录" aria-label={`单据关系与历史 ${label}`} title={menu ? '历史记录' : '单据关系与历史'} onClick={() => onHistory(record, !menu)} className="inline-grid size-8 shrink-0 place-items-center rounded-md text-[#52666d] hover:bg-[#e8f5f1] hover:text-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand">{menu ? <History size={16} aria-hidden="true" /> : <GitFork size={16} aria-hidden="true" />}</WorkspaceIconAction>
              {menu && <WorkspaceIconAction menuLabel="单据关系" onClick={() => onHistory(record, true)}><GitFork size={16} aria-hidden="true" /></WorkspaceIconAction>}
            </WorkspaceRowActionMenu>
          </tr>
        })}
      </tbody>
    </table>
  </>
}
