import { useEffect, useState } from 'react'
import { ImageOff, Paperclip, X } from 'lucide-react'
import { ProductionAttachmentGrid } from './ProductionAttachmentGrid'
import type { ProductionAttachmentDraft } from './useProductionTableAttachments'

function PendingFile({ file, compact }: { file: File; compact: boolean }) {
  const [url, setUrl] = useState('')
  const [failedUrl, setFailedUrl] = useState('')
  useEffect(() => {
    if (!file.type.startsWith('image/')) return
    const next = URL.createObjectURL(file)
    setUrl(next)
    return () => URL.revokeObjectURL(next)
  }, [file])
  const failed = url && failedUrl === url
  return <>
    {url ? <span className={compact ? 'grid size-full min-h-0 place-items-center overflow-hidden rounded bg-white' : 'grid size-9 shrink-0 place-items-center overflow-hidden rounded bg-white'}>
      {failed ? <ImageOff size={16} role="img" aria-label={'无法预览 ' + file.name} className="text-[#8a712a]" /> : <img src={url} alt={file.name} onError={() => setFailedUrl(url)} className="size-full object-contain" />}
    </span> : <Paperclip size={13} className="shrink-0" />}
    <span className={compact ? 'sr-only' : 'min-w-0 flex-1 truncate'} title={file.name}>{file.name}</span>
  </>
}

export function ProductionAttachmentDraftCell({ draft, disabled, onRemove }: { draft: ProductionAttachmentDraft; disabled: boolean; onRemove: (index: number) => void }) {
  const compact = draft.files.every((file) => file.type.startsWith('image/'))
  const items = draft.files.map((file, index) => <div role="listitem" key={index + ':' + file.name + ':' + file.lastModified + ':' + file.size} title={file.name} className={compact ? 'relative size-full min-w-0 min-h-0' : 'flex min-w-0 items-center gap-1'}>
        <PendingFile file={file} compact={compact} />
        <button type="button" aria-label={'移除待保存文件 ' + file.name} title={'移除 ' + file.name} disabled={disabled} onClick={(event) => { event.stopPropagation(); onRemove(index) }} className={(compact ? 'absolute right-0.5 top-0.5 grid size-4 place-items-center rounded-full border border-[#e2d6ac] bg-white' : 'shrink-0 rounded p-0.5') + ' hover:bg-[#f6e5dc] disabled:opacity-40'}><X size={12} /></button>
      </div>)
  return <div className="production-attachment-draft rounded border border-[#e2d6ac] bg-[#fffdf4] p-1 text-left text-[11px]">
    <div role="list" aria-label={draft.label + '待保存文件'} className="min-h-0 flex-1 overflow-y-auto">{compact ? <ProductionAttachmentGrid count={draft.files.length}>{items}</ProductionAttachmentGrid> : <div className="space-y-1">{items}</div>}</div>
    <span className="mt-0.5 block text-center text-[#8a712a]">待保存 {draft.files.length} 个{draft.pasteMode === 'replace' ? ' · 覆盖原图' : draft.pasteMode === 'append' ? ' · 追加图片' : draft.slot === 'cadImages' ? ' · 替换当前版本' : ''}</span>
    {draft.error && <p role="alert" className="mt-1 break-words text-danger">{draft.error}</p>}
  </div>
}
