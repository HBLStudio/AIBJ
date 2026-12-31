import { useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowDown, ArrowUp, FileOutput, X } from 'lucide-react'
import {
  initialWorkspaceCustomExportFields,
  MAX_WORKSPACE_CUSTOM_EXPORT_RECORDS,
  normalizeWorkspaceCustomExportFields,
  WORKSPACE_CUSTOM_EXPORT_FIELDS,
  WORKSPACE_CUSTOM_EXPORT_PATH,
  type WorkspaceCustomExportKind,
} from '../../shared/workspace-custom-export'
import { requestBlob } from './apiClient'
import { downloadBlob } from './downloadFile'
import { readableApiError } from './errorMessages'
import { UiButton } from './UiButton'
import { WorkspaceActionButton } from './WorkspaceActionButton'

const preferencePrefix = 'aibj.workspace-custom-export.v1.'

function readPreference(workspace: WorkspaceCustomExportKind, visibleFieldIds: readonly string[]) {
  const initial = initialWorkspaceCustomExportFields(workspace, visibleFieldIds)
  try {
    const saved = localStorage.getItem(preferencePrefix + workspace)
    const parsed: unknown = saved === null ? null : JSON.parse(saved)
    if (!Array.isArray(parsed)) return initial
    const fields = normalizeWorkspaceCustomExportFields(workspace, parsed.filter((value): value is string => typeof value === 'string'))
    return fields.length ? fields : initial
  } catch { return initial }
}

