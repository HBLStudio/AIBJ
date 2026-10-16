import { useEffect, useState, type DragEvent, type ReactNode } from 'react'
import { FileUp, Trash2, UploadCloud } from 'lucide-react'
import { DetailImageGallery } from './DetailImageGallery'
import { bindImageHover, useImagePreview } from './ImagePreview'
import { clipboardImageFiles, isEditablePasteTarget } from './quoteProductImages'
import type { ProductionAttachment } from './productionWorkspaceTypes'

type PendingFile = { file: File; url: string }

function isImageFile(file: File) {
  return file.type.startsWith('image/')
}

export function shouldAcceptProductionTaskPaste(target: EventTarget | null, disabled?: boolean) {
  if (disabled) return false
  return !isEditablePasteTarget(target)
}

export function ProductionTaskUpload({
  label,
  accept,
  files,
  disabled,
  fill,
  onAdd,
  onRemove,
}: {
  label: string
  accept: string
  files: File[]
  disabled?: boolean
  fill?: boolean
  onAdd: (files: File[]) => void
  onRemove: (index: number) => void
}) {
  const preview = useImagePreview()
  const [dragging, setDragging] = useState(false)
  const [pending, setPending] = useState<PendingFile[]>([])
  useEffect(() => {
    const next = files.map((file) => ({ file, url: isImageFile(file) ? URL.createObjectURL(file) : '' }))
    setPending(next)
    return () => { next.forEach((item) => { if (item.url) URL.revokeObjectURL(item.url) }) }
  }, [files])
  const take = (list: FileList | File[] | null) => {
    const selected = Array.from(list ?? [])
    if (selected.length) onAdd(selected)
  }
  useEffect(() => {
    if (disabled) return
    const onPaste = (event: ClipboardEvent) => {
      if (!shouldAcceptProductionTaskPaste(event.target, disabled)) return
      const pasted = clipboardImageFiles(event.clipboardData)
      if (!pasted.length) return
      event.preventDefault()
      onAdd(pasted)
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  })
  const onDrop = (event: DragEvent<HTMLLabelElement>) => {
    event.preventDefault()
    setDragging(false)
    if (!disabled) take(event.dataTransfer.files)
  }
  return (
    <div className={fill ? 'flex min-h-[280px] flex-1 flex-col space-y-2' : 'space-y-2'}>
      <label
        onDragEnter={(event) => { event.preventDefault(); if (!disabled) setDragging(true) }}
        onDragOver={(event) => { event.preventDefault(); if (!disabled) setDragging(true) }}
        onDragLeave={(event) => { if (event.currentTarget.contains(event.relatedTarget as Node)) return; setDragging(false) }}
        onDrop={onDrop}
        className={`flex cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed px-4 py-4 text-center ${fill ? 'min-h-[280px] flex-1' : 'min-h-24'} ${disabled ? 'cursor-not-allowed border-[#dce5e6] bg-[#f8fafb] text-[#607078]' : dragging ? 'border-[#087f68] bg-[#eaf8f3] text-[#087f68]' : 'border-[#8fc9b8] bg-white text-[#087f68] hover:bg-[#f3faf7]'}`}
      >
        <UploadCloud size={24} />
        <span className="mt-2 text-sm font-semibold">{label}</span>
        {!disabled && <span className="mt-1 text-xs font-normal text-[#5f7f76]">点击选择或粘贴</span>}
        <input
          type="file"
          accept={accept}
          multiple
          disabled={disabled}
          aria-label={label}
          className="sr-only"
          onChange={(event) => { take(event.target.files); event.currentTarget.value = '' }}
        />
      </label>
      {pending.length > 0 && (
        <ul className="grid grid-cols-4 gap-2 md:grid-cols-6">
          {pending.map((item, index) => (
            <li key={`${item.file.name}-${index}`} className="relative">
              {item.url ? (
                <button
                  type="button"
                  aria-label={`查看待上传 ${item.file.name}`}
                  className="block aspect-square w-full overflow-hidden rounded-md border border-[#8fc9b8] bg-white"
                  onClick={() => preview.open({ url: item.url, name: item.file.name })}
                  {...bindImageHover(preview, { url: item.url, name: item.file.name })}
                >
                  <img src={item.url} alt={item.file.name} className="size-full object-cover" />
                </button>
              ) : (
                <div className="flex aspect-square items-center justify-center rounded-md border border-[#8fc9b8] bg-white px-1 text-center text-[11px] text-[#52645c]">
                  <FileUp size={16} className="mr-1 shrink-0" />
                  <span className="truncate">{item.file.name}</span>
                </div>
              )}
              <button
                type="button"
                aria-label={`移除 ${item.file.name}`}
                disabled={disabled}
                onClick={() => onRemove(index)}
                className="absolute -right-1 -top-1 grid size-6 place-items-center rounded-full border border-[#e6c8c1] bg-white text-[#a94a36] hover:bg-[#fff7f5]"
              >
                <Trash2 size={12} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export function ProductionMediaSection({
  title,
  images,
  imageIndex,
  upload,
  onSelectImage,
}: {
  title: string
  images: ProductionAttachment[]
  imageIndex: number
  upload?: ReactNode
  onSelectImage: (index: number) => void
}) {
  return (
    <section aria-label={title} className="rounded-lg border border-[#dce5e6] bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.035)]">
      <h2 className="mb-3 text-sm font-semibold text-[#2a3c45]">{title}</h2>
      {images.length > 0 && (
        <div className="mb-3 min-h-[240px]">
          <DetailImageGallery
            images={images.map((image) => ({ url: image.url, name: image.name, id: image.fileToken }))}
            index={Math.min(imageIndex, Math.max(images.length - 1, 0))}
            listLabel={title}
            onSelect={onSelectImage}
          />
        </div>
      )}
      {upload}
    </section>
  )
}

export function ProductionActionBar({ children }: { children: ReactNode }) {
  return (
    <div aria-label="操作" className="flex flex-wrap items-center justify-end gap-2">
      {children}
    </div>
  )
}
