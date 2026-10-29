import { Download, Gem, RotateCcw, X } from 'lucide-react'
import { bindImageHover, useImagePreview } from './ImagePreview'
import type { ProductionAttachment, ProductionListRecord } from './productionWorkspaceTypes'

export type ProductionAttachmentCellEdit = { removedFileTokens: ReadonlySet<string>; disabled: boolean; onToggleRemoval: (file: ProductionAttachment) => void }

function AttachmentRemovalButton({ file, edit }: { file: ProductionAttachment; edit?: ProductionAttachmentCellEdit }) {
  if (!edit || !file.fileToken) return null
  const removed = edit.removedFileTokens.has(file.fileToken)
  return <button type="button" aria-label={removed ? `撤销删除 ${file.name}` : `删除 ${file.name}`} title={removed ? '撤销删除' : '标记删除，点击页面保存后生效'} disabled={edit.disabled} onClick={(event) => { event.stopPropagation(); edit.onToggleRemoval(file) }} className={'grid size-4 shrink-0 place-items-center rounded-full text-white shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#087f68] disabled:opacity-40 ' + (removed ? 'bg-[#087f68]' : 'bg-[#a94a36] hover:bg-[#8f3828]')}>{removed ? <RotateCcw size={10} aria-hidden="true" /> : <X size={10} aria-hidden="true" />}</button>
}

function AttachmentDownload({ file, showName = false }: { file: Pick<ProductionAttachment, 'url' | 'name'>; showName?: boolean }) {
  return <a href={file.url} download={file.name} title={`下载 ${file.name}`} aria-label={`下载 ${file.name}`} onClick={(event) => event.stopPropagation()} className={showName ? 'inline-flex max-w-full items-center justify-center gap-1 rounded border border-[#dce5e6] bg-white px-1.5 py-0.5 text-xs text-[#087f68] hover:bg-[#eef8f5] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#087f68]' : 'absolute bottom-0.5 right-0.5 grid size-4 place-items-center rounded bg-white/95 text-[#607e74] shadow-sm transition-colors hover:bg-[#e8f5ef] hover:text-[#087f68] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#087f68]'}>
    <Download size={12} aria-hidden="true" className="shrink-0" />
    {showName && <span className="min-w-0 truncate">{file.name}</span>}
    {showName && <span className="shrink-0">下载</span>}
  </a>
}

export function ProductionListProductImage({ record, edit }: { record: ProductionListRecord; edit?: ProductionAttachmentCellEdit }) {
  const preview = useImagePreview()
  if (record.productImages?.some((file) => file.url)) return <ProductionListAttachments files={record.productImages} download={false} edit={edit} />
  const image = record.image ? { url: record.image, name: `${record.sku || '生产单'} 产品图` } : null
  return <div className="relative mx-auto my-1 size-12">
    <div className="grid size-full place-items-center overflow-hidden rounded border border-[#dce5e6] bg-[#f5f9f7] text-[#91aaa3]">
      {image ? <button type="button" aria-label={`放大查看 ${image.name}`} onClick={(event) => { event.stopPropagation(); preview.open(image) }} {...bindImageHover(preview, image)} className="size-full cursor-zoom-in focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#087f68]">
        <img src={image.url} alt={image.name} loading="lazy" decoding="async" className="size-full object-contain" />
      </button> : <Gem size={22} />}
    </div>
    {image && <AttachmentDownload file={image} />}
  </div>
}

export function ProductionListAttachments({ files, download, edit }: { files: ProductionAttachment[]; download: boolean; edit?: ProductionAttachmentCellEdit }) {
  const preview = useImagePreview()
  const available = files.filter((file) => file.url)
  if (!available.length) return <>—</>
  return <div className="min-w-0 py-1">
    <div className={download ? 'flex max-h-40 flex-wrap items-start gap-1.5 overflow-y-auto' : 'grid max-h-40 items-start gap-1.5 overflow-y-auto'} style={download ? undefined : { gridTemplateColumns: 'repeat(auto-fit, minmax(40px, 1fr))' }}>
    {available.map((file, index) => download ? <div key={`${file.url}:${index}`} className={'flex min-w-0 max-w-full items-center gap-1 ' + (edit?.removedFileTokens.has(file.fileToken) ? 'opacity-50' : '')}><div className="min-w-0 flex-1"><AttachmentDownload file={file} showName /></div><AttachmentRemovalButton file={file} edit={edit} /></div> : <div key={`${file.url}:${index}`} className="relative mx-auto aspect-square w-full min-w-0 max-w-12">
      <button type="button" title={file.name} aria-label={`放大查看 ${file.name}`} onClick={(event) => { event.stopPropagation(); preview.open(available, index) }} {...bindImageHover(preview, file)} className="block size-full overflow-hidden rounded border border-[#dce5e6] bg-[#f5f9f7] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#087f68]">
        <img src={file.url} alt={file.name} loading="lazy" decoding="async" className="size-full object-contain" />
      </button>
      <AttachmentDownload file={file} />
      <div className={'absolute right-0.5 top-0.5 rounded-full ring-2 ring-white ' + (edit?.removedFileTokens.has(file.fileToken) ? 'opacity-100' : edit ? 'opacity-90' : 'hidden')}><AttachmentRemovalButton file={file} edit={edit} /></div>
      {edit?.removedFileTokens.has(file.fileToken) && <span aria-hidden="true" className="pointer-events-none absolute inset-0 rounded border border-[#a94a36] bg-white/55" />}
    </div>)}
    </div>
  </div>
}
