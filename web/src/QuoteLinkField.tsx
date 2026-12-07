import { useId, useRef, useState } from 'react'
import { ExternalLink, Link2, Plus, Trash2, X } from 'lucide-react'
import { normalizeSafeHttpUrl, safeHttpHref } from '../../shared/safe-url'
import { useNewQuoteDialogFocus } from './useNewQuoteDialogFocus'

type QuoteLinkFieldProps = {
  links: string[]
  canEdit: boolean
  inputClass: string
  disabled?: boolean
  onChange: (links: string[]) => void
}

function LinkDialog({ links, canEdit, disabled, onChange, draft, onDraftChange, onClose }: Omit<QuoteLinkFieldProps, 'inputClass'> & {
  draft: string
  onDraftChange: (value: string) => void
  onClose: () => void
}) {
  const dialogRef = useRef<HTMLElement>(null)
  const titleId = useId()
  const hintId = useId()
  useNewQuoteDialogFocus(dialogRef, Boolean(disabled), onClose)
  const next = draft.trim()
  const normalized = next ? normalizeSafeHttpUrl(next) : null
  const invalid = Boolean(next) && !normalized
  const duplicate = Boolean(normalized) && links.some((item) => item === normalized || normalizeSafeHttpUrl(item) === normalized)
  const full = links.length >= 20
  const canAdd = canEdit && !disabled && Boolean(normalized) && !duplicate && !full
  const addLink = () => {
    if (!canAdd || !normalized) return
    onChange([...links, normalized])
    onDraftChange('')
  }
  return <div className="ui-overlay fixed inset-0 z-50 flex items-center justify-center p-4" onClick={(event) => event.stopPropagation()} onMouseDown={(event) => { event.stopPropagation(); if (event.target === event.currentTarget && !disabled) onClose() }}>
    <section ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={hintId} tabIndex={-1} className="ui-dialog w-full max-w-xl overflow-hidden rounded-xl border border-border bg-white shadow-2xl">
      <header className="flex items-center justify-between border-b border-border-subtle px-5 py-4"><h2 id={titleId} className="text-base font-semibold text-ink-strong">链接</h2><button type="button" aria-label="关闭链接弹窗" title="关闭" disabled={disabled} onClick={onClose} className="grid size-8 place-items-center rounded-md text-muted hover:bg-surface-muted disabled:opacity-50"><X size={17} /></button></header>
      <div className="space-y-3 p-5">
        <p id={hintId} role="status" className="text-xs text-muted">{links.length} / 20 个链接{full && ' · 已达上限，请先删除链接再添加。'}{invalid && ' · 请输入有效的 http 或 https 链接。'}{duplicate && ' · 该链接已存在，无需重复添加。'}</p>
        <div className="max-h-64 space-y-2 overflow-y-auto">{links.map((link) => {
          const href = safeHttpHref(link)
          return <div key={link} className="flex min-w-0 items-center gap-2 rounded-md border border-border-subtle bg-surface-muted px-3 py-2"><ExternalLink size={15} className="shrink-0 text-muted" />{href ? <a href={href} target="_blank" rel="noopener noreferrer" title={link} className="min-w-0 flex-1 truncate text-sm text-brand hover:underline">{link}</a> : <span title={link} className="min-w-0 flex-1 truncate text-sm text-muted">{link}</span>}{canEdit && <button type="button" aria-label="删除链接" title="删除链接" disabled={disabled} onClick={() => onChange(links.filter((item) => item !== link))} className="grid size-7 shrink-0 place-items-center rounded text-muted hover:bg-white hover:text-danger disabled:opacity-50"><Trash2 size={15} /></button>}</div>
        })}{!links.length && <p className="py-7 text-center text-sm text-subtle">暂无链接</p>}</div>
        {canEdit && <div className="flex gap-2 border-t border-border-subtle pt-4">
          <input value={draft} disabled={disabled} onChange={(event) => onDraftChange(event.target.value)} onKeyDown={(event) => {
            if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
            event.preventDefault()
            if (event.repeat) return
            addLink()
          }} aria-label="输入链接" aria-describedby={hintId} aria-invalid={invalid || duplicate || undefined} placeholder="输入链接" className="h-10 min-w-0 flex-1 rounded-md border border-border px-3 text-sm text-ink outline-none focus:border-brand-soft focus:ring-2 focus:ring-brand-surface-hover disabled:opacity-50" />
          <button type="button" aria-label="添加链接" aria-describedby={hintId} title="添加链接" disabled={!canAdd} onClick={addLink} className="grid size-10 shrink-0 place-items-center rounded-md border border-border-strong text-brand hover:bg-brand-surface disabled:opacity-50"><Plus size={17} /></button>
        </div>}
      </div>
    </section>
  </div>
}

export function QuoteLinkField({ links, canEdit, inputClass, disabled = false, onChange }: QuoteLinkFieldProps) {
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState('')
  return <>
    <div>
      <span className="mb-1.5 block text-sm font-medium text-text">链接</span>
      <button type="button" onClick={() => setOpen(true)} className={`${inputClass} flex items-center justify-between gap-3 text-left hover:border-brand-soft`} aria-label="查看和编辑链接">
        <span className="truncate">{links.length ? `已添加 ${links.length} 个链接` : '暂无链接'}</span>
        <Link2 size={16} className="shrink-0 text-brand" />
      </button>
    </div>
    {open && <LinkDialog links={links} canEdit={canEdit} disabled={disabled} onChange={onChange} draft={draft} onDraftChange={setDraft} onClose={() => setOpen(false)} />}
  </>
}
