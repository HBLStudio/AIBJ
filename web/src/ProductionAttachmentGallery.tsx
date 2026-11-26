import { ChevronLeft, ChevronRight, Download, Eye, FileText, ImageOff } from 'lucide-react'
import { useState } from 'react'
import { isProductionVideoAttachment } from '../../shared/production-media'
import { bindImageHover, useImagePreview } from './ImagePreview'
import type { ProductionAttachment } from './productionWorkspaceTypes'
import { DisplayImage } from './DisplayImage'

function isImage(item: ProductionAttachment) {
  return item.contentType?.startsWith('image/') || /\.(jpe?g|png|gif|webp|avif|heic)$/i.test(item.name)
}

export function ProductionAttachmentGallery({
  images,
  index,
  label,
  onSelect,
  zoom = true,
}: {
  images: ProductionAttachment[]
  index: number
  label: string
  onSelect: (index: number) => void
  zoom?: boolean
}) {
  const preview = useImagePreview()
  const [failedUrl, setFailedUrl] = useState<string | null>(null)
  const count = images.length
  const current = count ? images[Math.min(Math.max(index, 0), count - 1)] : undefined
  const step = (delta: number) => onSelect((Math.max(index, 0) + delta + count) % count)
  return (
    <div role="region" aria-label={`${label}预览`} className="relative flex min-h-[280px] flex-1 items-center justify-center overflow-hidden rounded-md border border-[#edf1f2] bg-[#f6f9f8]">
      {current ? (
        <>
          {failedUrl === current.url ? <div className="space-y-3 p-4 text-center text-sm"><p role="alert">附件暂时无法预览，请重试或下载查看。</p><button type="button" onClick={() => setFailedUrl(null)} className="mr-3 text-[#087f68] underline">重试预览</button><a href={current.url} download={current.name} className="text-[#087f68] underline">下载附件</a></div> : isProductionVideoAttachment(current) ? (
            <div className="flex size-full min-h-[280px] flex-col items-center justify-center bg-[#172322]">
              <video key={current.url} src={current.url} controls playsInline preload="metadata" aria-label={current.name || label} onError={() => setFailedUrl(current.url)} className="max-h-[min(65vh,640px)] w-full" />
              <span className="max-w-full truncate px-3 py-2 text-xs text-white/80">{current.name}</span>
            </div>
          ) : isImage(current) && !zoom ? (
            <img src={current.url} alt={current.name || label} onError={() => setFailedUrl(current.url)} className="max-h-[min(65vh,640px)] max-w-full object-contain" />
          ) : isImage(current) ? (
            <button type="button" aria-label={`放大查看 ${current.name || label}`} onClick={() => preview.open(images.filter(isImage).map((item) => ({ url: item.url, name: item.name })), images.filter(isImage).findIndex((item) => item.fileToken === current.fileToken))} {...bindImageHover(preview, { url: current.url, name: current.name })} className="group relative grid size-full min-h-[280px] place-items-center cursor-zoom-in">
              <DisplayImage src={current.url} size="detail" alt={current.name || label} onError={() => setFailedUrl(current.url)} className="max-h-[min(65vh,640px)] max-w-full object-contain" />
              <span className="absolute inset-0 grid place-items-center bg-[#1f3038]/0 text-white opacity-0 transition group-hover:bg-[#1f3038]/20 group-hover:opacity-100"><Eye size={26} /></span>
            </button>
          ) : (
            <a href={current.url} target="_blank" rel="noopener noreferrer" className="flex min-h-[280px] flex-col items-center justify-center gap-2 px-4 text-sm text-[#40525b]">
              <FileText size={32} className="text-[#087f68]" /><span>{current.name || label}</span><span className="inline-flex items-center gap-1 text-xs text-[#087f68]"><Download size={13} />打开附件</span>
            </a>
          )}
          {count > 1 && <>
            <button type="button" aria-label={`上一项${label}`} onClick={() => step(-1)} className="absolute left-2 top-1/2 z-10 grid size-9 -translate-y-1/2 place-items-center rounded-md bg-[#1f3038] text-white hover:bg-[#263e47]"><ChevronLeft size={20} /></button>
            <button type="button" aria-label={`下一项${label}`} onClick={() => step(1)} className="absolute right-2 top-1/2 z-10 grid size-9 -translate-y-1/2 place-items-center rounded-md bg-[#1f3038] text-white hover:bg-[#263e47]"><ChevronRight size={20} /></button>
            <span aria-live="polite" className="absolute right-2 top-2 z-10 rounded bg-[#1f3038] px-2 py-0.5 text-xs font-medium text-white">{Math.min(index, count - 1) + 1} / {count}</span>
          </>}
        </>
      ) : <span className="flex flex-col items-center gap-2 px-3 text-center text-sm text-[#607078]"><ImageOff size={24} aria-hidden="true" /><span>暂无{label}</span><span className="text-xs text-[#607078]">当前步骤可上传后在这里预览</span></span>}
    </div>
  )
}
