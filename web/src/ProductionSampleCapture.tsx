import { useEffect, useMemo, useRef, useState } from 'react'
import { Camera, Images, Smartphone, Trash2, Video } from 'lucide-react'
import { isMobileProductionClient, isProductionImageAttachment, isProductionVideoAttachment } from '../../shared/production-media'
import type { ProductionAttachment } from './productionWorkspaceTypes'

type PendingMedia = { file: File; url: string }

export function ProductionSampleCapture({
  productLabel = '样品',
  attachments,
  files,
  disabled,
  onAdd,
  onRemove,
  uploadState = 'pending',
  onRetry,
}: {
  productLabel?: string
  attachments: ProductionAttachment[]
  files: File[]
  disabled: boolean
  onAdd: (files: File[]) => void
  onRemove: (index: number) => void
  uploadState?: 'pending' | 'uploading' | 'failed'
  onRetry?: () => void
}) {
  const photoInput = useRef<HTMLInputElement>(null)
  const videoInput = useRef<HTMLInputElement>(null)
  const libraryInput = useRef<HTMLInputElement>(null)
  const [pending, setPending] = useState<PendingMedia[]>([])
  const [inputError, setInputError] = useState<string | null>(null)
  const isMobile = useMemo(() => typeof navigator !== 'undefined' && isMobileProductionClient(navigator.userAgent, navigator.platform, navigator.maxTouchPoints), [])

  useEffect(() => {
    const next = files.map((file) => ({ file, url: URL.createObjectURL(file) }))
    setPending(next)
    return () => next.forEach((item) => URL.revokeObjectURL(item.url))
  }, [files])

  const take = (input: HTMLInputElement) => {
    const selected = Array.from(input.files ?? [])
    const valid = selected.filter((file) => isProductionImageAttachment(file) || isProductionVideoAttachment(file))
    setInputError(valid.length === selected.length ? null : `${productLabel}影像只支持图片或视频文件。`)
    if (valid.length) onAdd(valid)
    input.value = ''
  }
  const photoReady = attachments.some(isProductionImageAttachment) || files.some(isProductionImageAttachment)
  const videoReady = attachments.some(isProductionVideoAttachment) || files.some(isProductionVideoAttachment)

  if (!isMobile) {
    return (
      <section aria-labelledby="sample-mobile-title" className="mx-auto w-full max-w-3xl rounded-panel border border-border bg-brand-surface px-5 py-5">
        <Smartphone size={24} aria-hidden="true" className="text-brand" />
        <h3 id="sample-mobile-title" className="mt-3 text-base font-semibold text-ink">用手机提交{productLabel}影像</h3>
        <p className="mt-2 text-sm leading-6 text-muted">在手机端打开生产数据，在“待提交影像”中搜索这条生产单，拍摄照片和视频后提交。</p>
      </section>
    )
  }

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col">
      <div>
        <div className="grid grid-cols-2 gap-3">
          <button type="button" disabled={disabled} onClick={() => photoInput.current?.click()} className="inline-flex h-24 flex-col items-center justify-center gap-2 rounded-control border border-brand bg-brand-surface px-3 text-base font-semibold text-brand transition-colors hover:bg-brand-surface-hover disabled:opacity-50" aria-label="拍照打开相机">
            <Camera size={24} aria-hidden="true" />
            <span>拍照</span>
          </button>
          <button type="button" disabled={disabled} onClick={() => videoInput.current?.click()} className="inline-flex h-24 flex-col items-center justify-center gap-2 rounded-control border border-brand bg-brand-surface px-3 text-base font-semibold text-brand transition-colors hover:bg-brand-surface-hover disabled:opacity-50" aria-label="拍视频打开摄像机">
            <Video size={24} aria-hidden="true" />
            <span>拍视频</span>
          </button>
        </div>
        <button type="button" disabled={disabled} onClick={() => libraryInput.current?.click()} className="mt-3 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-md border border-border bg-surface px-3 text-sm font-medium text-text transition-colors hover:bg-surface-muted disabled:opacity-50" aria-label="从相册选择照片或视频">
          <Images size={19} aria-hidden="true" />从相册选择
        </button>
      </div>

      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 py-2 text-xs font-medium" aria-live="polite">
        <span className={photoReady ? 'text-brand' : 'text-warning'}><Camera size={13} className="mr-1 inline" aria-hidden="true" />{photoReady ? '照片已添加' : '还需要照片'}</span>
        <span className={videoReady ? 'text-brand' : 'text-warning'}><Video size={13} className="mr-1 inline" aria-hidden="true" />{videoReady ? '视频已添加' : '还需要视频'}</span>
        <span className="text-muted">已添加 {attachments.length + files.length} 个文件</span>
      </div>
      {files.length > 0 && <p role="status" className="rounded-control border border-warning-border bg-warning-surface p-3 text-xs leading-5 text-text">{uploadState === 'uploading' ? '正在上传，等待服务器确认。请保持页面打开。' : uploadState === 'failed' ? '上传未成功，所选文件仍保留在当前页面。网络恢复后可重试上传，无需重新选择。' : '选择完成，尚未提交。点击底部「提交」后才会上传文件并办理当前环节。'}关闭或刷新页面后需重新选择文件。</p>}
      {files.length > 0 && uploadState === 'failed' && onRetry && <button type="button" disabled={disabled} onClick={onRetry} className="mt-2 min-h-11 rounded-control border border-brand px-3 text-sm font-semibold text-brand disabled:opacity-50">重试上传</button>}
      {inputError && <p role="alert" className="mt-3 rounded-control border border-danger bg-danger-surface px-3 py-2 text-xs text-danger">{inputError}</p>}
      <input ref={photoInput} type="file" accept="image/*" capture="environment" className="sr-only" aria-label={`拍摄${productLabel}照片`} disabled={disabled} onChange={(event) => take(event.currentTarget)} />
      <input ref={videoInput} type="file" accept="video/*" capture="environment" className="sr-only" aria-label={`拍摄${productLabel}视频`} disabled={disabled} onChange={(event) => take(event.currentTarget)} />
      <input ref={libraryInput} type="file" accept="image/*,video/*" multiple className="sr-only" aria-label={`从相册选择${productLabel}照片或视频`} disabled={disabled} onChange={(event) => take(event.currentTarget)} />

      {(attachments.length > 0 || pending.length > 0) && (
        <ul className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3">
          {attachments.map((item, index) => (
            <li key={`${item.fileToken}-${index}`} className="min-w-0">
              {isProductionVideoAttachment(item) ? <video src={item.url} controls playsInline preload="metadata" aria-label={item.name} className="aspect-video w-full rounded-control border border-border bg-black" /> : <img src={item.url} alt={item.name} className="aspect-video w-full rounded-control border border-border bg-surface-muted object-contain" />}
              <p className="mt-1 truncate text-xs text-muted">{item.name || `${productLabel}文件 ${index + 1}`}</p>
              <p className="mt-1 text-xs text-brand">已保存到生产单</p>
            </li>
          ))}
          {pending.map((item, index) => (
            <li key={`${item.file.name}-${index}`} className="relative min-w-0">
              {item.file.type.startsWith('video/') ? <video src={item.url} controls playsInline preload="metadata" aria-label={`待上传 ${item.file.name}`} className="aspect-video w-full rounded-control border border-border-strong bg-black" /> : <img src={item.url} alt={item.file.name} className="aspect-video w-full rounded-control border border-border-strong bg-surface-muted object-contain" />}
              <p className="mt-1 truncate pr-6 text-xs text-muted">{item.file.name}</p>
              <p className={'mt-1 text-xs ' + (uploadState === 'failed' ? 'text-danger' : 'text-warning')}>{uploadState === 'uploading' ? '上传中 · 等待确认' : uploadState === 'failed' ? '上传失败 · 文件已保留' : '已选择 · 待提交'}</p>
              <button type="button" disabled={disabled} aria-label={`移除 ${item.file.name}`} onClick={() => onRemove(index)} className="absolute right-1 top-1 grid size-7 place-items-center rounded-full bg-surface text-danger shadow-sm disabled:opacity-50"><Trash2 size={14} /></button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
