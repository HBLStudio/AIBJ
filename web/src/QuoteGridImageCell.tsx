import { Plus, X } from 'lucide-react'
import { bindImageHover, useImagePreview } from './ImagePreview'
import type { DraftImage } from './quoteImport'

export function QuoteGridImageCell({ images, row, label, height, onAdd, onRemove }: { images: DraftImage[]; row: number; label: string; height: number; onAdd: () => void; onRemove: (id: string) => void }) {
  const preview = useImagePreview()
  const size = Math.max(28, Math.min(120, height - 12))
  return <div className="flex items-center gap-1 overflow-x-auto py-1">
    {images.map((image, index) => <div key={image.id} className="group relative shrink-0 overflow-visible rounded border border-border bg-surface-muted" style={{ width: size, height: size }}>
      <button type="button" aria-label={`查看第${row + 1}行${label === '产品图片' ? '图片' : label} ${image.name}`} onClick={(event) => { event.stopPropagation(); preview.open(images, index) }} {...bindImageHover(preview, image)} className="size-full cursor-zoom-in"><img src={image.url} alt={image.name} title={image.name} width={size} height={size} loading="lazy" decoding="async" className="size-full object-contain" /></button>
      <button type="button" aria-label={`删除第${row + 1}行${label === '产品图片' ? '图片' : label} ${image.name}`} title="删除这张图片" onClick={(event) => { event.stopPropagation(); onRemove(image.id) }} className="absolute -right-1.5 -top-1.5 z-[2] grid size-4 place-items-center rounded bg-ink-strong/90 text-white"><X size={10} /></button>
    </div>)}
    <button type="button" aria-label={`第${row + 1}行添加${label}`} onClick={onAdd} className="grid shrink-0 place-items-center rounded-sm border border-dashed border-border-strong text-brand" style={{ width: size, height: size }}><Plus size={14} /></button>
  </div>
}
