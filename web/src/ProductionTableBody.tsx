import type { CSSProperties } from 'react'
import type { useCheckboxDrag } from './useCheckboxDrag'
import { ProductionTableCell } from './ProductionTableCell'
import { useProductionCellActions } from './useProductionCellActions'
import { canCopyProduction } from './productionCopy'
import { ProductionRowActions } from './ProductionRowActions'
import { WorkspaceRowMenuTrigger } from './WorkspaceActionMenu'
import { useWorkspaceActionMenu } from './workspaceActionMenuContext'
import { ProductionRowHeightResizeHandle } from './ProductionRowHeightResizeHandle'
import { useProductionVisibleRows } from './useProductionVisibleRows'
import { workspaceListTextLineCount } from './workspaceListDensity'
import { workspaceStickyClass, workspaceStickyStyle, workspaceStickyTone } from './workspaceStickyColumns'
import { focusAdjacentWorkspaceRow, handleWorkspaceRowClick, handleWorkspaceRowKeyDown, handleWorkspaceSelectCellClick } from './workspaceListViewState'
import type { useProductionRowHeights } from './useProductionRowHeights'
import type { useProductionCellSelection } from './productionCellSelection'
import type { ProductionTableEditing } from './useProductionTableEditing'
import type { ProductionTableFill } from './useProductionTableFill'
import type { ProductionTableAccess } from './productionTableEditing'
import type { ProductionListRecord } from './productionWorkspaceTypes'
import type { WorkspaceField } from './workspaceListModel'
import type { ProductionRowTask } from './productionRowAction'
import type { workspaceFrozenColumnLefts } from './workspaceStickyColumns'

type Props = {
  drag: ReturnType<typeof useCheckboxDrag>
  records: ProductionListRecord[]; visibleColumns: WorkspaceField[]; editAccess: ProductionTableAccess
  rowHeights: ReturnType<typeof useProductionRowHeights>; cellSelection: ReturnType<typeof useProductionCellSelection>
  editing: ProductionTableEditing; fill: ProductionTableFill; frozenColumns: ReturnType<typeof workspaceFrozenColumnLefts>
  selectedIds: Set<string>; focusedRow?: string; focusedField?: string; page: number; pageSize: number
  selectOnlyFromCheckboxColumn: boolean; selectCommentRecord: (id: string, preserveCollapsed?: boolean) => void
  toggleOne: (id: string) => void; showManualCreate: boolean; roleCodes: string[]; currentUnionId?: string | null
  actionsExpanded: boolean; onCopy: (id: string) => void; onAction: (record: ProductionListRecord, task: ProductionRowTask) => void
  onUpdateLabor?: (id: string) => void
  onDetail: (record: ProductionListRecord) => void
  returningRow: string | null
  generatingSkuIds: Set<string>; onGenerateSku: (record: ProductionListRecord) => void
}

