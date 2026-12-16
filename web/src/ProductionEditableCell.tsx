import { UiButton } from './UiButton'
import { CopyRequestErrorButton } from './CopyRequestErrorButton'
import { ProductionTableSpecialCell } from './ProductionTableSpecialCell'
import { ProductionReadonlyCell } from './ProductionReadonlyCell'
import { ProductionCellDisplay } from './ProductionCellDisplay'
import { ProductionMabangCell } from './ProductionMabangCell'
import { ProductionBooleanCell } from './ProductionBooleanCell'
import { ProductionPersonCellDisplay } from './ProductionPersonCellDisplay'
import { ProductionPersonValue } from './ProductionPersonValue'
import { ProductionTextCellEditor } from './ProductionTextCellEditor'
import { ProductionAttachmentDraftCell } from './ProductionAttachmentDraftCell'
import { useEffect, useRef, type ReactNode } from 'react'
import { ChevronDown, LoaderCircle, Save, TriangleAlert } from 'lucide-react'
import { productionCellEditor, productionCellInputValue, type ProductionTableAccess } from './productionTableEditing'
import type { ProductionTableEditing } from './useProductionTableEditing'
import { isMissingSupplierDetail, type ProductionListRecord } from './productionWorkspaceTypes'
import { ProductionCellFillHandle } from './ProductionCellFillHandle'
import type { ProductionTableFill } from './useProductionTableFill'
import { FieldSelect, type FieldSelectOption } from './FieldSelect'
import { PersonBadge } from './PersonBadge'
import { workspaceListTextClampStyle } from './workspaceListDensity'
import { productionTableFieldAction } from './productionTableFieldPolicy'

