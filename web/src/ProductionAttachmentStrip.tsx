import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { FileText, ImageOff, Play, X } from 'lucide-react'
import { isProductionImageAttachment, isProductionVideoAttachment } from '../../shared/production-media'
import { bindImageHover, useImagePreview } from './ImagePreview'
import { PRODUCTION_IMAGE_TABS, productionImagesFor } from './productionImageTabs'
import type { ProductionAttachment, ProductionDetail } from './productionWorkspaceTypes'

function AttachmentThumbnail({ item }: { item: ProductionAttachment }) {
  const [failed, setFailed] = useState(false)
  if (failed) return <ImageOff size={24} className="text-muted" aria-label="缩略图加载失败" />
  if (isProductionVideoAttachment(item)) {
    return <>
      <video src={item.url} muted playsInline preload="metadata" aria-hidden="true" onError={() => setFailed(true)} className="pointer-events-none size-full object-contain" />
      <span className="absolute inset-0 grid place-items-center bg-black/10"><span className="grid size-9 place-items-center rounded-full bg-black/55 text-white"><Play size={18} fill="currentColor" /></span></span>
    </>
  }
  if (isProductionImageAttachment(item) || item.fileToken === 'product') {
    return <img src={item.url} alt={item.name} loading="lazy" decoding="async" onError={() => setFailed(true)} className="size-full object-contain" />
  }
  return <FileText size={28} className="text-brand" />
}

function VideoPreview({ item, onClose }: { item: ProductionAttachment; onClose: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const dialog = dialogRef.current
    dialog?.showModal()
    return () => dialog?.close()
  }, [])
  return createPortal(
    <dialog ref={dialogRef} aria-label={`视频预览 ${item.name}`} onCancel={onClose} onClick={(event) => { if (event.target === event.currentTarget) onClose() }} className="fixed inset-0 m-auto w-[calc(100%_-_2rem)] max-w-[960px] rounded-panel border border-border bg-surface p-0 text-ink shadow-panel backdrop:bg-black/60">
      <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
        <span className="min-w-0 truncate text-sm font-medium">{item.name}</span>
        <button type="button" aria-label="关闭视频预览" onClick={onClose} className="grid size-8 shrink-0 place-items-center rounded-control hover:bg-surface-muted"><X size={18} /></button>
      </div>
      <video src={item.url} controls autoPlay playsInline preload="metadata" aria-label={item.name} onError={() => setFailed(true)} className="max-h-[75vh] w-full bg-black" />
      {failed && <p role="alert" className="p-4 text-sm text-muted">视频暂时无法播放，<a href={item.url} target="_blank" rel="noopener noreferrer" className="text-brand underline">打开原文件</a>重试。</p>}
    </dialog>,
    document.body,
  )
}

export function ProductionAttachmentStrip({ detail }: { detail: ProductionDetail }) {
  const preview = useImagePreview()
  const [video, setVideo] = useState<ProductionAttachment | null>(null)
  const attachments = [...PRODUCTION_IMAGE_TABS.flatMap((tab) => productionImagesFor(detail, tab.id)
    .filter((item) => item.url)
    .map((item) => ({ ...item, category: tab.label }))),
    ...(detail.customerLogos ?? []).filter((item) => item.url).map((item) => ({ ...item, category: 'LOGO图' })),
    ...(detail.dxfFiles ?? []).filter((item) => item.url).map((item) => ({ ...item, category: '镭射 DXF 文件' })),
  ]
  const images = attachments.filter((item) => isProductionImageAttachment(item) || item.fileToken === 'product')

  return <section aria-label="产品图片与视频" className="min-w-0">
    {attachments.length ? <ul aria-label="生产附件缩略图列表" className="flex gap-3 overflow-x-auto pb-2">
      {attachments.map((item, index) => {
        const imageIndex = images.indexOf(item)
        const content = <>
          <span className="relative flex h-28 items-center justify-center overflow-hidden rounded-control border border-border bg-surface-muted"><AttachmentThumbnail item={item} /></span>
          <span className="mt-1.5 block text-xs font-medium text-muted">{item.category}{isProductionVideoAttachment(item) ? ' · 视频' : ''}</span>
          <span className="mt-0.5 block truncate text-xs text-subtle" title={item.name}>{item.name}</span>
        </>
        return <li key={`${item.category}-${item.fileToken}-${index}`} className="w-40 shrink-0">
          {isProductionVideoAttachment(item) ? <button type="button" aria-label={`播放 ${item.name}`} onClick={() => setVideo(item)} className="block w-full text-left">{content}</button>
            : imageIndex >= 0 ? <button type="button" aria-label={`放大查看 ${item.name}`} onClick={() => preview.open(images, imageIndex)} {...bindImageHover(preview, item)} className="block w-full cursor-zoom-in text-left">{content}</button>
              : <a href={item.url} target="_blank" rel="noopener noreferrer" aria-label={`打开 ${item.name}`} className="block w-full text-left">{content}</a>}
        </li>
      })}
    </ul> : <div className="flex h-24 items-center justify-center gap-2 rounded-control border border-dashed border-border bg-surface-muted text-sm text-muted"><ImageOff size={20} />暂无图片或视频</div>}
    {video && <VideoPreview key={video.url} item={video} onClose={() => setVideo(null)} />}
  </section>
}
