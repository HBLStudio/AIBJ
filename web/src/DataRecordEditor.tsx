import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { editorFieldsFor } from '../../shared/reference-data-fields'
import { referenceColumnDisplayLabel, referenceTableDisplayName } from '../../shared/reference-config'
import { referenceIdRuleFor } from '../../shared/reference-ids'
import { useImagePreview } from './ImagePreview'
import { UiButton } from './UiButton'

export type DataRecordDraft = {
  id?: string
  businessId: string
  sourceVersion?: number
  syncStatus?: string
  lastSyncError?: string | null
  values: Record<string, string>
  images: Array<{ label: string; name: string; url: string }>
}

export function DataRecordEditor({
  category,
  idField,
  columns,
  record,
  busy,
  error,
  onClose,
  onSave,
}: {
  category: string
  idField: string
  columns: string[]
  record: DataRecordDraft | null
  busy: boolean
  error: string | null
  onClose: () => void
  onSave: (fields: Record<string, string>) => void
}) {
  const mode = record?.id ? 'update' : 'create'
  const fields = useMemo(
    () => editorFieldsFor(category, { fields: record?.values ?? {} }, mode, columns),
    [category, columns, mode, record],
  )
  const [values, setValues] = useState<Record<string, string>>({})
  const firstInputRef = useRef<HTMLInputElement>(null)
  const saveRef = useRef<() => void>(() => undefined)
  const preview = useImagePreview()
  const writable = fields.filter((field) => !field.readonly)
  const readonly = fields.filter((field) => field.readonly && field.kind !== 'image' && field.name !== idField)
  const idFieldDef = fields.find((field) => field.name === idField)

  useEffect(() => {
    const next: Record<string, string> = {}
    for (const field of fields) next[field.name] = field.value
    setValues(next)
  }, [fields])

  const save = () => {
    if (busy) return
    const payload: Record<string, string> = {}
    for (const field of writable) {
      if (field.name === idField) continue
      payload[field.name] = values[field.name] ?? ''
    }
    onSave(payload)
  }
  saveRef.current = save

  useEffect(() => {
    firstInputRef.current?.focus()
  }, [record?.id])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) onClose()
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault()
        saveRef.current()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [busy, onClose])

  const status = record?.lastSyncError ? '同步失败' : record?.syncStatus === 'pending' ? '同步中' : record?.id ? '已同步' : null
  const recordLabel = (values[idField] || record?.values?.[idField] || '').trim()

  return createPortal(
    <div className="ui-overlay fixed inset-0 z-[120] grid place-items-center p-4" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose() }}>
      <section role="dialog" aria-modal="true" aria-labelledby="data-record-editor-title" className="ui-dialog flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-[#dce5e6] bg-white shadow-2xl shadow-[#17352b]/20">
        <header className="flex items-center justify-between border-b border-[#edf1f2] px-5 py-3">
          <div>
            <h2 id="data-record-editor-title" className="text-base font-semibold text-[#2a3c45]">{mode === 'create' ? `新增${referenceTableDisplayName(category)}记录` : (recordLabel ? `编辑 ${recordLabel}` : '编辑')}</h2>
            {status ? <p className="mt-1 text-xs text-[#607078]">{status}</p> : null}
          </div>
          <button type="button" aria-label="关闭记录编辑" title="关闭" disabled={busy} onClick={onClose} className="grid size-8 place-items-center rounded-md text-[#607078] hover:bg-[#f3f6f5] disabled:opacity-50"><X size={17} /></button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {error && <p role="alert" className="mb-3 rounded-md bg-danger-surface px-3 py-2 text-sm text-danger">{error}</p>}
          {record?.lastSyncError && !error && (
            <p role="status" className="mb-3 rounded-md bg-danger-surface px-3 py-2 text-sm text-danger">{record.lastSyncError}</p>
          )}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {idFieldDef && (
              <label className="sm:col-span-2 lg:col-span-3">
                <span className="mb-1 block text-xs font-medium text-[#40525b]">{idFieldDef.name} · {mode === 'create' ? '保存后自动生成' : '创建后不可改'}</span>
                <input
                  value={mode === 'create' ? '' : (values[idFieldDef.name] ?? '')}
                  placeholder={mode === 'create' ? '保存后自动生成' : undefined}
                  autoComplete="off"
                  disabled
                  className="h-8 w-full rounded-md border border-[#dce5e6] bg-[#f7f8f8] px-2.5 text-sm text-[#2a3c45] outline-none"
                />
                {mode === 'create' && referenceIdRuleFor(category).withMaterial && (
                  <span className="mt-1 block text-[11px] text-muted">请填写金属材质，ID 会按「前缀-材质-序号」生成。</span>
                )}
              </label>
            )}
            {writable.filter((field) => field.name !== idField).map((field, index) => (
              <label key={field.name} className="block">
                <span className="mb-1 block text-xs font-medium text-[#40525b]">{referenceColumnDisplayLabel(category, field.name)}</span>
                <input
                  ref={index === 0 ? firstInputRef : undefined}
                  value={values[field.name] ?? ''}
                  onChange={(event) => setValues((current) => ({ ...current, [field.name]: event.target.value }))}
                  inputMode={field.kind === 'number' ? 'decimal' : undefined}
                  autoComplete="off"
                  disabled={busy}
                  className={`h-8 w-full rounded-md border border-[#dce5e6] bg-white px-2.5 text-sm text-[#2a3c45] outline-none focus:border-[#6fb9aa] disabled:bg-[#f7f8f8] ${field.kind === 'number' ? 'text-right' : ''}`}
                />
              </label>
            ))}
          </div>
          {readonly.length > 0 && (
            <div className="mt-4">
              <p className="mb-2 text-xs font-semibold tracking-[0.08em] text-muted">只读字段</p>
              <dl className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {readonly.map((field) => (
                  <div key={field.name} className="rounded-md bg-[#f7f8f8] px-3 py-1.5">
                    <dt className="text-[11px] text-[#607078]">{field.name}</dt>
                    <dd className="mt-0.5 break-all text-sm text-[#2a3c45]">{field.value || '—'}</dd>
                  </div>
                ))}
              </dl>
            </div>
          )}
          {(record?.images.length ?? 0) > 0 && (
            <div className="mt-4">
              <p className="mb-2 text-xs font-semibold tracking-[0.08em] text-muted">图片</p>
              <div className="flex flex-wrap gap-2">
                {record!.images.map((image) => (
                  <button
                    key={`${image.label}-${image.url}`}
                    type="button"
                    onClick={() => preview.open([{ url: image.url, name: image.name }])}
                    className="overflow-hidden rounded-md border border-[#dce5e6]"
                  >
                    <img src={image.url} alt={image.name} width={64} height={64} loading="lazy" decoding="async" className="h-16 w-16 object-cover" />
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
        <footer className="flex justify-end gap-2 border-t border-[#edf1f2] bg-[#fbfcfc] px-5 py-3">
          <button type="button" disabled={busy} onClick={onClose} className="h-9 rounded-md border border-[#dce5e6] bg-white px-4 text-sm font-medium text-[#52645c] hover:bg-[#f4f7f6] disabled:opacity-50">取消</button>
          <UiButton
            type="button"
            disabled={busy}
            onClick={save}
           
           variant="primary" size="md">
            {busy ? '保存中...' : '保存'}
          </UiButton>
        </footer>
      </section>
    </div>,
    document.body,
  )
}

export function syncStatusLabel(record: { syncStatus: string; lastSyncError?: string | null }) {
  if (record.lastSyncError) return '同步失败'
  if (record.syncStatus === 'pending') return '同步中'
  return ''
}
