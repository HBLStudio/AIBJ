import { useState } from 'react'
import { ExternalLink, Link2, Plus, Trash2, X } from 'lucide-react'

export function QuoteLinkField({
  links,
  canEdit,
  inputClass,
  disabled = false,
  onChange,
}: {
  links: string[]
  canEdit: boolean
  inputClass: string
  disabled?: boolean
  onChange: (links: string[]) => void
}) {
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState('')
  const addLink = () => {
    const next = draft.trim()
    if (!canEdit || !next || links.includes(next) || links.length >= 20) return
    onChange([...links, next])
    setDraft('')
  }
  return <>
    <div>
      <span className="mb-1.5 block text-sm font-medium text-[#40525b]">链接</span>
      <button type="button" onClick={() => setOpen(true)} className={`${inputClass} flex items-center justify-between gap-3 text-left hover:border-[#79b8a7]`} aria-label="查看和编辑链接">
        <span className="truncate">{links.length ? `已添加 ${links.length} 个链接` : '暂无链接'}</span>
        <Link2 size={16} className="shrink-0 text-[#087f68]" />
      </button>
    </div>
    {open && <div className="ui-overlay fixed inset-0 z-50 flex items-center justify-center p-4" onMouseDown={(event) => { if (event.target === event.currentTarget && !disabled) setOpen(false) }}>
      <section role="dialog" aria-modal="true" aria-labelledby="link-manager-title" className="ui-dialog w-full max-w-xl overflow-hidden rounded-xl border border-[#dce5e6] bg-white shadow-2xl">
        <header className="flex items-center justify-between border-b border-[#e5ebec] px-5 py-4"><h2 id="link-manager-title" className="text-base font-semibold text-[#1f3038]">链接</h2><button type="button" aria-label="关闭链接弹窗" title="关闭" disabled={disabled} onClick={() => setOpen(false)} className="grid size-8 place-items-center rounded-md text-[#607078] hover:bg-[#f3f6f5]"><X size={17} /></button></header>
        <div className="space-y-3 p-5">
          <div className="max-h-64 space-y-2 overflow-y-auto">{links.map((link) => <div key={link} className="flex min-w-0 items-center gap-2 rounded-md border border-[#e5ebec] bg-[#f8fafb] px-3 py-2"><ExternalLink size={15} className="shrink-0 text-[#607078]" /><a href={link} target="_blank" rel="noreferrer" title={link} className="min-w-0 flex-1 truncate text-sm text-[#087f68] hover:underline">{link}</a>{canEdit && <button type="button" aria-label="删除链接" title="删除链接" disabled={disabled} onClick={() => onChange(links.filter((item) => item !== link))} className="grid size-7 shrink-0 place-items-center rounded text-[#607078] hover:bg-white hover:text-[#a94a36] disabled:opacity-50"><Trash2 size={15} /></button>}</div>)}{!links.length && <p className="py-7 text-center text-sm text-[#8a979d]">暂无链接</p>}</div>
          {canEdit && <div className="flex gap-2 border-t border-[#edf1f2] pt-4"><input value={draft} onChange={(event) => setDraft(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); addLink() } }} aria-label="输入链接" placeholder="输入链接" className="h-10 min-w-0 flex-1 rounded-md border border-[#dce5e6] px-3 text-sm text-[#2a3c45] outline-none focus:border-[#79b8a7] focus:ring-2 focus:ring-[#d9f1e8]" /><button type="button" aria-label="添加链接" title="添加链接" disabled={!draft.trim() || disabled} onClick={addLink} className="grid size-10 shrink-0 place-items-center rounded-md border border-[#b9d8cf] text-[#087f68] hover:bg-[#eef8f5] disabled:opacity-50"><Plus size={17} /></button></div>}
        </div>
      </section>
    </div>}
  </>
}