export function ProductionEditableCell({ field, label, record, access, editing, fill, focused, onClear, children }: { field: string; label: string; record: ProductionListRecord; access: ProductionTableAccess; editing: ProductionTableEditing; fill: ProductionTableFill; focused: boolean; onClear: () => Promise<void>; children: ReactNode }) {
  const editor = productionCellEditor(field, record, access)
  const key = record.id + ':' + field
  const draft = editing.drafts[key]
  const active = editing.active === key
  const control = useRef<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | null>(null)
  const editingRoot = useRef<HTMLDivElement | null>(null)
  const clearPerson = async () => {
    const cell = editingRoot.current?.closest<HTMLElement>('td[data-production-field]')
    await onClear()
    editing.finish(key)
    requestAnimationFrame(() => cell?.focus({ preventScroll: true }))
  }
  const cancelEditing = () => {
    const cell = editingRoot.current?.closest<HTMLElement>('td[data-production-field]')
    editing.cancel(key)
    requestAnimationFrame(() => (cell?.querySelector<HTMLElement>('[data-production-input-sink]') ?? cell)?.focus({ preventScroll: true }))
  }
  useEffect(() => {
    if (!active) return
    control.current?.focus()
    if (!control.current?.dataset.productionImeComposing && (control.current instanceof HTMLTextAreaElement || control.current instanceof HTMLInputElement && control.current.type !== 'number')) control.current.setSelectionRange(control.current.value.length, control.current.value.length)
    const cell = editingRoot.current?.closest('td')
    const scroller = cell?.closest('table')?.parentElement
    if (!cell || !scroller || getComputedStyle(cell).position === 'sticky') return
    const bounds = cell.getBoundingClientRect()
    const viewport = scroller.getBoundingClientRect()
    const frozenLeft = Array.from(cell.parentElement?.children ?? []).filter((node) => node !== cell && getComputedStyle(node).position === 'sticky' && getComputedStyle(node).right === 'auto')
    const left = Math.max(viewport.left, ...frozenLeft.map((node) => node.getBoundingClientRect().right)) + 4
    const right = Math.min(viewport.right, cell.parentElement?.querySelector('[data-production-actions]')?.getBoundingClientRect().left ?? viewport.right) - 4
    if (bounds.width > right - left || bounds.left < left) scroller.scrollLeft += bounds.left - left
    else if (bounds.right > right) scroller.scrollLeft += bounds.right - right
  }, [active])
  if (!editor) {
    const content = <><ProductionTableSpecialCell field={field} label={label} record={record} access={access} attachments={editing.attachments} disabled={editing.batchSaving || editing.saving > 0} focused={focused}>{children}</ProductionTableSpecialCell>{editing.attachments.drafts[key]?.files.length ? <ProductionAttachmentDraftCell draft={editing.attachments.drafts[key]} disabled={editing.batchSaving || editing.saving > 0} onRemove={(index) => editing.attachments.remove(key, index)} /> : null}</>
    if (productionTableFieldAction(field) === 'attachment') return <div className="production-attachment-cell" data-production-attachment-cell>{content}</div>
    return <ProductionReadonlyCell field={field} label={label} record={record}>{content}</ProductionReadonlyCell>
  }
  const name = (record.businessId || record.sku || record.id) + ' ' + label
  const fillHandle = <ProductionCellFillHandle fill={fill} field={field} label={label} record={record} disabled={draft?.status === 'saving' || editing.batchSaving} />
  const booleanValue = draft?.value ?? productionCellInputValue(field, record)
  if (!active && (['needsCadConfirmation', 'needsProductImages', 'needsMold'].includes(field) && ['是', '否'].includes(booleanValue) && (draft || !isMissingSupplierDetail(record, field)) || field === 'laborFlow')) return <><ProductionBooleanCell name={name} value={booleanValue} disabled={draft?.status === 'saving' || editing.batchSaving || editing.saving > 0 || fill.applying} pending={draft?.status === 'pending'} busy={draft?.status === 'saving'} error={draft?.status === 'error' ? draft.error : undefined} onChange={(value) => {
    editing.begin(key, field, label, record, editor)
    editing.change(key, value)
    editing.finish(key)
  }} />{fillHandle}</>
  if (editor.kind === 'text' || editor.kind === 'textarea') return <><ProductionTextCellEditor field={field} label={label} name={name} record={record} editor={editor} editing={editing} focused={focused} active={active} disabled={draft?.status === 'saving' || editing.batchSaving || editing.saving > 0 || fill.applying} control={control} root={editingRoot} onCancel={cancelEditing}>
    <ProductionCellDisplay name={name} label={label} disabled={draft?.status === 'saving' || editing.batchSaving || editing.saving > 0 || fill.applying} busy={draft?.status === 'saving'} error={draft?.status === 'error' ? draft.error : undefined} pending={draft?.status === 'pending'} number={false} onEdit={() => editing.begin(key, field, label, record, editor)}>
      <span className="min-w-0 flex-1">{draft ? field === 'mabangOrder' && draft.value ? <ProductionMabangCell key={draft.value} value={draft.value} /> : <span className="line-clamp-3 whitespace-pre-wrap leading-5" style={workspaceListTextClampStyle}>{draft.value || '—'}</span> : children}</span>
    </ProductionCellDisplay>
  </ProductionTextCellEditor>{fillHandle}</>
  if (active && draft) {
    const isPersonSelect = field === 'handler' || field === 'quoter'
    const personChoices = field === 'handler' ? access.choices?.handlers : field === 'quoter' ? access.choices?.quoters : undefined
    const peopleById = new Map<string, { unionId: string; name: string; avatarUrl?: string | null }>((personChoices ?? []).map((person) => [person.unionId, { ...person, name: person.name }]))
    const assignedPerson = field === 'handler' ? record.handler : field === 'quoter' ? record.quoter : null
    if (assignedPerson && !peopleById.has(assignedPerson.unionId)) peopleById.set(assignedPerson.unionId, { ...assignedPerson, name: assignedPerson.name ?? '' })
    const renderPerson = (option: FieldSelectOption) => {
      if (!option.value) return option.label
      const person = peopleById.get(option.value) ?? { unionId: option.value, name: option.label }
      return <PersonBadge person={person} size="xs" />
    }
    const props = {
      'aria-label': name,
      value: draft.value,
      onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => editing.change(key, event.target.value),
      onBlur: () => editing.finish(key),
      disabled: editing.batchSaving || editing.saving > 0,
      onKeyDown: (event: React.KeyboardEvent) => {
        event.stopPropagation()
        if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
        if (event.key === 'Escape') { event.preventDefault(); cancelEditing() }
        if (event.key === 'Enter' && !(event.nativeEvent as KeyboardEvent).isComposing && (editor.kind !== 'textarea' || event.ctrlKey || event.metaKey)) { event.preventDefault(); control.current?.blur() }
      },
      className: 'w-full min-w-0 rounded border border-brand bg-white px-2 py-1.5 text-sm text-[#263d45] outline-none ring-2 ring-brand/15',
    }
    return <><div ref={editingRoot} onClick={(event) => event.stopPropagation()} onDoubleClick={(event) => event.stopPropagation()}>
      {editor.kind === 'select' ? <div onKeyDown={(event) => { event.stopPropagation(); if (event.key === 'Tab') editing.finish(key) }}>
        <FieldSelect anchorSelector={isPersonSelect ? 'td[data-production-field]' : undefined} ariaLabel={name} value={draft.value} options={(editor.options ?? []).map((option) => ({ value: option, label: editor.optionLabels?.[option] ?? option }))} includeEmpty={editor.allowEmpty || !editor.options?.includes(draft.value) && !draft.value} emptyLabel="请选择" searchable={isPersonSelect || (editor.options?.length ?? 0) >= 8} autoFocus openOnMount size="sm" disabled={props.disabled} renderValue={isPersonSelect ? renderPerson : undefined} renderOption={isPersonSelect ? renderPerson : undefined} onChange={(value) => editing.change(key, value)} onBlur={() => editing.finish(key)} onCancel={cancelEditing} onClear={isPersonSelect ? () => { void clearPerson() } : undefined} />
      </div> : <input {...props} ref={(node) => { control.current = node }} type="number" min={0} step="any" maxLength={editor.maxLength} className={props.className + ' text-center tabular-nums'} />}
    </div>{fillHandle}</>
  }
  const busy = draft?.status === 'saving'
  const failed = draft?.status === 'error'
  const Icon = busy ? LoaderCircle : failed ? TriangleAlert : ChevronDown
  const disabled = busy || editing.batchSaving || editing.saving > 0 || fill.applying || editor.kind === 'select' && !editor.options?.length
  if (field === 'handler' || field === 'quoter') {
    const value = draft?.value ?? record[field]?.unionId ?? ''
    const people = field === 'handler' ? access.choices?.handlers : access.choices?.quoters
    const assigned = record[field]
    const person = people?.find((item) => item.unionId === value) ?? (assigned?.unionId === value ? assigned : null)
    return <><div ref={editingRoot}><ProductionPersonCellDisplay name={name} focused={focused} hasValue={Boolean(value)} disabled={busy || editing.batchSaving || editing.saving > 0 || fill.applying} pickerDisabled={disabled} busy={busy} error={failed ? draft.error : undefined} pending={draft?.status === 'pending'} onEdit={() => editing.begin(key, field, label, record, editor)} onClear={() => { void clearPerson() }}><ProductionPersonValue person={person ? { ...person, name: person.name ?? editor.optionLabels?.[value] ?? value } : null} fallback={value ? editor.optionLabels?.[value] ?? value : '—'} /></ProductionPersonCellDisplay></div>{fillHandle}</>
  }
  if (editor.kind === 'select') return <><div className="flex w-full items-center justify-center" style={{ height: 'calc(var(--production-row-height, 80px) - 1px)' }}><button type="button" data-production-edit-trigger aria-label={'编辑 ' + name} disabled={disabled} title={failed ? draft.error : editor.options?.length ? label + '：点击选项打开下拉选择' : '选项加载中或暂无可用选项，请检查顶部选项提示。'} onClick={(event) => { event.stopPropagation(); editing.begin(key, field, label, record, editor) }} onDoubleClick={(event) => event.stopPropagation()} className={'inline-flex h-full min-h-9 w-full min-w-0 items-center justify-center gap-1 rounded border border-transparent px-1.5 py-1 text-center transition-colors hover:border-[#c3dcd5] hover:bg-brand-surface focus-visible:border-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/15 disabled:cursor-wait ' + (failed ? 'border-[#efb8ad] bg-[#fff2ef]' : draft?.status === 'pending' ? 'border-[#e2d6ac] bg-[#fffdf4]' : '')}><span className="min-w-0 truncate">{draft && (busy || failed || draft.status === 'saved' || draft.status === 'pending') ? editor.optionLabels?.[draft.value] ?? (draft.value || '—') : children}</span><Icon aria-hidden="true" size={12} className={'shrink-0 ' + (busy ? 'animate-spin text-brand' : failed ? 'text-danger' : 'text-[#91aaa3]')} /></button></div>{fillHandle}</>
  return <><ProductionCellDisplay name={name} label={label} disabled={disabled} busy={busy} error={failed ? draft.error : undefined} pending={draft?.status === 'pending'} number={editor.kind === 'number'} onEdit={() => editing.begin(key, field, label, record, editor)}>
    <span className={'min-w-0 flex-1 ' + (editor.kind === 'number' ? 'text-center' : '')}>{draft && (busy || failed || draft.status === 'saved' || draft.status === 'pending') ? <span className="line-clamp-3 whitespace-pre-wrap leading-5" style={workspaceListTextClampStyle}>{editor.optionLabels?.[draft.value] ?? (draft.value || '—')}</span> : children}</span>
  </ProductionCellDisplay>{fillHandle}</>
}

