import { Download, Gem } from 'lucide-react'
import { bindImageHover, useImagePreview } from './ImagePreview'
import type { ProductionAttachment, ProductionListRecord } from './productionWorkspaceTypes'

function AttachmentDownload({ file, showName = false }: { file: Pick<ProductionAttachment, 'url' | 'name'>; showName?: boolean }) {
  return <a href={file.url} download={file.name} title={`下载 ${file.name}`} aria-label={`下载 ${file.name}`} onClick={(event) => event.stopPropagation()} className="inline-flex max-w-full items-center justify-center gap-1 rounded border border-[#dce5e6] bg-white px-1.5 py-0.5 text-xs text-[#087f68] hover:bg-[#eef8f5] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#087f68]">
    <Download size={12} aria-hidden="true" className="shrink-0" />
    {showName && <span className="min-w-0 truncate">{file.name}</span>}
    <span className="shrink-0">下载</span>
  </a>
}

export function ProductionListProductImage({ record }: { record: ProductionListRecord }) {
  const preview = useImagePreview()
  if (record.productImages?.some((file) => file.url)) return <ProductionListAttachments files={record.productImages} download={false} />
  const image = record.image ? { url: record.image, name: `${record.sku || '生产单'} 产品图` } : null
  return <div className="mx-auto flex w-14 flex-col items-center gap-1">
    <div className="relative grid size-14 place-items-center overflow-hidden rounded-md bg-[#eaf8f3] text-[#087f68]">
      {image ? <button type="button" aria-label={`放大查看 ${image.name}`} onClick={(event) => { event.stopPropagation(); preview.open(image) }} {...bindImageHover(preview, image)} className="size-full cursor-zoom-in focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#087f68]">
        <img src={image.url} alt={image.name} loading="lazy" decoding="async" className="size-full object-cover" />
      </button> : <Gem size={24} />}
    </div>
    {image && <AttachmentDownload file={image} />}
  </div>
}

export function ProductionListAttachments({ files, download }: { files: ProductionAttachment[]; download: boolean }) {
  const preview = useImagePreview()
  const available = files.filter((file) => file.url)
  if (!available.length) return <>—</>
  return <div className="min-w-0 py-1">
    {available.length > 1 && <span className="mb-1 block text-center text-[11px] text-[#607078]">共 {available.length} {download ? '个' : '张'}</span>}
    <div className={download ? 'flex max-h-40 flex-wrap items-start gap-1.5 overflow-y-auto' : 'grid max-h-40 items-start gap-1.5 overflow-y-auto'} style={download ? undefined : { gridTemplateColumns: 'repeat(auto-fit, minmax(48px, 1fr))' }}>
    {available.map((file, index) => download ? <div key={`${file.url}:${index}`} className="min-w-0 max-w-full"><AttachmentDownload file={file} showName /></div> : <div key={`${file.url}:${index}`} className="flex min-w-0 flex-col items-center gap-1">
      <button type="button" title={file.name} aria-label={`放大查看 ${file.name}`} onClick={(event) => { event.stopPropagation(); preview.open(available, index) }} {...bindImageHover(preview, file)} className="size-12 shrink-0 overflow-hidden rounded border border-[#dce5e6] bg-[#f5f9f7] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#087f68]">
        <img src={file.url} alt={file.name} loading="lazy" decoding="async" className="size-full object-contain" />
      </button>
      <AttachmentDownload file={file} />
    </div>)}
    </div>
  </div>
}
