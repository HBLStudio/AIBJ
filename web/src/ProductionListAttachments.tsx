import { useEffect, useRef, useState } from 'react'
import { Download, FileText, Film, ImageOff, RotateCcw, X } from 'lucide-react'
import { isProductionVideoAttachment } from '../../shared/production-media'
import { useImagePreview } from './ImagePreview'
import { ProductionAttachmentGrid } from './ProductionAttachmentGrid'
import type { ProductionAttachment, ProductionListRecord } from './productionWorkspaceTypes'
import { DisplayImage } from './DisplayImage'

export type ProductionAttachmentCellEdit = { removedFileTokens: ReadonlySet<string>; disabled: boolean; onToggleRemoval: (file: ProductionAttachment) => void }

function fileTile(file: ProductionAttachment) {
  return isProductionVideoAttachment(file) || file.contentType === 'application/pdf' || /\.pdf$/i.test(file.name)
}

function AttachmentImage({ file }: { file: Pick<ProductionAttachment, 'url' | 'name'> }) {
  const [failedUrl, setFailedUrl] = useState('')
  return failedUrl === file.url ? <span role="img" aria-label={'无法预览 ' + file.name} className="flex size-full flex-col items-center justify-center gap-1 p-1 text-[#81938c]"><ImageOff size={20} /><span className="max-w-full truncate text-[10px]">预览不可用</span></span> : <DisplayImage src={file.url} size="thumb" alt={file.name} onError={() => setFailedUrl(file.url)} loading="lazy" decoding="async" className="size-full object-contain" />
}

function AttachmentRemovalButton({ file, edit }: { file: ProductionAttachment; edit?: ProductionAttachmentCellEdit }) {
  if (!edit || !file.fileToken) return null
  const removed = edit.removedFileTokens.has(file.fileToken)
  return <button type="button" aria-label={removed ? `撤销删除 ${file.name}` : `删除 ${file.name}`} title={removed ? '撤销删除' : '标记删除，点击页面保存后生效'} disabled={edit.disabled} onClick={(event) => { event.stopPropagation(); edit.onToggleRemoval(file) }} className={'grid size-4 shrink-0 place-items-center rounded-full text-white shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-40 ' + (removed ? 'bg-brand' : 'bg-danger hover:bg-[#8f3828]')}>{removed ? <RotateCcw size={10} aria-hidden="true" /> : <X size={10} aria-hidden="true" />}</button>
}

function AttachmentDownload({ file, showName = false }: { file: Pick<ProductionAttachment, 'url' | 'name'>; showName?: boolean }) {
  return <a href={file.url} download={file.name} title={`下载 ${file.name}`} aria-label={`下载 ${file.name}`} onClick={(event) => event.stopPropagation()} className={showName ? 'inline-flex max-w-full items-center justify-center gap-1 rounded border border-border bg-white px-1.5 py-0.5 text-xs text-brand hover:bg-brand-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand' : 'absolute bottom-0.5 right-0.5 grid size-4 place-items-center rounded bg-white/95 text-[#607e74] shadow-sm transition-colors hover:bg-brand-surface hover:text-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand'}>
    <Download size={12} aria-hidden="true" className="shrink-0" />
    {showName && <span className="min-w-0 truncate">{file.name}</span>}
    {showName && <span className="shrink-0">下载</span>}
  </a>
}

export function ProductionListProductImage({ record, edit }: { record: ProductionListRecord; edit?: ProductionAttachmentCellEdit }) {
  if (record.productImages?.some((file) => file.url)) return <ProductionListAttachments files={record.productImages} download={false} edit={edit} />
  if (record.image) return <ProductionListAttachments files={[{ url: record.image, name: `${record.sku || '生产单'} 产品图`, fileToken: '' }]} download={false} />
  return <span className="production-attachment-empty">—</span>
}

export function ProductionListAttachments({ files, download, edit, layout = 'cell' }: { files: ProductionAttachment[]; download: boolean; edit?: ProductionAttachmentCellEdit; layout?: 'cell' | 'thumbnails' }) {
  const preview = useImagePreview()
  const hoverTimer = useRef<number | undefined>(undefined)
  const cancelHover = () => window.clearTimeout(hoverTimer.current)
  useEffect(() => cancelHover, [])
  const available = files.filter((file) => file.url)
  const images = available.filter((file) => !fileTile(file))
  if (!available.length) return <span className="production-attachment-empty">—</span>
  if (download) return <div className="production-attachment-files">{available.map((file, index) => <div key={`${file.url}:${index}`} className={'flex min-w-0 max-w-full items-center gap-1 ' + (edit?.removedFileTokens.has(file.fileToken) ? 'opacity-50' : '')}><div className="min-w-0 flex-1"><AttachmentDownload file={file} showName /></div><AttachmentRemovalButton file={file} edit={edit} /></div>)}</div>
  const thumbnails = layout === 'thumbnails'
  const tiles = available.map((file, index) => <div key={`${file.url}:${index}`} className={'relative min-w-0 min-h-0 ' + (thumbnails ? 'h-28 w-36 max-w-full' : 'size-full')}>
      {fileTile(file) ? <a href={file.url} target="_blank" rel="noopener noreferrer" aria-label={`打开附件 ${file.name}`} title={file.name} onClick={(event) => event.stopPropagation()} className="flex size-full min-h-0 flex-col items-center justify-center gap-1 overflow-hidden rounded border border-border bg-surface-muted p-1 text-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand">{isProductionVideoAttachment(file) ? <Film size={20} className="shrink-0" /> : <FileText size={20} className="shrink-0" />}<span className="max-w-full truncate text-[10px]">{file.name}</span></a> : <button type="button" aria-label={`放大查看 ${file.name}`}
        onClick={(event) => { event.stopPropagation(); cancelHover(); preview.open(images, images.indexOf(file)) }}
        onMouseEnter={thumbnails ? undefined : (event) => {
          const anchor = event.currentTarget
          cancelHover()
          hoverTimer.current = window.setTimeout(() => {
            if (anchor.isConnected && anchor.matches(':hover') && anchor.querySelector('img')) preview.showHover(file, anchor.getBoundingClientRect())
          }, 300)
        }}
        onMouseLeave={() => { cancelHover(); preview.hideHover() }}
        className="block size-full cursor-zoom-in overflow-hidden rounded border border-border bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand">
        <AttachmentImage file={file} />
      </button>}
      <AttachmentDownload file={file} />
      <div className={'absolute right-0.5 top-0.5 rounded-full ring-2 ring-white ' + (edit?.removedFileTokens.has(file.fileToken) ? 'opacity-100' : edit ? 'opacity-90' : 'hidden')}><AttachmentRemovalButton file={file} edit={edit} /></div>
      {edit?.removedFileTokens.has(file.fileToken) && <span aria-hidden="true" className="pointer-events-none absolute inset-0 rounded border border-danger bg-white/55" />}
    </div>)
  return thumbnails ? <div className="flex flex-wrap gap-3">{tiles}</div> : <ProductionAttachmentGrid count={available.length}>{tiles}</ProductionAttachmentGrid>
}
