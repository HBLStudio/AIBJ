import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Camera, Images, QrCode, Smartphone, Trash2, Video, X } from 'lucide-react'
import QRCode from 'qrcode'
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
}: {
  productLabel?: string
  attachments: ProductionAttachment[]
  files: File[]
  disabled: boolean
  onAdd: (files: File[]) => void
  onRemove: (index: number) => void
}) {
  const photoInput = useRef<HTMLInputElement>(null)
  const videoInput = useRef<HTMLInputElement>(null)
  const libraryInput = useRef<HTMLInputElement>(null)
  const [pending, setPending] = useState<PendingMedia[]>([])
  const [inputError, setInputError] = useState<string | null>(null)
  const [qrOpen, setQrOpen] = useState(false)
  const [qrImage, setQrImage] = useState<string | null>(null)
  const [qrError, setQrError] = useState(false)
  const isMobile = useMemo(() => typeof navigator !== 'undefined' && isMobileProductionClient(navigator.userAgent, navigator.platform, navigator.maxTouchPoints), [])
  const mobileUrl = typeof window === 'undefined' ? '' : window.location.href

  useEffect(() => {
    if (!qrOpen || !mobileUrl) return
    let active = true
    setQrImage(null)
    setQrError(false)
    void QRCode.toDataURL(mobileUrl, { errorCorrectionLevel: 'M', margin: 2, width: 320 })
      .then((url) => { if (active) setQrImage(url) })
      .catch(() => { if (active) setQrError(true) })
    return () => { active = false }
  }, [mobileUrl, qrOpen])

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
      <div className="mx-auto flex min-h-64 w-full max-w-2xl flex-col items-center justify-center border-y border-border px-6 text-center">
        <Smartphone size={30} className="text-brand" aria-hidden="true" />
        <h3 className="mt-3 text-sm font-semibold text-ink">请在手机端拍摄并提交{productLabel}影像</h3>
        <p className="mt-1 max-w-md text-sm leading-6 text-muted">{productLabel}影像需要同时包含照片和视频，请用手机扫描二维码打开这条生产单。</p>
        <button type="button" onClick={() => setQrOpen(true)} className="mt-4 inline-flex min-h-10 items-center gap-2 rounded-control border border-border px-3 text-sm font-medium text-brand transition-colors hover:bg-brand-surface"><QrCode size={18} aria-hidden="true" />显示二维码</button>
        {qrOpen && createPortal(
          <div className="ui-overlay fixed inset-0 z-[120] grid place-items-center p-4" role="presentation" onClick={(event) => { if (event.target === event.currentTarget) setQrOpen(false) }}>
            <section role="dialog" aria-modal="true" aria-labelledby="sample-qr-title" className="ui-dialog w-full max-w-sm rounded-panel border border-border bg-surface p-5 text-center shadow-panel">
              <header className="flex items-center justify-between text-left">
                <h4 id="sample-qr-title" className="flex items-center gap-2 text-base font-semibold text-ink"><QrCode size={18} aria-hidden="true" />手机扫码打开生产单</h4>
                <button type="button" aria-label="关闭二维码" title="关闭" onClick={() => setQrOpen(false)} className="grid size-8 place-items-center rounded-md text-muted hover:bg-surface-muted"><X size={17} aria-hidden="true" /></button>
              </header>
              {qrImage ? <img src={qrImage} alt="当前生产单链接二维码" className="mx-auto mt-4 size-64 max-w-full" /> : qrError ? <p role="alert" className="mt-6 text-sm text-danger">二维码生成失败，请关闭后重试。</p> : <p role="status" className="mt-6 text-sm text-muted">正在生成二维码...</p>}
              <p className="mt-3 break-all text-xs leading-5 text-muted">扫描后使用飞书账号登录并按现有权限访问。</p>
            </section>
          </div>,
          document.body,
        )}
      </div>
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
            </li>
          ))}
          {pending.map((item, index) => (
            <li key={`${item.file.name}-${index}`} className="relative min-w-0">
              {item.file.type.startsWith('video/') ? <video src={item.url} controls playsInline preload="metadata" aria-label={`待上传 ${item.file.name}`} className="aspect-video w-full rounded-control border border-border-strong bg-black" /> : <img src={item.url} alt={item.file.name} className="aspect-video w-full rounded-control border border-border-strong bg-surface-muted object-contain" />}
              <p className="mt-1 truncate pr-6 text-xs text-muted">{item.file.name}</p>
              <button type="button" disabled={disabled} aria-label={`移除 ${item.file.name}`} onClick={() => onRemove(index)} className="absolute right-1 top-1 grid size-7 place-items-center rounded-full bg-surface text-danger shadow-sm disabled:opacity-50"><Trash2 size={14} /></button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
