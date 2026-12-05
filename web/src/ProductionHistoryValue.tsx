import { useState } from 'react'
import { Download, FileText, ImageOff } from 'lucide-react'
import type { ProductionHistoryAttachment } from '../../shared/production-order-history'
import { isProductionImageAttachment } from '../../shared/production-media'
import { ImageViewer } from './ImageViewer'

function HistoryAttachment({ file, onPreview }: { file: ProductionHistoryAttachment; onPreview: () => void }) {
  const [failed, setFailed] = useState(false)
  const [retry, setRetry] = useState(0)
  return <li className="min-w-0 rounded-control border border-border bg-surface-muted p-2">
    {file.url && isProductionImageAttachment(file) && <div className="mb-2">
      {failed ? <div className="flex min-h-20 flex-col items-center justify-center gap-1 text-xs text-muted">
        <ImageOff size={20} aria-hidden="true" /><span role="status">图片暂时无法加载</span>
        <button type="button" onClick={() => { setRetry((value) => value + 1); setFailed(false) }} className="text-brand underline">重试图片</button>
      </div> : <button type="button" aria-label={'放大查看 ' + file.name} onClick={onPreview} className="block h-24 w-full cursor-zoom-in rounded-control bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand">
        <img key={retry} src={file.url + (retry ? '?retry=' + retry : '')} alt={file.name} loading="lazy" decoding="async" onError={() => setFailed(true)} className="size-full object-contain" />
      </button>}
    </div>}
    <div className="flex min-w-0 items-start gap-1.5">
      {!isProductionImageAttachment(file) && <FileText size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-brand" />}
      {file.url ? <a href={file.url} target="_blank" rel="noopener noreferrer" aria-label={'打开 ' + file.name} className="min-w-0 flex-1 break-all text-xs text-brand underline">{file.name}</a> : <span className="min-w-0 break-all text-xs">{file.name}</span>}
      {file.url && <a href={file.url} download={file.name} aria-label={'下载 ' + file.name} title={'下载 ' + file.name} className="shrink-0 text-brand"><Download size={15} /></a>}
    </div>
    {!file.url && <p className="mt-1 text-xs text-muted">原文件未留存</p>}
  </li>
}

export function ProductionHistoryValue({ text, attachments, side }: { text: string; attachments?: ProductionHistoryAttachment[]; side: '修改前' | '修改后' }) {
  const [previewIndex, setPreviewIndex] = useState<number | null>(null)
  const images = (attachments ?? []).filter((file): file is ProductionHistoryAttachment & { url: string } => Boolean(file.url) && isProductionImageAttachment(file))
  if (!attachments?.length) return <>{text}</>
  return <>
    <ul aria-label={side + '附件'} className="space-y-2">
      {attachments.map((file, index) => <HistoryAttachment key={(file.url ?? file.name) + ':' + index} file={file} onPreview={() => setPreviewIndex(images.findIndex((image) => image === file))} />)}
    </ul>
    {text.endsWith('（附件已更新）') && <p className="mt-1 text-xs text-muted">附件已更新</p>}
    {previewIndex !== null && <ImageViewer images={images} index={previewIndex} onClose={() => setPreviewIndex(null)} onIndexChange={setPreviewIndex} zIndex={130} />}
  </>
}
