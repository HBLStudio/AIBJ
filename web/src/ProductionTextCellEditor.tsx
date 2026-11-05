import { useEffect, type ReactNode, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import type { ProductionCellEditor } from './productionTableEditing'
import type { ProductionTableEditing } from './useProductionTableEditing'
import type { ProductionListRecord } from './productionWorkspaceTypes'

type TextControl = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement

/** Keep the native input recipient mounted before IME receives its first key. */
export function ProductionTextCellEditor({ field, label, name, record, editor, editing, focused, active, disabled, control, root, onCancel, children }: {
  field: string; label: string; name: string; record: ProductionListRecord; editor: ProductionCellEditor
  editing: ProductionTableEditing; focused: boolean; active: boolean; disabled: boolean
  control: RefObject<TextControl | null>; root: RefObject<HTMLDivElement | null>; onCancel: () => void; children: ReactNode
}) {
  const key = record.id + ':' + field
  const draft = editing.drafts[key]
  useEffect(() => {
    if (active || !focused || disabled) return
    const cell = root.current?.closest('td')
    if (cell && document.activeElement === cell) control.current?.focus({ preventScroll: true })
  }, [focused, active, disabled, control, root])
  const begin = (value: string) => flushSync(() => editing.begin(key, field, label, record, editor, value))
  const visible = active && Boolean(draft)
  const props = {
    'aria-label': name,
    'data-production-input-sink': visible ? undefined : 'true',
    tabIndex: -1,
    value: visible ? draft!.value : '',
    disabled,
    maxLength: editor.maxLength,
    onCompositionStart: (event: React.CompositionEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      event.currentTarget.dataset.productionImeComposing = 'true'
      if (!active) begin('')
    },
    onCompositionEnd: (event: React.CompositionEvent<HTMLInputElement | HTMLTextAreaElement>) => { delete event.currentTarget.dataset.productionImeComposing },
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      if (!active) begin(event.currentTarget.value)
      else editing.change(key, event.currentTarget.value)
    },
    onBlur: () => { if (active) editing.finish(key) },
    onKeyDown: (event: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      if (!active) return
      event.stopPropagation()
      if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
      if (event.key === 'Escape') { event.preventDefault(); onCancel() }
      if (event.key === 'Enter' && (!['textarea', 'text'].includes(editor.kind) || event.ctrlKey || event.metaKey)) { event.preventDefault(); control.current?.blur() }
    },
    className: visible
      ? 'w-full min-w-0 rounded border border-[#087f68] bg-white px-2 py-1.5 text-sm text-[#263d45] outline-none ring-2 ring-[#087f68]/15'
      : 'pointer-events-none absolute left-2 top-2 h-px w-px border-0 p-0 opacity-0',
  }
  return <div ref={root} className="relative" onClick={visible ? (event) => event.stopPropagation() : undefined} onDoubleClick={visible ? (event) => event.stopPropagation() : undefined}>
    {!visible && children}
    {(focused || active) && (['textarea', 'text'].includes(editor.kind)
      ? <textarea key="native-text-control" {...props} ref={(node) => { control.current = node }} rows={visible ? 5 : 1} style={visible ? { height: 'calc(var(--production-row-height, 80px) - 12px)' } : undefined} className={props.className + (visible ? ' my-1 block resize-none leading-5' : '')} />
      : <input key="native-text-control" {...props} ref={(node) => { control.current = node }} type="text" />)}
  </div>
}
