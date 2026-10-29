import { UiButton } from './UiButton'
import { ProductionTableSpecialCell } from './ProductionTableSpecialCell'
import { ProductionAttachmentDraftCell } from './ProductionAttachmentDraftCell'
import { useEffect, useRef, type ReactNode } from 'react'
import { Check, ChevronDown, LoaderCircle, Pencil, Save, TriangleAlert } from 'lucide-react'
import { productionCellEditor, type ProductionTableAccess } from './productionTableEditing'
import type { ProductionTableEditing } from './useProductionTableEditing'
import type { ProductionListRecord } from './productionWorkspaceTypes'
import { ProductionCellFillHandle } from './ProductionCellFillHandle'
import type { ProductionTableFill } from './useProductionTableFill'
import { FieldSelect, type FieldSelectOption } from './FieldSelect'
import { PersonBadge } from './PersonBadge'
import { workspaceListTextClampStyle } from './workspaceListDensity'

export function ProductionEditableCell({ field, label, record, access, editing, fill, focused, children }: { field: string; label: string; record: ProductionListRecord; access: ProductionTableAccess; editing: ProductionTableEditing; fill: ProductionTableFill; focused: boolean; children: ReactNode }) {
  const editor = productionCellEditor(field, record, access)
  const key = record.id + ':' + field
  const draft = editing.drafts[key]
  const active = editing.active === key
  const control = useRef<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | null>(null)
  const editingRoot = useRef<HTMLDivElement | null>(null)
  const cancelEditing = () => {
    const cell = editingRoot.current?.closest<HTMLElement>('td[data-production-field]')
    editing.cancel(key)
    requestAnimationFrame(() => cell?.focus({ preventScroll: true }))
  }
  useEffect(() => {
    if (!active) return
    control.current?.focus()
    if (control.current instanceof HTMLInputElement && control.current.type !== 'number') control.current.select()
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
  if (!editor) return <><ProductionTableSpecialCell field={field} label={label} record={record} access={access} attachments={editing.attachments} disabled={editing.batchSaving || editing.saving > 0} focused={focused}>{children}</ProductionTableSpecialCell>{editing.attachments.drafts[key]?.files.length ? <ProductionAttachmentDraftCell draft={editing.attachments.drafts[key]} disabled={editing.batchSaving || editing.saving > 0} onRemove={(index) => editing.attachments.remove(key, index)} /> : null}</>
  const name = (record.businessId || record.sku || record.id) + ' ' + label
  const fillHandle = <ProductionCellFillHandle fill={fill} field={field} label={label} record={record} disabled={draft?.status === 'saving' || editing.batchSaving} />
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
        if (event.key === 'Escape') { event.preventDefault(); cancelEditing() }
        if (event.key === 'Enter' && !(event.nativeEvent as KeyboardEvent).isComposing && (editor.kind !== 'textarea' || event.ctrlKey || event.metaKey)) { event.preventDefault(); control.current?.blur() }
      },
      className: 'w-full min-w-0 rounded border border-[#087f68] bg-white px-2 py-1.5 text-sm text-[#263d45] outline-none ring-2 ring-[#087f68]/15',
    }
    return <><div ref={editingRoot} onClick={(event) => event.stopPropagation()} onDoubleClick={(event) => event.stopPropagation()}>
      {editor.kind === 'select' ? <div onKeyDown={(event) => { event.stopPropagation(); if (event.key === 'Tab') editing.finish(key) }}>
        <FieldSelect ariaLabel={name} value={draft.value} options={(editor.options ?? []).map((option) => ({ value: option, label: editor.optionLabels?.[option] ?? option }))} includeEmpty={!editor.options?.includes(draft.value) && !draft.value} emptyLabel="请选择" searchable={isPersonSelect || (editor.options?.length ?? 0) >= 8} autoFocus openOnMount size="sm" disabled={props.disabled} renderValue={isPersonSelect ? renderPerson : undefined} renderOption={isPersonSelect ? renderPerson : undefined} onChange={(value) => editing.change(key, value)} onBlur={() => editing.finish(key)} onCancel={cancelEditing} />
      </div> : editor.kind === 'textarea' ? <textarea {...props} ref={(node) => { control.current = node }} rows={5} maxLength={editor.maxLength} style={{ height: 'calc(var(--production-row-height, 80px) - 12px)' }} className={props.className + ' my-1 block resize-none leading-5'} />
        : <input {...props} ref={(node) => { control.current = node }} type={editor.kind === 'number' ? 'number' : 'text'} min={editor.kind === 'number' ? 0 : undefined} step={editor.kind === 'number' ? 'any' : undefined} maxLength={editor.maxLength} className={props.className + (editor.kind === 'number' ? ' text-center tabular-nums' : '')} />}
    </div>{fillHandle}</>
  }
  const busy = draft?.status === 'saving'
  const failed = draft?.status === 'error'
  const Icon = busy ? LoaderCircle : failed ? TriangleAlert : editor.kind === 'select' ? ChevronDown : Pencil
  const disabled = busy || editing.batchSaving || editing.saving > 0 || fill.applying || editor.kind === 'select' && !editor.options?.length
  if (editor.kind === 'select') return <><div className="flex w-full items-center justify-center" style={{ height: 'calc(var(--production-row-height, 80px) - 1px)' }}><button type="button" data-production-edit-trigger aria-label={'编辑 ' + name} disabled={disabled} title={failed ? draft.error : editor.options?.length ? label + '：点击选项打开下拉选择' : '选项加载中或暂无可用选项，请检查顶部选项提示。'} onClick={(event) => { event.stopPropagation(); editing.begin(key, field, label, record, editor) }} onDoubleClick={(event) => event.stopPropagation()} className={'inline-flex h-full min-h-9 w-full min-w-0 items-center justify-center gap-1 rounded border border-transparent px-1.5 py-1 text-center transition-colors hover:border-[#c3dcd5] hover:bg-[#edf7f3] focus-visible:border-[#087f68] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#087f68]/15 disabled:cursor-wait ' + (failed ? 'border-[#efb8ad] bg-[#fff2ef]' : draft?.status === 'pending' ? 'border-[#e2d6ac] bg-[#fffdf4]' : '')}><span className="min-w-0 truncate">{draft && (busy || failed || draft.status === 'saved' || draft.status === 'pending') ? editor.optionLabels?.[draft.value] ?? (draft.value || '—') : children}</span><Icon aria-hidden="true" size={12} className={'shrink-0 ' + (busy ? 'animate-spin text-[#087f68]' : failed ? 'text-danger' : 'text-[#91aaa3]')} /></button></div>{fillHandle}</>
  return <><button type="button" data-production-edit-trigger aria-label={'编辑 ' + name} disabled={disabled} title={failed ? draft.error : label + '：点击编辑，点击页面保存按钮后提交'} onClick={(event) => { event.stopPropagation(); editing.begin(key, field, label, record, editor) }} onDoubleClick={(event) => event.stopPropagation()} className={'group/cell relative flex min-h-9 w-full items-center justify-between gap-1 rounded border border-transparent px-1.5 py-1 text-left transition-colors hover:border-[#c3dcd5] hover:bg-[#edf7f3] focus-visible:border-[#087f68] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#087f68]/15 disabled:cursor-wait ' + (failed ? 'border-[#efb8ad] bg-[#fff2ef]' : draft?.status === 'pending' ? 'border-[#e2d6ac] bg-[#fffdf4]' : '')}>
    <span className={'min-w-0 flex-1 ' + (editor.kind === 'number' ? 'text-center' : '')}>{draft && (busy || failed || draft.status === 'saved' || draft.status === 'pending') ? <span className="line-clamp-3 whitespace-pre-wrap leading-5" style={workspaceListTextClampStyle}>{editor.optionLabels?.[draft.value] ?? (draft.value || '—')}</span> : children}</span>
    <Icon aria-hidden="true" size={12} className={'shrink-0 ' + (editor.kind === 'number' ? 'absolute right-1.5 top-1/2 -translate-y-1/2 ' : '') + (busy ? 'animate-spin text-[#087f68]' : failed ? 'text-danger' : 'text-[#91aaa3] opacity-0 group-hover/cell:opacity-100 group-focus-visible/cell:opacity-100')} />
  </button>{fillHandle}</>
}

