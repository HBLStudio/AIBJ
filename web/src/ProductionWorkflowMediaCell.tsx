import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Film, X } from 'lucide-react'
import { isProductionVideoAttachment } from '../../shared/production-media'
import type { ProductionAttachment } from './productionWorkspaceTypes'
import { ProductionAttachmentGallery } from './ProductionAttachmentGallery'
import { ProductionAttachmentGrid } from './ProductionAttachmentGrid'
import { DisplayImage } from './DisplayImage'

function MediaDialog({ files, label, start, onClose }: { files: ProductionAttachment[]; label: string; start: number; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const title = useId()
  const [index, setIndex] = useState(start)
  useEffect(() => {
    const element = dialog.current
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    element?.showModal()
    return () => { element?.close(); if (previous?.isConnected) previous.focus({ preventScroll: true }) }
  }, [])
  return createPortal(<dialog ref={dialog} aria-labelledby={title} onCancel={(event) => { event.preventDefault(); onClose() }} onClick={(event) => { event.stopPropagation(); if (event.target === event.currentTarget) onClose() }} className="m-auto max-h-[90vh] w-[calc(100%-2rem)] max-w-3xl overflow-y-auto rounded-panel border border-border bg-surface p-0 shadow-panel backdrop:bg-black/40">
    <div className="p-4" onKeyDown={(event) => event.stopPropagation()}>
      <header className="mb-3 flex items-center justify-between gap-3"><h2 id={title} className="font-semibold text-ink">{label}</h2><button type="button" aria-label={'关闭' + label + '预览'} onClick={onClose} className="rounded p-1 text-[#607078] hover:bg-[#edf7f3]"><X size={20} /></button></header>
      <ProductionAttachmentGallery images={files} index={index} label={label} onSelect={setIndex} zoom={false} />
      <div className="mt-3 flex flex-wrap gap-2" aria-label={label + '附件列表'}>{files.map((file, i) => <div key={file.url + ':' + i} className="flex max-w-full items-center gap-2 rounded border border-[#dfe9e5] px-2 py-1 text-xs"><button type="button" aria-pressed={index === i} onClick={() => setIndex(i)} className="min-w-0 truncate text-[#087f68]">{file.name || label + ' ' + (i + 1)}</button><a href={file.url} download={file.name} aria-label={'下载 ' + file.name} className="shrink-0 text-[#087f68] underline">下载</a></div>)}</div>
      <p className="mt-3 text-xs text-[#708189]">只读查看；上传请通过当前流程操作办理。</p>
    </div>
  </dialog>, document.body)
}

export function ProductionWorkflowMediaCell({ files, label }: { files: ProductionAttachment[]; label: string }) {
  const [selected, setSelected] = useState<number | null>(null)
  const available = files.filter((file) => file.url)
  if (!available.length) return <span className="production-attachment-empty">—</span>
  return <><ProductionAttachmentGrid count={available.length}>
    {available.map((file, index) => <button key={file.url + ':' + index} type="button" aria-label={'查看' + label + ' ' + file.name} title={file.name} onClick={(event) => { event.stopPropagation(); setSelected(index) }} className="relative grid size-full min-h-0 min-w-0 place-items-center overflow-hidden rounded border border-[#dce5e6] bg-[#f5f9f7] text-[#087f68] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#087f68]">{isProductionVideoAttachment(file) ? <Film size={22} aria-hidden="true" /> : <DisplayImage src={file.url} size="thumb" alt={file.name} loading="lazy" className="absolute inset-0 size-full object-contain" />}</button>)}
    </ProductionAttachmentGrid>
    {selected !== null && <MediaDialog files={available} label={label} start={selected} onClose={() => setSelected(null)} />}
  </>
}