export function WorkspaceCustomExportButton({ workspace, selectedIds, scope = 'regular', visibleFieldIds = [], ready = true, currentRecord = false }: {
  workspace: WorkspaceCustomExportKind
  selectedIds: ReadonlySet<string> | readonly string[]
  scope?: string
  visibleFieldIds?: readonly string[]
  ready?: boolean
  currentRecord?: boolean
}) {
  const [selection, setSelection] = useState<{ ids: string[]; scope: string } | null>(null)
  const [fields, setFields] = useState<string[]>([])
  const dialogRef = useRef<HTMLDialogElement | null>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const choices = WORKSPACE_CUSTOM_EXPORT_FIELDS[workspace]
  const selected = new Set(fields)
  const orderedIds = [...fields, ...choices.filter(({ id }) => !selected.has(id)).map(({ id }) => id)]
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean } | null>(null)
  const count = selection?.ids.length ?? 0
  const tooMany = count > MAX_WORKSPACE_CUSTOM_EXPORT_RECORDS
  const hasSelection = 'size' in selectedIds ? selectedIds.size > 0 : selectedIds.length > 0

  const update = (next: string[]) => {
    setFields(next)
    if (!next.length) return
    try { localStorage.setItem(preferencePrefix + workspace, JSON.stringify(next)) } catch { /* The active export still uses the current selection. */ }
  }
  const move = (index: number, by: number) => {
    const next = [...fields]
    const neighbor = next[index + by]
    const field = next[index]
    if (!field || !neighbor) return
    next[index] = neighbor
    next[index + by] = field
    update(next)
  }
  const close = () => {
    dialogRef.current?.close()
    setSelection(null)
    triggerRef.current?.focus({ preventScroll: true })
  }
  const exportFile = async () => {
    if (busy || !selection || tooMany || !fields.length) return
    setBusy(true)
    setFeedback(null)
    try {
      const result = await requestBlob(WORKSPACE_CUSTOM_EXPORT_PATH, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ workspace, scope: selection.scope, recordIds: selection.ids, fields }),
      })
      downloadBlob(result.blob, result.fileName || '自定义导出.xlsx')
      setFeedback({ text: 'Excel 已开始下载。' })
    } catch (error) {
      setFeedback({ text: readableApiError(error, '自定义导出失败，请重试。'), error: true })
    } finally { setBusy(false) }
  }

  return <>
    <WorkspaceActionButton icon={FileOutput} disabled={!ready || !hasSelection} title={!hasSelection ? '请先勾选需要导出的记录' : !ready ? '列表加载完成后可以自定义导出' : '选择字段后导出已勾选记录'} onClick={(event) => {
      triggerRef.current = document.activeElement instanceof HTMLButtonElement ? document.activeElement : event.currentTarget
      setFields(readPreference(workspace, visibleFieldIds))
      setSelection({ ids: [...selectedIds], scope })
      setFeedback(null)
    }}>自定义导出</WorkspaceActionButton>
    {selection && createPortal(<dialog ref={(dialog) => {
      dialogRef.current = dialog
      if (dialog && !dialog.open) dialog.showModal()
    }} aria-label="自定义导出" onCancel={(event) => { event.preventDefault(); close() }} onClick={(event) => { if (event.target === event.currentTarget) close() }}
      className="ui-dialog m-auto max-h-[calc(100dvh-20px)] w-[calc(100%-20px)] max-w-[720px] overflow-hidden rounded-xl border border-border bg-surface p-0 text-ink shadow-xl backdrop:bg-[#162237]/40 sm:w-[calc(100%-32px)]">
      <div className="flex max-h-[calc(100dvh-20px)] flex-col">
        <header className="flex shrink-0 items-center justify-between border-b border-border px-4 py-3 sm:px-5">
          <h2 className="text-lg font-semibold">自定义导出</h2>
          <button type="button" aria-label="关闭" onClick={close} className="grid size-8 place-items-center rounded text-muted hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-focus"><X size={18} aria-hidden="true" /></button>
        </header>
        <div className="shrink-0 px-4 py-3 sm:px-5">
          <p className="mb-1 text-sm text-text">{currentRecord ? '本次导出当前单据。' : `本次导出已勾选的 ${count} 条记录。`}{tooMany ? '一次最多导出 ' + MAX_WORKSPACE_CUSTOM_EXPORT_RECORDS + ' 条。' : ''}</p>
          <p className="mb-3 text-xs text-muted">图片字段导出文件名。</p>
          <div className="mb-3 flex flex-wrap gap-2">
            <UiButton size="sm" disabled={fields.length === choices.length} onClick={() => update(orderedIds)}>全选字段</UiButton>
            <UiButton size="sm" disabled={!fields.length} onClick={() => update([])}>清空</UiButton>
            <UiButton size="sm" onClick={() => update(initialWorkspaceCustomExportFields(workspace, visibleFieldIds))}>使用当前列表字段</UiButton>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-3 sm:px-5">
          <ol aria-label="导出字段和列顺序" className="space-y-1">
            {orderedIds.map((id, index) => {
              const field = choices.find((item) => item.id === id)
              if (!field) return null
              const checked = selected.has(id)
              return <li key={id} className="grid min-h-9 grid-cols-[auto_minmax(0,1fr)_auto_auto] items-center gap-2 rounded-md px-2 hover:bg-surface-muted">
                <label className="col-span-2 flex min-h-9 cursor-pointer items-center gap-2">
                  <input type="checkbox" checked={checked} aria-label={'导出' + field.label} onChange={() => update(checked ? fields.filter(item => item !== id) : [...fields, id])} className="size-4 accent-brand" />
                  <span className="min-w-0 break-words text-sm text-text">{field.label}</span>
                </label>
                {checked && <>
                  <button type="button" aria-label={'上移' + field.label} aria-disabled={index === 0} onClick={() => move(index, -1)} className="grid size-7 place-items-center rounded text-muted hover:bg-brand-surface hover:text-brand aria-disabled:opacity-40"><ArrowUp size={15} aria-hidden="true" /></button>
                  <button type="button" aria-label={'下移' + field.label} aria-disabled={index === fields.length - 1} onClick={() => move(index, 1)} className="grid size-7 place-items-center rounded text-muted hover:bg-brand-surface hover:text-brand aria-disabled:opacity-40"><ArrowDown size={15} aria-hidden="true" /></button>
                </>}
              </li>
            })}
          </ol>
        </div>
        <footer className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-3 sm:px-5">
          <div className="min-w-0 flex-1 text-xs leading-5">
            <p>已选 {fields.length} / {choices.length} 列。字段顺序保存在当前浏览器。</p>
            {feedback && <p role={feedback.error ? 'alert' : 'status'} className={feedback.error ? 'text-danger' : 'text-brand'}>{feedback.text}</p>}
          </div>
          <div className="ml-auto flex gap-2"><UiButton onClick={close}>取消</UiButton><UiButton variant="primary" icon={FileOutput} disabled={busy || tooMany || !fields.length} onClick={() => { void exportFile() }}>{busy ? '正在导出…' : currentRecord ? '导出本单' : '导出所选 ' + count + ' 条'}</UiButton></div>
        </footer>
      </div>
    </dialog>, document.body)}
  </>
}