export function ProductionTableBody({ drag, records, visibleColumns, editAccess, rowHeights, cellSelection, editing, fill, frozenColumns, selectedIds, focusedRow, focusedField, page, pageSize, selectOnlyFromCheckboxColumn, selectCommentRecord, toggleOne, showManualCreate, roleCodes, currentUnionId, actionsExpanded, onCopy, onAction, onUpdateLabor, onDetail, returningRow, generatingSkuIds, onGenerateSku }: Props) {
  const menu = useWorkspaceActionMenu()
  const actions = useProductionCellActions(editing, fill, cellSelection, selectCommentRecord)
  const cellEditing = { ...editing, ...actions.editing, attachments: { ...editing.attachments, ...actions.attachments } }
  const cellFill = { ...fill, ...actions.fill }
  const activeDraft = editing.active ? editing.drafts[editing.active] : undefined
  const window = useProductionVisibleRows({
    records, pageSize,
    layoutKey: JSON.stringify([visibleColumns, actionsExpanded, records.map((record) => rowHeights.heightOf(record))]),
    needsCompleteRows: Boolean(returningRow || editing.active || editing.hasUnsaved || editing.attachments.editingKey || cellSelection.focusedCell || cellSelection.range || fill.dragging || fill.applying || focusedRow),
  })
  const spacer = (height: number, key: string) => height > 0 ? (
    <tr key={key} aria-hidden="true" data-production-window-spacer style={{ '--production-row-height': `${height}px` } as CSSProperties}>
      <td colSpan={visibleColumns.length + (menu ? 2 : 3)} style={{ height, padding: 0, border: 0 }} />
    </tr>
  ) : null
  return (
              <tbody ref={window.bodyRef}>
                {window.items.map((index) => {
                  if (typeof index !== 'number') return spacer(index.height, index.key)
                  const record = records[index]
                  const rowHeight = rowHeights.heightOf(record)
                  const editingText = activeDraft?.record.id === record.id && activeDraft.editor.kind === 'textarea'
                  const displayRowHeight = editingText ? Math.max(rowHeight, 168) : rowHeight
                  const selected = selectedIds.has(record.id)
                  const stickyTone = workspaceStickyTone({ selected })
                  return (
                    <tr
                      key={record.id}
                      data-production-record={record.id}
                      style={{ '--production-row-height': displayRowHeight + 'px', '--workspace-list-text-lines': workspaceListTextLineCount(displayRowHeight), '--production-sku-lines': Math.max(1, Math.floor((displayRowHeight - 16) / 32)) } as CSSProperties}
                      data-production-focus-row={focusedRow === record.id}
                      data-production-selected-row={selected || undefined}
                      tabIndex={0}
                      className={`group text-text outline-none focus-visible:bg-brand-surface ${selected ? 'bg-brand-surface hover:bg-[#e1f2eb]' : 'hover:bg-surface-muted'}`}
                      onClick={(event) => handleWorkspaceRowClick(event, { onOpen: () => selectCommentRecord(record.id), onToggle: () => { toggleOne(record.id); selectCommentRecord(record.id) } }, selectOnlyFromCheckboxColumn)}
                      onKeyDown={(event) => handleWorkspaceRowKeyDown(event, { onOpen: () => selectCommentRecord(record.id), onActivate: () => { toggleOne(record.id); selectCommentRecord(record.id) }, onMove: (direction) => focusAdjacentWorkspaceRow(event.currentTarget, direction) })}
                    >
                      <td data-production-select={record.id} style={workspaceStickyStyle(frozenColumns.lefts.get('__checkbox'))} className={`${workspaceStickyClass({ tone: stickyTone })}  px-2 text-center`}
                        {...drag(index, cellSelection.clear)}
                        onMouseDown={(event) => {
                          if (event.button !== 0 || event.target !== event.currentTarget) return
                          event.preventDefault()
                          event.currentTarget.querySelector('input')?.focus({ preventScroll: true })
                        }}
                        onClick={(event) => handleWorkspaceSelectCellClick(event, () => toggleOne(record.id))}>
                        <input type="checkbox" aria-label={`选择生产单 ${record.businessId || record.feishuRecordId || record.id}`} checked={selected} onChange={() => toggleOne(record.id)} onClick={(event) => event.stopPropagation()} className="size-4 accent-brand" />
                      </td>
                      <td style={workspaceStickyStyle(frozenColumns.lefts.get('__index'))} className={`${workspaceStickyClass({ last: frozenColumns.lastFrozenId === '__index', tone: stickyTone })}  px-2 text-center tabular-nums text-muted`}><WorkspaceRowMenuTrigger id={record.id} label={record.businessId || record.id}>{(page - 1) * pageSize + index + 1}</WorkspaceRowMenuTrigger><ProductionRowHeightResizeHandle rowLabel={record.businessId || record.sku || record.id} height={rowHeight} disabled={rowHeights.saving.has(record.id)} onPreview={(height) => rowHeights.preview(record.id, height)} onCancel={() => rowHeights.cancel(record.id)} onCommit={(height) => { void rowHeights.save(record, height) }} /></td>
                      {visibleColumns.map((field) => <ProductionTableCell key={field.id} record={record} field={field} access={editAccess} editing={cellEditing} fill={cellFill} actions={actions}
                        skuGeneration={field.id === 'aiGeneratedSku' ? {
                          busy: generatingSkuIds.has(record.id),
                          draftPending: Boolean(editing.drafts[record.id + ':aiGeneratedSku'] && editing.drafts[record.id + ':aiGeneratedSku'].status !== 'saved'),
                          onGenerate: () => onGenerateSku(record),
                        } : undefined}
                        focused={cellSelection.focusedCell?.row === record.id && cellSelection.focusedCell?.field === field.id}
                        focusColumn={focusedField === field.id} focusCell={focusedRow === record.id && focusedField === field.id}
                        rangeSelected={cellSelection.isSelected(record.id, field.id)} selected={selected}
                        left={frozenColumns.lefts.get(field.id)} lastFrozen={frozenColumns.lastFrozenId === field.id} fillState={fill.cellState(field.id, record.id)} />)}
                      <ProductionRowActions expanded={actionsExpanded} onCopy={showManualCreate && canCopyProduction(record, roleCodes, currentUnionId) ? () => onCopy(record.id) : undefined} record={record} selected={selected} rowHeight={displayRowHeight} blockedReason={editing.batchSaving || editing.saving ? '正在保存业务数据，请稍候' : undefined} saveBeforeAction={editing.hasUnsaved} onAction={(task) => onAction(record, task)}
                        onDetail={() => onDetail(record)}
                        onUpdateLabor={onUpdateLabor && currentUnionId && record.handler?.unionId === currentUnionId && record.laborStatus === '审核通过' && !record.voided && record.closeStatus !== '待审核' ? () => onUpdateLabor(record.id) : undefined} />
                    </tr>
                  )
                })}
              </tbody>
  )
}