export function ProductionTableSaveButton({ editing }: { editing: ProductionTableEditing }) {
  const busy = editing.batchSaving || editing.saving > 0
  return <UiButton icon={busy ? LoaderCircle : Save} disabled={busy || !editing.pendingCount} onClick={() => { void editing.saveAll() }} className="shrink-0" title={editing.pendingCount ? '保存全部未提交修改' : '暂无待保存修改'}>{busy ? '保存中…' : '保存业务数据'}{editing.pendingCount > 0 && !busy ? '（' + editing.pendingCount + '）' : ''}</UiButton>
}

export function ProductionTableSaveStatus({ editing, fill, onLocate }: { editing: ProductionTableEditing; fill: ProductionTableFill; onLocate?: (record: ProductionListRecord, field: string) => void }) {
  if (!editing.attachments.notice && !Object.values(editing.attachments.drafts).some((draft) => draft.error) && !editing.failures.length && !fill.message && !editing.batchSaving && !editing.saving) return null
  return <div className="mt-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-xs">
    {(editing.batchSaving || editing.saving > 0) && <span role="status" className="flex items-center gap-1.5 text-brand"><LoaderCircle size={13} className="animate-spin" />正在保存</span>}
    {editing.failures.length > 0 && <div className="w-full space-y-1 rounded-md border border-[#efc7bf] bg-[#fff7f4] px-3 py-2 text-danger">{editing.failures.map(([key, draft]) => <div key={key} role="alert" className="flex flex-wrap items-center gap-2"><span className="min-w-0 flex-1 break-words [overflow-wrap:anywhere]">{draft.record.businessId || draft.record.sku || draft.record.id} · {draft.label}：{draft.error}</span><CopyRequestErrorButton text={`${draft.record.businessId || draft.record.id} · ${draft.label}：${draft.error}`} /><button type="button" onClick={() => onLocate?.(draft.record, draft.field)} className="underline underline-offset-2">定位</button><button type="button" disabled={editing.batchSaving || editing.saving > 0} onClick={() => { void editing.save(key) }} className="underline underline-offset-2">重试保存</button><button type="button" disabled={editing.batchSaving || editing.saving > 0} onClick={() => editing.cancel(key)} className="text-muted underline underline-offset-2">取消修改</button></div>)}</div>}
    {editing.attachments.notice && <p role="alert" className="w-full text-danger">{editing.attachments.notice}<button type="button" onClick={editing.attachments.clearNotice} className="ml-2 underline">关闭</button></p>}
    {Object.entries(editing.attachments.drafts).filter(([, draft]) => draft.error).map(([key, draft]) => <p key={key} role="alert" className="w-full break-words text-danger [overflow-wrap:anywhere]">{draft.record.businessId || draft.record.id} · {draft.label}：{draft.error}<CopyRequestErrorButton text={`${draft.record.businessId || draft.record.id} · ${draft.label}：${draft.error}`} /><button type="button" onClick={() => onLocate?.(draft.record, draft.field)} className="ml-2 underline underline-offset-2">定位</button></p>)}
    {fill.message && <p role="status" className="w-full text-muted">{fill.message}</p>}
  </div>
}
