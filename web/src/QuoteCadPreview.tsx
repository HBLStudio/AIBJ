import { DisplayImage } from './DisplayImage'
import type { DetailImage } from './detailImageSet'
import { bindImageHover, useImagePreview } from './ImagePreview'

export function QuoteCadPreview({ images }: { images?: DetailImage[] }) {
  const preview = useImagePreview()
  if (!images?.length) return <span aria-label="无CAD图">—</span>
  const first = images[0]
  const label = `查看CAD图（${images.length}张）`
  return <button type="button" aria-label={label} title={label} onClick={(event) => {
    event.stopPropagation()
    preview.open(images)
  }} onDoubleClick={(event) => event.stopPropagation()} {...bindImageHover(preview, first)}
  className="relative mx-auto block size-14 overflow-hidden rounded-md bg-brand-surface focus-visible:ring-2 focus-visible:ring-focus">
    <DisplayImage src={first.url} alt="" size="thumb" loading="lazy" decoding="async" className="size-full object-contain" />
    {images.length > 1 && <span aria-hidden="true" className="absolute bottom-0.5 right-0.5 rounded bg-black/70 px-1 text-[10px] text-white">{images.length}</span>}
  </button>
}