export function ProductionTableSaveButton({ editing }: { editing: ProductionTableEditing }) {
  const busy = editing.batchSaving || editing.saving > 0
  return <UiButton icon={busy ? LoaderCircle : Save} disabled={busy || !editing.pendingCount} onClick={() => { void editing.saveAll() }} className="shrink-0" title={editing.pendingCount ? '保存全部未提交修改' : '暂无待保存修改'}>{busy ? '保存中…' : '保存'}{editing.pendingCount > 0 && !busy ? '（' + editing.pendingCount + '）' : ''}</UiButton>
}

export function ProductionTableSaveStatus({ editing, fill, onLocate }: { editing: ProductionTableEditing; fill: ProductionTableFill; onLocate?: (record: ProductionListRecord, field: string) => void }) {
  if (!editing.attachments.notice && !Object.values(editing.attachments.drafts).some((draft) => draft.error) && !editing.failures.length && !fill.message && !editing.batchSaving && !editing.saving && !(editing.saved && !editing.pendingCount)) return null
  return <div className="mt-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-xs">
    {(editing.batchSaving || editing.saving > 0) && <span role="status" className="flex items-center gap-1.5 text-[#087f68]"><LoaderCircle size={13} className="animate-spin" />正在保存</span>}
    {editing.saved && !editing.pendingCount && !editing.batchSaving && <span role="status" className="flex items-center gap-1.5 text-[#087f68]"><Check size={13} />已保存</span>}
    {editing.failures.length > 0 && <div className="w-full space-y-1 rounded-md border border-[#efc7bf] bg-[#fff7f4] px-3 py-2 text-danger">{editing.failures.map(([key, draft]) => <div key={key} role="alert" className="flex flex-wrap items-center gap-2"><span className="min-w-0 flex-1">{draft.record.businessId || draft.record.sku || draft.record.id} · {draft.label}：{draft.error}</span><button type="button" onClick={() => onLocate?.(draft.record, draft.field)} className="underline underline-offset-2">定位</button><button type="button" disabled={editing.batchSaving || editing.saving > 0} onClick={() => { void editing.save(key) }} className="underline underline-offset-2">重试保存</button><button type="button" disabled={editing.batchSaving || editing.saving > 0} onClick={() => editing.cancel(key)} className="text-[#607078] underline underline-offset-2">取消修改</button></div>)}</div>}
    {editing.attachments.notice && <p role="alert" className="w-full text-danger">{editing.attachments.notice}<button type="button" onClick={editing.attachments.clearNotice} className="ml-2 underline">关闭</button></p>}
    {Object.entries(editing.attachments.drafts).filter(([, draft]) => draft.error).map(([key, draft]) => <p key={key} role="alert" className="w-full text-danger">{draft.record.businessId || draft.record.id} · {draft.label}：{draft.error}<button type="button" onClick={() => onLocate?.(draft.record, draft.field)} className="ml-2 underline underline-offset-2">定位</button></p>)}
    {fill.message && <p role="status" className="w-full text-[#607078]">{fill.message}</p>}
  </div>
}
