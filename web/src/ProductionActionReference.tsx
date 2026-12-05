import { isProductionImageAttachment, isProductionVideoAttachment } from '../../shared/production-media'
import { bindImageHover, useImagePreview } from './ImagePreview'
import type { ProductionAttachment } from './productionWorkspaceTypes'

export function ProductionActionReference({ files }: { files: ProductionAttachment[] }) {
  const preview = useImagePreview()
  return <section aria-label="已有附件" className="min-w-0 space-y-3 md:sticky md:top-0 md:self-start">
    <h3 className="text-sm font-semibold text-ink">判断依据 · 参考附件</h3>
    {!files.length && <p className="rounded-control border border-dashed border-border p-4 text-sm text-muted">当前未提供参考附件，请核对生产要求。</p>}
    <div className="grid max-h-[46dvh] gap-3 overflow-y-auto rounded-control border border-border p-3">{files.map((file, index) => <div key={file.fileToken || index} className="min-w-0">
      {isProductionVideoAttachment(file) ? <video src={file.url} aria-label={file.name} controls playsInline preload="metadata" className="max-h-64 w-full rounded-control bg-black" /> : isProductionImageAttachment(file) ? <button type="button" aria-label={`放大查看 ${file.name}`} onClick={() => preview.open({ url: file.url, name: file.name })} {...bindImageHover(preview, { url: file.url, name: file.name })} className="block w-full cursor-zoom-in"><img src={file.url} alt={file.name} loading="lazy" decoding="async" className="max-h-64 w-full rounded-control object-contain" /></button> : <a href={file.url} target="_blank" rel="noopener noreferrer" className="text-sm text-brand">查看文件</a>}
      <a href={file.url} download={file.name} className="mt-1 block break-all text-xs text-brand">{file.name || '查看附件'}</a>
    </div>)}</div>
  </section>
}
