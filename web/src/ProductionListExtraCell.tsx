import { productionListAttachmentFields } from '../../shared/production-list-fields'
import { bindImageHover, useImagePreview } from './ImagePreview'
import { DataWorkspaceSelectTag } from './DataWorkspaceSelectTag'
import { productionFieldValue, type ProductionAttachment, type ProductionListRecord } from './productionWorkspaceTypes'

function ProductionListAttachments({ files, download }: { files: ProductionAttachment[]; download: boolean }) {
  const preview = useImagePreview()
  if (!files.length) return <>—</>
  return <div className="flex max-h-24 flex-wrap items-center gap-1.5 overflow-y-auto py-1">
    {files.map((file, index) => download ? <a key={`${file.url}:${index}`} href={file.url} download={file.name} title={file.name} aria-label={`下载 ${file.name}`} onClick={(event) => event.stopPropagation()} className="block max-w-40 truncate rounded border border-[#dce5e6] bg-white px-2 py-1 text-xs text-[#087f68] hover:bg-[#eef8f5]">{file.name}</a> : <button key={`${file.url}:${index}`} type="button" title={file.name} aria-label={`放大查看 ${file.name}`} onClick={(event) => { event.stopPropagation(); preview.open(file) }} {...bindImageHover(preview, file)} className="size-12 shrink-0 overflow-hidden rounded border border-[#dce5e6] bg-[#f5f9f7] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#087f68]"><img src={file.url} alt={file.name} loading="lazy" decoding="async" className="size-full object-cover" /></button>)}
  </div>
}

export function ProductionListExtraCell({ field, record }: { field: string; record: ProductionListRecord }) {
  if (productionListAttachmentFields.some((id) => id === field)) return <ProductionListAttachments files={record[field as (typeof productionListAttachmentFields)[number]] ?? []} download={field === 'dxfFiles'} />
  const value = productionFieldValue(field, record)
  if (!value) return <>—</>
  if (['urgency', 'style', 'material', 'needsCadConfirmation', 'needsMold'].includes(field)) return <DataWorkspaceSelectTag value={value} />
  return <p className="line-clamp-3 whitespace-pre-wrap leading-5" title={value}>{value}</p>
}
