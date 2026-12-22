import { memo } from 'react'
import { ProductionEditableCell } from './ProductionEditableCell'
import { productionCell } from './ProductionListCell'
import type { ProductionAttachmentCellEdit } from './ProductionListAttachments'
import { productionTableUploadSlot } from './productionTableFieldPolicy'
import { productionCellEditor, type ProductionTableAccess } from './productionTableEditing'
import { productionLeftAlignedFields, type ProductionListRecord } from './productionWorkspaceTypes'
import { workspaceStickyClass, workspaceStickyStyle, workspaceStickyTone } from './workspaceStickyColumns'
import type { WorkspaceField } from './workspaceListModel'
import type { ProductionTableEditing } from './useProductionTableEditing'
import type { ProductionTableFill } from './useProductionTableFill'
import type { ProductionCellActions } from './useProductionCellActions'

type Props = {
  record: ProductionListRecord; field: WorkspaceField; access: ProductionTableAccess
  editing: ProductionTableEditing; fill: ProductionTableFill; actions: ProductionCellActions
  focused: boolean; focusColumn: boolean; focusCell: boolean; rangeSelected: boolean
  selected: boolean; left?: number; lastFrozen: boolean; fillState: string
  skuGeneration?: { busy: boolean; draftPending: boolean; onGenerate: () => void }
}

function TableCell({ record, field, access, editing, fill, actions, focused, focusColumn, focusCell, rangeSelected, selected, left, lastFrozen, fillState, skuGeneration }: Props) {
  const uploadSlot = productionTableUploadSlot(field.id, record, access)
  const pending = editing.attachments.drafts[record.id + ':' + field.id]
  const attachmentEdit = uploadSlot ? {
    removedFileTokens: new Set(pending?.removals.map((item) => item.fileToken) ?? []),
    disabled: editing.batchSaving || editing.saving > 0,
    onToggleRemoval: (file: import('./productionWorkspaceTypes').ProductionAttachment) => editing.attachments.toggleRemoval(record, field.id, field.label, uploadSlot, file),
  } satisfies ProductionAttachmentCellEdit : undefined
  const fillStyle = fillState ? { backgroundColor: fillState === 'blocked' ? '#fff2e8' : '#e5f5ed', boxShadow: 'inset 0 0 0 ' + (fillState === 'source' ? '2px' : '1px') + (fillState === 'blocked' ? ' #e8b98e' : ' #21a380') } : {}
  return <td tabIndex={-1} data-production-field={field.id} data-production-active-cell={focused || undefined}
    onClick={(event) => { event.stopPropagation(); actions.comment(record.id) }}
    data-production-focus-column={focusColumn} data-production-focus-cell={focusCell}
    data-production-range-selected={rangeSelected || undefined}
    data-production-readonly={!productionCellEditor(field.id, record, access) && !uploadSlot}
    title={uploadSlot ? '选中此格后按 Ctrl+V / ⌘V 粘贴文件，点击页面保存按钮后提交' : undefined}
    data-production-fill={fillState}
    onPointerDown={(event) => actions.pointerDown(event, record.id, field.id)} onPointerEnter={() => actions.pointerEnter(record.id, field.id)}
    style={{ ...workspaceStickyStyle(left), position: left !== undefined ? 'sticky' : 'relative', ...fillStyle }}
    className={`${left !== undefined ? `${workspaceStickyClass({ last: lastFrozen, tone: workspaceStickyTone({ selected }) })} ` : ''} border-b border-r border-[#e4ecef] data-[production-range-selected=true]:bg-[#dff4ee] data-[production-range-selected=true]:text-[#234d42] data-[production-paste-target=true]:outline data-[production-paste-target=true]:outline-2 data-[production-paste-target=true]:-outline-offset-2 data-[production-paste-target=true]:outline-brand group/fill max-w-0 px-2 align-middle ${productionLeftAlignedFields.has(field.id) ? 'text-left' : 'text-center'} text-sm text-muted`}>
    <div className="production-row-cell"><div className="production-row-cell-scroll">
      <ProductionEditableCell onClear={() => actions.clear(record.id, field.id)} field={field.id} label={field.label} record={record} access={access} editing={editing} fill={fill} focused={focused}>
        {productionCell(field.id, record, attachmentEdit, skuGeneration && { ...skuGeneration, disabled: editing.batchSaving || editing.saving > 0 || fill.applying })}
      </ProductionEditableCell>
    </div></div>
  </td>
}

// Every consumed visual state is compared. Functions reaching the editor and
// attachment controls are the stable, latest-state delegates above.
export const ProductionTableCell = memo(TableCell, (previous, next) => {
  const { editing: a, fill: af, ...ap } = previous
  const { editing: b, fill: bf, ...bp } = next
  if ((Object.keys(ap) as Array<keyof typeof ap>).some((key) => ap[key] !== bp[key])) return false
  const key = next.record.id + ':' + next.field.id
  return a.drafts[key] === b.drafts[key] && (a.active === key) === (b.active === key)
    && a.batchSaving === b.batchSaving && a.saving === b.saving
    && a.attachments.drafts[key] === b.attachments.drafts[key]
    && a.attachments.editingKey === b.attachments.editingKey
    && af.applying === bf.applying
})
