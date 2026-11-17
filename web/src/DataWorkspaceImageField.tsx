import { useRef, useState, type ChangeEvent, type MouseEvent } from 'react'
import { ClipboardPaste, ImagePlus, Plus, X } from 'lucide-react'
import { planDataWorkspaceImageAdd, planDataWorkspaceImageDelete, type DataWorkspaceImagePlanOk } from './dataWorkspaceImages'
import type { DataWorkspaceImage } from './dataWorkspaceRecords'
import { bindImageHover, useImagePreview } from './ImagePreview'
import { DisplayImage } from './DisplayImage'

export function DataWorkspaceImageField({
  column,
  images,
  disabled,
  onSave,
  onError,
  onPasteHover,
}: {
  column: string
  images: DataWorkspaceImage[]
  disabled?: boolean
  onSave: (plan: DataWorkspaceImagePlanOk) => void
  onError: (message: string) => void
  onPasteHover?: (active: boolean) => void
}) {
  const preview = useImagePreview()
  const addInput = useRef<HTMLInputElement>(null)
  const [broken, setBroken] = useState<Set<string>>(new Set())
  const [hovered, setHovered] = useState(false)

  const commit = (plan: ReturnType<typeof planDataWorkspaceImageAdd>) => {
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

  const openPicker = (event?: MouseEvent) => {
    event?.stopPropagation()
    if (disabled) return
    addInput.current?.click()
  }

  const setPasteActive = (active: boolean) => {
    setHovered(active)
    onPasteHover?.(active)
  }

  const fileInput = (
    <input
      ref={addInput}
      type="file"
      accept="image/*"
      multiple
      className="hidden"
      aria-label={`添加${column}文件`}
      disabled={disabled}
      onChange={handleAdd}
    />
  )
  const zoneClass = hovered
    ? 'border-[#087f68] bg-[#e8f8f1] shadow-[inset_0_0_0_2px_rgba(8,127,104,0.14)]'
    : 'border-[#9bcfc0] bg-[#f5fcf9]'

  return (
    <div
      role="group"
      aria-label={`${column}上传区`}
      onMouseEnter={() => setPasteActive(true)}
      onMouseLeave={() => setPasteActive(false)}
      className={`rounded-lg border border-dashed p-3 transition ${zoneClass}`}
    >
      {images.length === 0 ? (
        <button
          type="button"
          aria-label={`选择或粘贴${column}`}
          title="粘贴图片或点击选择文件"
          disabled={disabled}
          onClick={() => openPicker()}
          className="flex min-h-[132px] w-full flex-col items-center justify-center text-center disabled:opacity-50"
        >
          <div className="flex items-center justify-center gap-2">
            <ImagePlus size={22} className="text-[#4aa183]" />
            <ClipboardPaste size={22} className="text-[#4aa183]" />
          </div>
          <span className="mt-2 text-sm font-semibold text-[#1f5f46]">选择或粘贴图片</span>
          <span className="mt-1 text-xs text-[#607078]">点击选择文件，或按 Ctrl+V</span>
        </button>
      ) : (
        <div className="flex flex-wrap items-start gap-2">
          {images.map((image, index) => (
            <div key={image.id ?? `${image.url}-${index}`} className="relative size-[72px] shrink-0 overflow-hidden rounded-md border border-[#dce5e6] bg-white" {...(broken.has(image.url) ? {} : bindImageHover(preview, image))}>
              <button
                type="button"
                aria-label={`查看${image.name}`}
                disabled={disabled}
                onClick={() => { if (!disabled) preview.open(images, index) }}
                className="grid size-full cursor-zoom-in place-items-center overflow-hidden"
              >
                {broken.has(image.url) ? (
                  <span className="px-1 text-center text-[10px] leading-tight text-[#9a722d]">图片不可用</span>
                ) : (
                  <DisplayImage
                    src={image.url}
                    size="detail"
                    alt={image.name}
                    className="size-full object-cover"
                    onError={() => setBroken((current) => new Set(current).add(image.url))}
                  />
                )}
              </button>
              <button
                type="button"
                aria-label={`删除${image.name}`}
                disabled={disabled}
                onClick={() => commit(planDataWorkspaceImageDelete(images, index))}
                className="absolute right-0.5 top-0.5 z-[1] grid size-5 place-items-center rounded bg-white/95 text-[#a94a36] hover:bg-[#fff7f5] disabled:opacity-50"
              >
                <X size={12} />
              </button>
            </div>
          ))}
          <button
            type="button"
            aria-label={`添加${column}`}
            title="粘贴图片或点击选择文件"
            disabled={disabled}
            onClick={() => openPicker()}
            className="grid size-[72px] shrink-0 place-items-center rounded-md border border-dashed border-[#b9d8cf] bg-white text-[#087f68] hover:bg-[#eef8f5] disabled:opacity-50"
          >
            <Plus size={20} />
          </button>
        </div>
      )}
      {images.length > 0 && (
        <p className="mt-2 text-xs text-[#8a979d]">可继续选择或粘贴图片</p>
      )}
      {fileInput}
    </div>
  )
}
