import { useRef, useState } from 'react'
import { Plus, X } from 'lucide-react'
import { clipboardImageFiles, IMAGE_FILE_UNREADABLE_MESSAGE, inspectAndSnapshotImageFile } from './quoteProductImages'
import { MAX_IMAGE_UPLOAD_BYTES, MAX_IMAGE_UPLOAD_LABEL } from './uploadLimits'
import { bindImageHover, useImagePreview } from './ImagePreview'
import { releaseDraftImage, type DraftImage } from './quoteImport'

export function NewQuoteCadField({ images, onChange }: { images: DraftImage[]; onChange: (images: DraftImage[]) => void }) {
  const input = useRef<HTMLInputElement>(null)
  const preview = useImagePreview()
  const [error, setError] = useState('')
  const pending = useRef(false)
  const currentImages = useRef(images)
  currentImages.current = images
  const add = async (files: File[]) => {
    if (pending.current || !files.length) return
    pending.current = true
    try {
      if (files.some((file) => !file.type.startsWith('image/'))) throw new Error('CAD图仅支持图片文件。')
      if (files.some((file) => file.size > MAX_IMAGE_UPLOAD_BYTES)) throw new Error(`CAD图不能超过${MAX_IMAGE_UPLOAD_LABEL}。`)
      if (files.length + currentImages.current.length > 10) throw new Error('CAD图最多 10 张。')
      const inspected = await Promise.all(files.map(inspectAndSnapshotImageFile))
      if (inspected.some((item) => item.status === 'unreadable')) throw new Error(IMAGE_FILE_UNREADABLE_MESSAGE)
      if (inspected.some((item) => item.status === 'too_small')) throw new Error('CAD图尺寸过小，请选择清晰图片。')
      const next = inspected
        .filter((item): item is { status: 'ok'; file: File } => item.status === 'ok')
        .map(({ file }) => ({ id: crypto.randomUUID(), name: file.name, url: URL.createObjectURL(file), file }))
      onChange([...currentImages.current, ...next])
      setError('')
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'CAD图添加失败，请重试。') }
    finally { pending.current = false }
  }
  return <div data-quote-cad-field onPaste={(event) => {
    const files = clipboardImageFiles(event.clipboardData)
    if (!files.length) return
    event.preventDefault(); event.stopPropagation(); void add(files)
  }} onDragOver={(event) => event.preventDefault()} onDrop={(event) => {
    event.preventDefault(); event.stopPropagation(); void add(Array.from(event.dataTransfer.files))
  }}>
    <p className="mb-1.5 text-xs font-semibold text-text">CAD图 <span className="font-normal text-muted">选填</span></p>
    <div tabIndex={0} aria-label="CAD图，选填，可粘贴图片" className="flex min-h-14 flex-wrap items-center gap-2 rounded-md border border-dashed border-brand-soft p-2 outline-none focus:ring-2 focus:ring-brand/20">
      {images.map((image, index) => <div key={image.id} className="relative size-12">
        <button type="button" aria-label={`查看CAD图 ${image.name}`} onClick={() => preview.open(images, index)} {...bindImageHover(preview, image)} className="size-full overflow-hidden rounded border border-border"><img src={image.url} alt={image.name} className="size-full object-contain" /></button>
        <button type="button" aria-label={`删除CAD图 ${image.name}`} onClick={() => { releaseDraftImage(image); onChange(images.filter((item) => item.id !== image.id)) }} className="absolute -right-1 -top-1 grid size-4 place-items-center rounded bg-ink-strong/90 text-white"><X size={10} /></button>
      </div>)}
      <button type="button" aria-label="添加CAD图" onClick={() => input.current?.click()} className="grid size-12 place-items-center rounded border border-dashed border-border-strong text-brand"><Plus size={18} /></button>
      <input ref={input} type="file" aria-label="选择CAD图" accept="image/*" multiple className="hidden" onChange={(event) => { void add(Array.from(event.currentTarget.files ?? [])); event.currentTarget.value = '' }} />
    </div>
    {error && <p role="alert" className="mt-1 text-xs text-danger">{error}</p>}
  </div>
}
