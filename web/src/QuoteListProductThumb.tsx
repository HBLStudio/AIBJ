import { Gem, LoaderCircle } from 'lucide-react'
import { quoteIsUrgent } from '../../shared/quote-urgent'
import { imagesForPreview } from './detailImageSet'
import { bindImageHover, useImagePreview } from './ImagePreview'
import { ListUrgentMark } from './ListUrgentMark'
import { quoteRecognitionOverlayLabel } from './quoteRecognitionUi'
import type { QuoteRow } from './quoteTypes'
import { DisplayImage } from './DisplayImage'

export function QuoteListProductThumb({
  quote,
  nowMs,
}: {
  quote: QuoteRow
  nowMs: number
}) {
  const preview = useImagePreview()
  const images = imagesForPreview(quote.images, quote.image, `${quote.item} 产品图`)
  const overlay = quoteRecognitionOverlayLabel(quote, nowMs)
  const urgent = quoteIsUrgent(quote.status, quote.urgentAt)
  const sku = quote.sku?.trim()
  const identifier = sku || quote.businessId?.trim()
  return (
    <div className="mx-auto w-14">
      <div data-quote-list-thumb className="relative grid size-14 place-items-center overflow-hidden rounded-md bg-brand-surface text-brand">
        {images[0] ? (
          <button type="button" aria-label={`放大查看 ${quote.item} 产品图`} onClick={(event) => { event.stopPropagation(); preview.open(images, 0) }} {...bindImageHover(preview, images[0])} className="size-full cursor-zoom-in">
            <DisplayImage src={images[0].url} size="thumb" alt={`${quote.item} 产品图`} loading="lazy" decoding="async" className="size-full object-cover" />
          </button>
        ) : identifier && !overlay ? (
          <span className="grid w-full min-w-0 gap-0.5 text-center leading-4" title={`单据编号：${quote.businessId || '未填写'} · SKU：${sku || '未填写'}`}>
            <span className="text-xs text-muted">{sku ? 'SKU' : '单号'}</span>
            <span className="truncate px-0.5 text-xs font-semibold tabular-nums">{identifier.length > 6 ? `…${identifier.slice(-5).replace(/^[-_]/, '')}` : identifier}</span>
          </span>
        ) : <Gem size={24} />}
        {overlay ? (
          <div data-quote-recognition-overlay className="pointer-events-none absolute inset-0 grid place-items-center bg-[#8a5b13]/75 text-white" aria-hidden="true">
            <span className="flex flex-col items-center gap-0.5">
              <LoaderCircle size={12} className="animate-spin" />
              <span className="text-[10px] font-semibold leading-none tabular-nums">{overlay}</span>
            </span>
          </div>
        ) : null}
        {urgent ? <ListUrgentMark /> : null}
      </div>
    </div>
  )
}
