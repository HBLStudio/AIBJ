import { forwardRef, useEffect, useImperativeHandle, useMemo, useState } from 'react'
import { Save, Undo2, Redo2 } from 'lucide-react'
import { useProductionTableEditing } from './useProductionTableEditing'
import { useProductionScopedTableChoices } from './productionScopedTableChoices'
import { productionCellEditor, productionCellInputValue } from './productionTableEditing'
import { productionTableReadOnlyReason, productionTableUploadSlot } from './productionTableFieldPolicy'
import { productionColumnOwnership } from './productionColumnOwnership'
import { productionAttachmentFiles } from './productionAttachmentClear'
import { productionFieldValue, productionFields, productionPayloadText, type ProductionDetail } from './productionWorkspaceTypes'
import { ProductionListAttachments } from './ProductionListAttachments'
import { ProductionAttachmentDraftCell } from './ProductionAttachmentDraftCell'
import { useUnsavedChangesWarning } from './useUnsavedChangesWarning'
import { UnsavedChangesDialog } from './UnsavedChangesDialog'
import { UiButton } from './UiButton'

export type ProductionScopedFieldsHandle = { save: () => Promise<boolean> }

/** Reuse the list's field policies, save endpoints, original-image lists and retry receipts on phones. */
export const ProductionScopedFields = forwardRef<ProductionScopedFieldsHandle, { detail: ProductionDetail; onSaved: () => Promise<unknown>; disabled: boolean; onStateChange?: (state: { dirty: boolean; busy: boolean }) => void }>(
  function ProductionScopedFields({ detail, onSaved, disabled, onStateChange }, ref) {
    const records = useMemo(() => [{ ...detail, businessSku: detail.sku,
      followerSku: productionPayloadText(detail.payload, 'followerSku'),
      followerRequirements: productionPayloadText(detail.payload, 'followerRequirements'),
    }], [detail])
    const record = records[0]
    const baseAccess = useMemo(() => ({
      roleCodes: ['workspace_editor'], permissions: { createManual: false,
        editSalesFields: detail.canEditSalesFields === true, editFollowerFields: detail.canEditFollowerFields === true, actions: [] },
    }), [detail.canEditSalesFields, detail.canEditFollowerFields])
    const choices = useProductionScopedTableChoices(baseAccess, records)
    const access = { ...baseAccess, choices: choices.choices }
    const editing = useProductionTableEditing(onSaved, records, JSON.stringify(baseAccess))
    const busy = disabled || editing.batchSaving || editing.saving > 0
    useEffect(() => { onStateChange?.({ dirty: editing.hasUnsaved, busy }) }, [onStateChange, editing.hasUnsaved, busy])
    const warning = useUnsavedChangesWarning(editing.hasUnsaved && !busy)
    const [confirmDiscard, setConfirmDiscard] = useState(false)
    useImperativeHandle(ref, () => ({ save: () => editing.saveAll() }))
    return <section aria-label="生产资料维护" className="mt-4 min-w-0 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-sm font-semibold">生产资料维护</h3>
        {editing.hasUnsaved && <div className="flex flex-wrap gap-2">
          <UiButton icon={Undo2} aria-label="撤销资料修改" disabled={busy || !editing.canUndo} onClick={() => editing.undo()} />
          <UiButton icon={Redo2} aria-label="重做资料修改" disabled={busy || !editing.canRedo} onClick={() => editing.redo()} />
          <UiButton disabled={busy} onClick={() => setConfirmDiscard(true)}>放弃修改</UiButton>
          <UiButton icon={Save} variant="primary" disabled={busy} onClick={() => { void editing.saveAll() }}>保存资料</UiButton>
        </div>}
      </div>
      {choices.error && <p role="alert" className="text-sm text-danger">{choices.error} <button type="button" onClick={choices.retry}>重试选项</button></p>}
      {editing.attachments.notice && <p role="alert" className="text-sm text-danger">{editing.attachments.notice}</p>}
      <fieldset disabled={busy} className="grid min-w-0 gap-4 md:grid-cols-2">
        {productionFields.filter(field => productionColumnOwnership(field.id) !== 'readonly').map(field => {
          const editor = productionCellEditor(field.id, record, access)
          const slot = productionTableUploadSlot(field.id, record, access)
          const key = record.id + ':' + field.id
          const draft = editing.drafts[key]
          const files = productionAttachmentFiles(record, field.id)
          const attachmentDraft = editing.attachments.drafts[key]
          const value = draft?.value ?? productionCellInputValue(field.id, record)
          const begin = () => { if (editor) editing.begin(key, field.id, field.label, record, editor) }
          const inputClass = 'mt-2 w-full min-w-0 rounded-control border border-border bg-surface p-2.5 text-sm text-ink'
          return <div key={field.id} className="min-w-0">
            {editor ? <label className="block min-w-0 text-sm">
              {field.label}
              {editor.kind === 'select' ? <select aria-label={field.label} className={inputClass} value={value} onFocus={begin} onChange={event => { begin(); editing.change(key, event.target.value) }} onBlur={() => editing.finish(key)}>
                {(!editor.options?.includes(value) || editor.allowEmpty) && <option value={editor.options?.includes(value) ? '' : value}>{value ? editor.optionLabels?.[value] ?? value : '未选择'}</option>}
                {editor.options?.map(option => <option key={option} value={option}>{editor.optionLabels?.[option] ?? option}</option>)}
              </select> : editor.kind === 'textarea' ? <textarea aria-label={field.label} className={inputClass} rows={3} maxLength={editor.maxLength} value={value} onFocus={begin} onChange={event => editing.change(key, event.target.value)} onBlur={() => editing.finish(key)} />
                : <input aria-label={field.label} className={inputClass} type={editor.kind === 'number' ? 'number' : 'text'} min={editor.kind === 'number' ? 0 : undefined} step="any" maxLength={editor.maxLength} value={value} onFocus={begin} onChange={event => editing.change(key, event.target.value)} onBlur={() => editing.finish(key)} />}
            </label> : <>
              <span className="block text-sm">{field.label}</span>
              {files.length ? <ProductionListAttachments files={files} download={true} edit={slot ? { removedFileTokens: new Set(attachmentDraft?.removals.map(file => file.fileToken)), disabled: busy,
                onToggleRemoval: file => editing.attachments.toggleRemoval(record, field.id, field.label, slot, file) } : undefined} /> : !slot && <p className="mt-2 whitespace-pre-wrap break-words text-sm">{productionFieldValue(field.id, record) || '—'}</p>}
              {slot ? <label className="mt-2 block text-sm text-brand">添加{field.label}<input aria-label={'添加' + field.label} type="file" multiple className="mt-2 block w-full text-sm" accept={slot === 'dxfFiles' ? undefined : slot === 'cadImages' ? 'image/*,video/*,application/pdf' : 'image/*'} onChange={event => {
                editing.attachments.stage(record, field.id, field.label, slot, Array.from(event.target.files ?? [])); event.target.value = ''
              }} /></label> : <p className="mt-1 text-sm text-muted">{productionTableReadOnlyReason(field.id, record)}</p>}
              {attachmentDraft && <ProductionAttachmentDraftCell draft={attachmentDraft} disabled={busy} onRemove={index => editing.attachments.remove(key, index)} />}
            </>}
            {draft?.error && <p role="alert" className="mt-1 break-words text-sm text-danger">{draft.error}</p>}
          </div>
        })}
      </fieldset>
      {confirmDiscard && <div role="alert" className="rounded border border-border p-3 text-sm">放弃本次未保存修改？
        <div className="mt-2 flex gap-2"><UiButton onClick={() => { editing.discardAll(); setConfirmDiscard(false) }}>确认放弃</UiButton><UiButton onClick={() => setConfirmDiscard(false)}>继续编辑</UiButton></div>
      </div>}
      {warning && <UnsavedChangesDialog warning={warning} />}
    </section>
  },
)
