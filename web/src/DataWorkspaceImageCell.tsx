import { useRef, useState, type ChangeEvent, type MouseEvent } from 'react'
import { Plus, X } from 'lucide-react'
import {
  planDataWorkspaceImageAdd,
  planDataWorkspaceImageDelete,
  type DataWorkspaceImagePlanOk,
} from './dataWorkspaceImages'
import type { DataWorkspaceImage } from './dataWorkspaceRecords'
import { bindImageHover, useImagePreview } from './ImagePreview'
import { DisplayImage } from './DisplayImage'

export function DataWorkspaceImageCell({
  column,
  images,
  disabled,
  readOnly = false,
  selected,
  onSave,
  onError,
  onPasteHover,
}: {
  column: string
  images: DataWorkspaceImage[]
  disabled?: boolean
  readOnly?: boolean
  selected?: boolean
  onSave: (plan: DataWorkspaceImagePlanOk) => void
  onError: (message: string) => void
  onPasteHover?: (active: boolean) => void
}) {
  const preview = useImagePreview()
  const addInput = useRef<HTMLInputElement>(null)
  const [broken, setBroken] = useState<Set<string>>(new Set())
  const [hovered, setHovered] = useState(false)

  const commit = (plan: ReturnType<typeof planDataWorkspaceImageAdd>) => {
    if (readOnly || disabled) return
    if ('error' in plan) {
      onError(plan.error)
      return
    }
    onSave(plan)
  }

  const handleAdd = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? [])
    event.target.value = ''
    if (files.length) commit(planDataWorkspaceImageAdd(images, files))
  }

  const stopCellSelect = (event: MouseEvent) => {
    event.stopPropagation()
  }

  const openPreview = (event: MouseEvent, index: number) => {
    event.stopPropagation()
    if (disabled) return
    preview.open(images, index)
  }

  return (
    <div
      role="group"
      aria-label={`${column}单元格`}
      onMouseEnter={() => {
        setHovered(true)
        onPasteHover?.(true)
      }}
      onMouseLeave={() => {
        setHovered(false)
        onPasteHover?.(false)
      }}
      className={`flex max-w-[240px] items-center gap-1 overflow-x-auto px-2.5 py-1 ${selected || hovered ? 'ring-2 ring-inset ring-brand' : ''}`}
    >
      {images.map((image, index) => (
        <div key={image.id ?? `${image.url}-${index}`} className="relative size-8 shrink-0 overflow-hidden rounded border border-border bg-surface-muted" {...(broken.has(image.url) ? {} : bindImageHover(preview, image))}>
          <button
            type="button"
            aria-label={`查看${image.name}`}
            disabled={disabled}
            onMouseDown={stopCellSelect}
            onClick={(event) => openPreview(event, index)}
            className="grid size-8 cursor-zoom-in place-items-center overflow-hidden"
          >
            {broken.has(image.url) ? (
              <span className="px-0.5 text-center text-[10px] leading-tight text-[#9a722d]">图片不可用</span>
            ) : (
              <DisplayImage
                src={image.url}
                size="thumb"
                alt={image.name}
                loading="lazy"
                decoding="async"
                className="size-full object-cover"
                onError={() => setBroken((current) => new Set(current).add(image.url))}
              />
            )}
          </button>
          {!readOnly && <button
            type="button"
            aria-label={`删除${image.name}`}
            disabled={disabled}
            onMouseDown={stopCellSelect}
            onClick={() => commit(planDataWorkspaceImageDelete(images, index))}
            className="absolute right-0 top-0 z-[1] grid size-3.5 place-items-center rounded-bl bg-white/95 text-danger hover:bg-danger-surface disabled:opacity-50"
          >
            <X size={9} />
          </button>}
        </div>
      ))}
      {!readOnly && <button
        type="button"
        aria-label={`添加${column}`}
        title={disabled ? undefined : '粘贴图片或点击选择文件'}
        disabled={disabled}
        onClick={() => addInput.current?.click()}
        className="grid size-8 shrink-0 place-items-center rounded border border-dashed border-border-strong text-brand hover:bg-brand-surface disabled:opacity-50"
      >
        <Plus size={14} />
      </button>}
      <input
        ref={addInput}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        aria-label={`添加${column}文件`}
        disabled={disabled || readOnly}
        onChange={handleAdd}
      />
    </div>
  )
}
