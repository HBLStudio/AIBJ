import { useEffect, useState } from 'react'
import { ImageOff, Paperclip, X } from 'lucide-react'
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
    {url ? <span className={compact ? 'grid aspect-square w-full max-w-10 place-items-center overflow-hidden rounded bg-white' : 'grid size-9 shrink-0 place-items-center overflow-hidden rounded bg-white'}>
      {failed ? <ImageOff size={16} role="img" aria-label={'无法预览 ' + file.name} className="text-[#8a712a]" /> : <img src={url} alt={file.name} onError={() => setFailedUrl(url)} className="size-full object-contain" />}
    </span> : <Paperclip size={13} className="shrink-0" />}
    <span className={compact ? 'sr-only' : 'min-w-0 flex-1 truncate'} title={file.name}>{file.name}</span>
  </>
}

export function ProductionAttachmentDraftCell({ draft, disabled, onRemove }: { draft: ProductionAttachmentDraft; disabled: boolean; onRemove: (index: number) => void }) {
  const compact = draft.files.every((file) => file.type.startsWith('image/'))
  return <div className="my-1 min-w-0 rounded border border-[#e2d6ac] bg-[#fffdf4] p-1 text-left text-[11px]">
    <ul aria-label={draft.label + '待保存文件'} className={compact ? 'grid max-h-24 gap-1.5 overflow-y-auto p-1' : 'max-h-28 space-y-1 overflow-y-auto'} style={compact ? { gridTemplateColumns: 'repeat(auto-fit, minmax(40px, 1fr))' } : undefined}>
      {draft.files.map((file, index) => <li key={index + ':' + file.name + ':' + file.lastModified + ':' + file.size} title={file.name} className={compact ? 'relative flex min-w-0 justify-center' : 'flex min-w-0 items-center gap-1'}>
        <PendingFile file={file} compact={compact} />
        <button type="button" aria-label={'移除待保存文件 ' + file.name} title={'移除 ' + file.name} disabled={disabled} onClick={(event) => { event.stopPropagation(); onRemove(index) }} className={(compact ? 'absolute -right-1 -top-1 grid size-4 place-items-center rounded-full border border-[#e2d6ac] bg-white' : 'shrink-0 rounded p-0.5') + ' hover:bg-[#f6e5dc] disabled:opacity-40'}><X size={12} /></button>
      </li>)}
    </ul>
    <span className="mt-0.5 block text-center text-[#8a712a]">待保存 {draft.files.length} 个{draft.slot === 'cadImages' ? ' · 替换当前版本' : ''}</span>
    {draft.error && <p role="alert" className="mt-1 break-words text-danger">{draft.error}</p>}
  </div>
}
