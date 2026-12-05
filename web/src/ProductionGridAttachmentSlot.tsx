import { useEffect, useRef, useState } from 'react'
import { FileCode2, Plus, X } from 'lucide-react'
import type { ProductionOrderFile } from './ProductionOrderDialog'

type FileItem = ProductionOrderFile & { fileIndex: number }
type Props = {
  row: number; label: string; accept?: string; disabled: boolean; items: FileItem[]
  onFiles: (files: File[]) => void
  onRemove: (index: number) => void
}

function FilePreview({ item, label, disabled, onRemove }: { item: FileItem; label: string; disabled: boolean; onRemove: () => void }) {
  const [url, setUrl] = useState('')
  useEffect(() => {
    if (item.slot === 'dxfFiles') return
    const preview = URL.createObjectURL(item.file)
    setUrl(preview)
    return () => URL.revokeObjectURL(preview)
  }, [item.file, item.slot])

  return <div className={`relative flex h-8 max-w-full shrink-0 items-center gap-1 rounded border border-[#e1e9e9] bg-white ${item.slot === 'dxfFiles' ? 'px-1' : 'w-8'}`} title={item.file.name}>
    {item.slot === 'dxfFiles'
      ? <FileCode2 size={15} className="shrink-0 text-[#61727b]" />
      : <img src={url || undefined} alt={item.file.name} className="size-full rounded bg-[#f4f7f7] object-contain" />}
    {item.slot === 'dxfFiles' && <span className="max-w-28 truncate text-[11px] text-[#40525b]">{item.file.name}</span>}
    <button type="button" aria-label={label} disabled={disabled} onClick={onRemove}
      className={`grid shrink-0 place-items-center rounded text-[#607078] hover:bg-[#fff1ee] hover:text-[#a94a36] disabled:opacity-40 ${item.slot === 'dxfFiles' ? 'size-5' : 'absolute -right-0.5 -top-0.5 size-3 bg-white'}`}><X size={10} /></button>
  </div>
}

export function ProductionGridAttachmentSlot({ row, label, accept, disabled, items, onFiles, onRemove }: Props) {
  const fileInput = useRef<HTMLInputElement>(null)
  const input = <input ref={fileInput} aria-label={`第${row}行添加${label}`} type="file" accept={accept} multiple className="hidden" disabled={disabled}
    onChange={(event) => { onFiles(Array.from(event.target.files ?? [])); event.currentTarget.value = '' }} />
  return <div className="flex h-10 min-w-0 items-center gap-1 overflow-hidden px-1">
    <div className="flex min-w-0 items-center gap-1 overflow-x-auto">
      {items.map((item) => <FilePreview key={item.fileIndex} item={item} label={`第${row}行删除${item.file.name}`} disabled={disabled} onRemove={() => onRemove(item.fileIndex)} />)}
    </div>
    <button type="button" data-grid-attachment aria-label={`第${row}行上传${label}`} disabled={disabled} onClick={() => fileInput.current?.click()}
      title={items.length ? `继续添加${label}` : `添加${label}，也可粘贴或拖入文件`}
      className="grid size-7 shrink-0 place-items-center rounded border border-dashed border-[#b8d8cf] text-[#087f68] hover:bg-[#e8f6f1] focus-visible:outline focus-visible:outline-brand disabled:opacity-40">
      <Plus size={14} />
    </button>{input}
  </div>
}
