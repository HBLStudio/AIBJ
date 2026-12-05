import { Eye, FileCode2, Image } from 'lucide-react'
import { ProductionTaskUpload } from './ProductionCurrentTask'
import { bindImageHover, useImagePreview } from './ImagePreview'
import type { ProductionDetail } from './productionWorkspaceTypes'
import type { useProductionAssignmentDetails } from './useProductionAssignmentDetails'

const slots = [
  { slot: 'productImages', label: '产品图片', accept: 'image/*', icon: Image },
  { slot: 'customerLogos', label: 'LOGO图', accept: 'image/*', icon: Image },
  { slot: 'dxfFiles', label: '镭射 DXF 文件', accept: undefined, icon: FileCode2 },
] as const

export function ProductionAssignmentAttachments({ draft, detail, busy, productOnly = false }: { draft: ReturnType<typeof useProductionAssignmentDetails>; detail: ProductionDetail; busy: boolean; productOnly?: boolean }) {
  const preview = useImagePreview()
  const visibleSlots = productOnly ? slots.filter((item) => item.slot === 'productImages') : slots
  return <div className="space-y-3"><div className="grid min-w-0 gap-3 md:grid-cols-2">{visibleSlots.map(({ slot, label, accept, icon: Icon }) => <div key={slot} className={`min-w-0 space-y-2 rounded-xl border p-3.5 ${slot === 'productImages' ? 'border-[#a9d7c8] bg-[#f8fdfb] md:col-span-2' : 'border-[#dfe9e5] bg-[#fbfdfc]'}`}>
    <div className="flex min-w-0 items-center justify-between gap-2"><h4 className="flex items-center gap-2 text-sm font-semibold text-[#30434a]"><Icon size={16} className="text-[#087f68]" />{label}</h4><span className="text-xs text-[#607078]">{(detail[slot]?.length ?? 0) + draft.files[slot].length}/10</span></div>
    
    <ProductionTaskUpload label={label} accept={accept} files={draft.files[slot]} disabled={busy} onAdd={(files) => draft.addFiles(slot, files)} onRemove={(index) => draft.removeFile(slot, index)} />
    {Boolean(detail[slot]?.length) && <ul aria-label={`已保存的${label}`} className="flex min-w-0 flex-wrap gap-2 text-xs">{detail[slot]?.map((file, index) => <li key={file.fileToken} className="min-w-0">{slot === 'dxfFiles' ? <a className="block truncate text-brand underline" href={file.url} title={file.name} target="_blank" rel="noopener noreferrer">{file.name}</a> : <button type="button" aria-label={`放大查看 ${file.name}`} title={file.name} onClick={() => preview.open((detail[slot] ?? []).map((image) => ({ url: image.url, name: image.name })), index)} {...bindImageHover(preview, { url: file.url, name: file.name })} className="group inline-flex max-w-full min-w-0 flex-col items-start gap-1 text-left text-brand"><span className="relative grid size-16 shrink-0 place-items-center overflow-hidden rounded-md border border-[#dfe9e5] bg-white"><img src={file.url} alt="" width={64} height={64} loading="lazy" decoding="async" className="size-full object-contain" /><span className="absolute inset-0 grid place-items-center bg-[#1f3038]/0 text-white opacity-0 transition group-hover:bg-[#1f3038]/25 group-hover:opacity-100"><Eye size={18} aria-hidden="true" /></span></span><span className="max-w-full truncate underline">{file.name}</span></button>}</li>)}</ul>}
  </div>)}</div></div>
}
