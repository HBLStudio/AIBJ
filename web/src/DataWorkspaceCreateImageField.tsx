import { useRef, useState } from 'react'
import { ClipboardPaste, ImagePlus, Plus, X } from 'lucide-react'
import { planDataWorkspaceImageAdd, planDataWorkspaceImageDelete, type DataWorkspaceImagePlanOk } from './dataWorkspaceImages'
import type { DataWorkspaceImage } from './dataWorkspaceRecords'

// Draft previews belong to the create dialog, above its overlay rather than the page preview provider.
export function DataWorkspaceCreateImageField({ column, images, disabled, saved, onSave, onError, onPasteHover, onPreview }: {
  column: string
  images: DataWorkspaceImage[]
  disabled: boolean
  saved: boolean
  onSave: (plan: DataWorkspaceImagePlanOk) => void
  onError: (message: string) => void
  onPasteHover: (active: boolean) => void
  onPreview: (images: DataWorkspaceImage[], index: number) => void
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [hovered, setHovered] = useState(false)
  const [broken, setBroken] = useState<Set<string>>(new Set())
  const locked = disabled || saved
  const commit = (plan: ReturnType<typeof planDataWorkspaceImageAdd>) => {
    if (locked) return
    if ('error' in plan) onError(plan.error)
    else onSave(plan)
  }
  return <div role="group" aria-label={`${column}上传区`}
    onMouseEnter={() => { setHovered(true); onPasteHover(!locked) }}
    onMouseLeave={() => { setHovered(false); onPasteHover(false) }}
    className={`rounded-lg border border-dashed p-3 transition ${hovered && !locked ? 'border-[#087f68] bg-[#e8f8f1]' : 'border-[#9bcfc0] bg-[#f5fcf9]'}`}>
    {images.length === 0 && saved ? <p className="text-sm text-muted">未添加图片。</p> : images.length === 0 ? <button type="button" aria-label={`选择或粘贴${column}`} disabled={locked} onClick={() => inputRef.current?.click()}
      className="flex min-h-[132px] w-full flex-col items-center justify-center text-center disabled:opacity-50">
      <span className="flex gap-2 text-[#4aa183]"><ImagePlus size={22} /><ClipboardPaste size={22} /></span>
      <span className="mt-2 text-sm font-semibold text-[#1f5f46]">选择或粘贴图片</span>
      <span className="mt-1 text-xs text-[#607078]">点击选择文件，或按 Ctrl+V</span>
    </button> : <div className="flex flex-wrap items-start gap-2">
      {images.map((image, index) => <div key={image.id ?? image.url} className="relative size-[72px] shrink-0 overflow-hidden rounded-md border border-[#dce5e6] bg-white">
        <button type="button" aria-label={`查看${image.name}`} disabled={disabled} onClick={() => onPreview(images, index)}
          className="grid size-full cursor-zoom-in place-items-center overflow-hidden">
          {broken.has(image.url) ? <span className="px-1 text-center text-[10px] text-warning">图片不可用</span> : <img src={image.url} alt={image.name} className="size-full object-cover"
            onError={() => setBroken((current) => new Set(current).add(image.url))} />}
        </button>
        {!saved && <button type="button" aria-label={`删除${image.name}`} disabled={disabled} onClick={() => commit(planDataWorkspaceImageDelete(images, index))}
          className="absolute right-0.5 top-0.5 grid size-5 place-items-center rounded bg-white/95 text-danger hover:bg-danger-surface disabled:opacity-50"><X size={12} /></button>}
      </div>)}
      {!saved && <button type="button" aria-label={`添加${column}`} disabled={disabled} onClick={() => inputRef.current?.click()}
        className="grid size-[72px] shrink-0 place-items-center rounded-md border border-dashed border-[#b9d8cf] bg-white text-[#087f68] hover:bg-[#eef8f5] disabled:opacity-50"><Plus size={20} /></button>}
    </div>}
    {images.length > 0 && <p className={`mt-2 text-xs ${saved ? 'text-[#1f5f46]' : 'text-[#607078]'}`}>{saved ? '本列图片已保存，不会重复上传。' : '可继续选择或粘贴图片'}</p>}
    <input ref={inputRef} type="file" accept="image/*" multiple className="hidden" aria-label={`添加${column}文件`} disabled={locked}
      onChange={(event) => {
        const files = Array.from(event.target.files ?? [])
        event.target.value = ''
        if (files.length) commit(planDataWorkspaceImageAdd(images, files))
      }} />
  </div>
}
