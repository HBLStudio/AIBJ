import { FileImage } from 'lucide-react'
import { DisplayImage } from './DisplayImage'
import type { DetailImage } from './detailImageSet'
import { bindImageHover, useImagePreview } from './ImagePreview'

export function QuoteCadPreview({ images, thumbnail = false }: { images?: DetailImage[]; thumbnail?: boolean }) {
  const preview = useImagePreview()
  if (!images?.length) return thumbnail ? <span aria-label="无CAD图">—</span> : null
  const first = images[0]
  const label = `查看CAD图（${images.length}张）`
  return <button type="button" aria-label={label} title={label} onClick={(event) => {
    event.stopPropagation()
    preview.open(images)
  }} onDoubleClick={(event) => event.stopPropagation()} {...(thumbnail ? bindImageHover(preview, first) : {})}
  className={thumbnail ? 'relative mx-auto block size-14 overflow-hidden rounded-md bg-brand-surface focus-visible:ring-2 focus-visible:ring-focus' : 'inline-flex h-8 items-center gap-1 whitespace-nowrap rounded border border-border px-2 text-xs font-medium text-brand hover:bg-brand-surface focus-visible:ring-2 focus-visible:ring-focus'}>
    {thumbnail ? <>
      <DisplayImage src={first.url} alt="" size="thumb" loading="lazy" decoding="async" className="size-full object-contain" />
      {images.length > 1 && <span aria-hidden="true" className="absolute bottom-0.5 right-0.5 rounded bg-black/70 px-1 text-[10px] text-white">{images.length}</span>}
    </> : <><FileImage size={14} aria-hidden="true" />CAD图 {images.length}</>}
  </button>
}
