import { useEffect, useRef, useState, type FormEvent } from 'react'
import { AlertCircle, CheckCircle2, FileCode2, Image, Paperclip, RotateCcw, Send, Trash2, UploadCloud, X } from 'lucide-react'
import type { QuoteRow } from './quoteTypes'
import { requestJson } from './apiClient'
import { compressImageForUpload } from './compressImageForUpload'
import { MAX_IMAGE_UPLOAD_BYTES, MAX_IMAGE_UPLOAD_LABEL } from './uploadLimits'
import { bindImageHover, useImagePreview } from './ImagePreview'
import { UiButton } from './UiButton'
import { ProductionCreateModeSwitch } from './ProductionCreateModeSwitch'
import { manualProductionOrderSchema } from '../../shared/manual-production-order-input'
import { manualProductionErrorMessages } from '../../shared/manual-production-order-errors'
import { readableProductionOrderError } from './productionOrderErrors'
import { MATERIAL_OPTIONS, STYLE_OPTIONS } from '../../shared/quote-product-options'
import { DEFAULT_SALE_CURRENCY, SALE_CURRENCIES } from '../../shared/currencies'

type ChoiceValue = string | boolean

function ChoiceGroup<T extends ChoiceValue>({ ariaLabel, value, options, onChange }: { ariaLabel: string; value: T | null; options: readonly { label: string; value: T }[]; onChange: (value: T) => void }) {
  return <div role="radiogroup" aria-label={ariaLabel} className="mt-2 grid grid-cols-2 gap-1 rounded-lg border border-[#cbdad5] bg-[#f6faf8] p-1">
    {options.map((option) => {
      const selected = value === option.value
      return <button type="button" key={option.label} role="radio" aria-checked={selected} onClick={() => onChange(option.value)} className={`h-9 rounded-md border px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#087f68]/25 ${selected ? 'border-[#087f68] bg-[#eef8f5] text-[#087f68] shadow-sm' : 'border-transparent text-[#52645c] hover:border-[#d8e8e1] hover:bg-white hover:text-[#087f68]'}`}>{option.label}</button>
    })}
  </div>
}

export type ProductionOrderFile = { slot: 'productImages' | 'customerLogos' | 'dxfFiles' | 'packagingImages' | 'cadImages'; file: File }

function LocalImageAttachment({ item, onOpen, onRemove }: { item: ProductionOrderFile & { index: number }; onOpen: () => void; onRemove: () => void }) {
  const [src, setSrc] = useState<string | null>(null)
  useEffect(() => {
    const nextSrc = URL.createObjectURL(item.file)
    setSrc(nextSrc)
    return () => URL.revokeObjectURL(nextSrc)
  }, [item.file])
  return <div className="group relative min-w-0 rounded-lg border border-[#dcebe5] bg-white p-1.5 shadow-sm">
    <button type="button" aria-label={`放大查看${item.file.name}`} title={`预览${item.file.name}`} onClick={onOpen} className="block aspect-square w-full overflow-hidden rounded-md bg-[#f4f8f6] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#087f68]/30">
      {src ? <img src={src} alt={item.file.name} className="size-full object-cover" /> : <span className="grid size-full place-items-center text-xs text-[#9aa7a8]">加载中</span>}
    </button>
    <button type="button" aria-label={`删除${item.file.name}`} title="删除附件" onClick={onRemove} className="absolute right-2 top-2 grid size-6 place-items-center rounded-full bg-white/95 text-[#607078] shadow-sm opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 hover:bg-[#fff7f5] hover:text-[#b34c3c]"><Trash2 size={12} /></button>
    <p className="mt-1 truncate px-0.5 text-[11px] text-[#607078]" title={item.file.name}>{item.file.name}</p>
  </div>
}

export type ProductionOrderInput = {
  mabangOrder: string
  sku: string
  material?: string
  style?: string
  productionRequirements: string
  orderType: string[]
  needsCadConfirmation: boolean
  needsMold: boolean
  urgency: string
  orderQuantity: string
  expectedQuantity: string
  salePrice: string
  saleCurrency: string
  customerVersionFee: string
  quoteDetails: string
  remark: string
  productImageKeepIds?: string[]
  productImages?: Array<Record<string, unknown>>
  customerLogos?: Array<Record<string, unknown>>
  dxfFiles?: Array<Record<string, unknown>>
  attachments?: ProductionOrderFile[]
}

type ProductionOrderDraft = Omit<ProductionOrderInput, 'needsCadConfirmation' | 'needsMold'> & { needsCadConfirmation: boolean | null; needsMold: boolean | null }

type Props = { quote: QuoteRow | null; onClose: () => void; onSubmit: (input: ProductionOrderInput) => Promise<void>; onSwitchToBulk?: () => void; active?: boolean; grayEnabled?: boolean }
const emptyForm = (): ProductionOrderDraft => ({ mabangOrder: '', sku: '', material: '', style: '', productionRequirements: '', orderType: [], needsCadConfirmation: null, needsMold: null, urgency: '', orderQuantity: '', expectedQuantity: '', salePrice: '', saleCurrency: DEFAULT_SALE_CURRENCY, customerVersionFee: '', quoteDetails: '', remark: '', attachments: [] })
const initial = (quote: QuoteRow | null): ProductionOrderDraft => quote
  ? { ...emptyForm(), sku: quote.sku?.trim() ?? '', style: quote.style ?? '', material: quote.material ?? '', productionRequirements: quote.description || '', productImageKeepIds: quote.images?.slice(0, 10).flatMap((image) => image.id ? [image.id] : []) ?? [] }
  : emptyForm()
const isEditablePasteTarget = (target: EventTarget | null) => target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement || (target instanceof HTMLInputElement && target.type !== 'file') || (target instanceof HTMLElement && target.isContentEditable)

export async function compressProductionOrderAttachments(
  attachments: ProductionOrderFile[],
  compress: (file: File) => Promise<File> = compressImageForUpload,
): Promise<ProductionOrderFile[]> {
  return Promise.all(attachments.map(async (item) => (
    item.slot === 'dxfFiles' ? item : { ...item, file: await compress(item.file) }
  )))
}

export function exclusiveOrderTypeChoice(next: string): string[] {
  return next === '样品' || next === '大货' ? [next] : []
}

export function shouldBlockFormEnterSubmit(event: {
  key: string
  isComposing?: boolean
  keyCode?: number
  nativeEvent?: { isComposing?: boolean; keyCode?: number }
  target: { tagName?: string; type?: string } | EventTarget | null
}) {
  if (event.key !== 'Enter') return false
  if (event.isComposing || event.nativeEvent?.isComposing || event.keyCode === 229 || event.nativeEvent?.keyCode === 229) return false
  const target = event.target as { tagName?: string; type?: string } | null
  const tag = String(target?.tagName ?? '').toUpperCase()
  if (tag === 'INPUT') {
    const type = String(target?.type ?? 'text').toLowerCase()
    return type !== 'button' && type !== 'submit' && type !== 'reset' && type !== 'file'
  }
  return tag === 'SELECT'
}

export function ProductionOrderDialog({ quote, onClose, onSubmit, onSwitchToBulk, active = true, grayEnabled = false }: Props) {
  const preview = useImagePreview()
  const [form, setForm] = useState(() => initial(quote))
  const [error, setError] = useState('')
  const [validationErrors, setValidationErrors] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)
  const [fileError, setFileError] = useState('')
  const [activeUploadSlot, setActiveUploadSlot] = useState<ProductionOrderFile['slot']>('productImages')
  const blobUrlRef = useRef<string | null>(null)
  const activeUploadSlotRef = useRef<ProductionOrderFile['slot']>('productImages')
  const errorRef = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    if (active && (error || fileError)) errorRef.current?.scrollIntoView({ block: 'nearest' })
  }, [active, error, fileError])
  useEffect(() => {
    let active = true
    setForm(initial(quote)); setFileError('')
    const recordId = quote?.localId ?? quote?.feishuRecordId
    if (recordId) void requestJson<{ quoteDetails?: string; productionRequirements?: string; sku?: string }>(`/api/production-orders/defaults?recordId=${encodeURIComponent(recordId)}`).then((defaults) => {
      if (!active) return
      setForm((current) => ({
        ...current,
        quoteDetails: defaults.quoteDetails ?? '',
        productionRequirements: defaults.productionRequirements || current.productionRequirements,
        sku: defaults.sku || current.sku,
      }))
    }).catch(() => undefined)
    return () => { active = false }
  }, [quote])
  useEffect(() => {
    if (!active) return
    const onPaste = (event: ClipboardEvent) => {
      if (isEditablePasteTarget(event.target)) return
      const files = Array.from(event.clipboardData?.files ?? []).filter((file) => file.type.startsWith('image/'))
      if (!files.length) return
      event.preventDefault()
      const slot = activeUploadSlotRef.current === 'dxfFiles' ? 'productImages' : activeUploadSlotRef.current
      addFiles(slot, files)
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  })
  useEffect(() => {
    return () => { if (blobUrlRef.current) URL.revokeObjectURL(blobUrlRef.current) }
  }, [])
  const previewFile = (file: File) => {
    if (blobUrlRef.current) URL.revokeObjectURL(blobUrlRef.current)
    blobUrlRef.current = URL.createObjectURL(file)
    preview.open({ url: blobUrlRef.current, name: file.name })
  }
  const update = (key: keyof ProductionOrderDraft, value: string | boolean | null) => {
    setForm((current) => ({ ...current, [key]: value }))
    setValidationErrors((current) => {
      if (!current[key]) return current
      const next = { ...current }
      delete next[key]
      return next
    })
    setError('')
  }
  const setFieldError = (key: string, message: string) => setValidationErrors((current) => ({ ...current, [key]: message }))
  const clearValidation = () => { setValidationErrors({}); setError('') }
  const hasKeptProductImage = Boolean(quote?.images?.some((image) => !image.id || (form.productImageKeepIds ?? []).includes(image.id)))
  const hasProductImage = hasKeptProductImage || (form.attachments ?? []).some((item) => item.slot === 'productImages')
  const requiresFullValidation = !quote || grayEnabled
  const requiredFieldKeys = [
    ...(requiresFullValidation ? ['style', 'material', 'orderType', 'urgency', 'orderQuantity', 'productionRequirements'] : []),
    'needsCadConfirmation',
    ...(form.orderType[0] === '大货' ? ['needsMold'] : []),
    ...(requiresFullValidation && !hasKeptProductImage ? ['productImages'] : []),
  ]
  const completedRequiredCount = requiredFieldKeys.filter((key) => {
    if (key === 'style' || key === 'material' || key === 'urgency') return Boolean(form[key])
    if (key === 'orderType') return Boolean(form.orderType[0])
    if (key === 'orderQuantity' || key === 'productionRequirements') return Boolean(form[key].trim())
    if (key === 'needsCadConfirmation') return form.needsCadConfirmation !== null
    if (key === 'needsMold') return form.needsMold !== null
    if (key === 'productImages') return hasKeptProductImage || (form.attachments ?? []).some((item) => item.slot === 'productImages')
    return false
  }).length
  const fieldError = (key: string) => validationErrors[key] ? <p className="mt-1 flex items-start gap-1 text-xs leading-5 text-danger"><AlertCircle size={13} className="mt-0.5 shrink-0" />{validationErrors[key]}</p> : null
  const revealField = (key: string) => {
    requestAnimationFrame(() => {
      const field = document.querySelector<HTMLElement>(`[data-production-field="${key}"]`)
      field?.scrollIntoView({ block: 'center', behavior: 'smooth' })
      field?.querySelector<HTMLElement>('input, select, textarea, button')?.focus()
    })
  }
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (saving) return
    setFileError('')
    setValidationErrors({})
    const needsMold = form.orderType[0] === '大货' ? form.needsMold : false
    if (form.needsCadConfirmation === null) {
      const message = manualProductionErrorMessages.production_order_needs_cad_confirmation_required
      setFieldError('needsCadConfirmation', message)
      setError(message)
      revealField('needsCadConfirmation')
      return
    }
    if (form.orderType[0] === '大货' && needsMold === null) {
      const message = manualProductionErrorMessages.production_order_needs_mold_required
      setFieldError('needsMold', message)
      setError(message)
      revealField('needsMold')
      return
    }
    const normalizedForm: ProductionOrderInput = { ...form, needsCadConfirmation: form.needsCadConfirmation, needsMold: needsMold ?? false }
    if (!quote || grayEnabled) {
      const parsed = manualProductionOrderSchema.safeParse({ ...normalizedForm, orderType: normalizedForm.orderType[0] })
      if (!parsed.success) {
        const nextErrors: Record<string, string> = {}
        parsed.error.issues.forEach((issue) => {
          const key = String(issue.path[0] ?? 'form')
          nextErrors[key] ||= manualProductionErrorMessages[issue.message] ?? '生产单表单格式不正确，请检查后重试。'
        })
        setValidationErrors(nextErrors)
        setError([...new Set(parsed.error.issues.map((issue) => manualProductionErrorMessages[issue.message] ?? '生产单表单格式不正确，请检查后重试。'))].join(' '))
        revealField(Object.keys(nextErrors)[0] ?? 'form')
        return
      }
      const hasQuoteImage = Boolean(quote?.images?.some((image) => !image.id || (normalizedForm.productImageKeepIds ?? []).includes(image.id)))
      if (!(form.attachments ?? []).some((item) => item.slot === 'productImages') && (!quote || (grayEnabled && !hasQuoteImage))) {
        setFieldError('productImages', '请上传产品图片。')
        setError('请上传产品图片。')
        revealField('productImages')
        return
      }
    }
    clearValidation()
    setSaving(true)
    try {
      const attachments = await compressProductionOrderAttachments(form.attachments ?? [])
      await onSubmit({ ...normalizedForm, attachments })
    } catch (reason) { setError(readableProductionOrderError(reason, '生产单创建失败，请重试。')) } finally { setSaving(false) }
  }
  const addFiles = (slot: ProductionOrderFile['slot'], files: FileList | File[] | null) => {
    const selected = Array.from(files ?? [])
    if (!selected.length) return
    const current = form.attachments ?? []
    const total = [...current.map((item) => item.file), ...selected].reduce((sum, file) => sum + file.size, 0)
    if (selected.some((file) => file.size > MAX_IMAGE_UPLOAD_BYTES)) { setFileError(`附件不能超过${MAX_IMAGE_UPLOAD_LABEL}。`); return }
    if (total > MAX_IMAGE_UPLOAD_BYTES) { setFileError('所有新上传附件合计不能超过 16MB。'); return }
    if (current.filter((item) => item.slot === slot).length + selected.length > 10) { setFileError('每类附件最多 10 个。'); return }
    if (slot !== 'dxfFiles' && selected.some((file) => !file.type.startsWith('image/'))) { setFileError('产品图片和客户 Logo 仅支持图片文件。'); return }
    if (slot === 'dxfFiles' && selected.some((file) => !/\.dxf$/i.test(file.name))) { setFileError('镭射 DXF 文件仅支持 .dxf 文件。'); return }
    setFileError('')
    if (slot === 'productImages') setValidationErrors((current) => { const next = { ...current }; delete next.productImages; return next })
    setForm((currentForm) => ({ ...currentForm, attachments: [...(currentForm.attachments ?? []), ...selected.map((file) => ({ slot, file }))] }))
  }
  const removeFile = (index: number) => setForm((current) => ({ ...current, attachments: (current.attachments ?? []).filter((_, itemIndex) => itemIndex !== index) }))
  const removeSourceImage = (id: string) => setForm((current) => ({
    ...current,
    productImageKeepIds: (current.productImageKeepIds ?? []).filter((imageId) => imageId !== id),
  }))
  const renderAttachmentCard = (slot: ProductionOrderFile['slot'], title: string, hint: string, accept: string, icon: typeof Image, sourceImages: Array<{ url: string; name?: string; id?: string }> = [], featured = false) => {
    const Icon = icon
    const items = (form.attachments ?? []).map((item, index) => ({ ...item, index })).filter((item) => item.slot === slot)
    const keptSourceCount = sourceImages.filter((image) => !image.id || (form.productImageKeepIds ?? []).includes(image.id)).length
    const totalCount = keptSourceCount + items.length
    return <div onMouseEnter={() => { activeUploadSlotRef.current = slot; setActiveUploadSlot(slot) }} onFocus={() => { activeUploadSlotRef.current = slot; setActiveUploadSlot(slot) }} className={`rounded-xl border p-3.5 transition-colors ${featured ? 'border-[#a9d7c8] bg-[#f8fdfb]' : 'border-[#dfe9e5] bg-[#fbfdfc]'} ${activeUploadSlot === slot ? 'ring-2 ring-[#087f68]/10' : ''}`}>
      <div className="flex items-start gap-3"><span className={`grid shrink-0 place-items-center rounded-lg text-[#087f68] ${featured ? 'size-10 bg-[#dff3eb]' : 'size-9 bg-[#eaf7f2]'}`}><Icon size={featured ? 19 : 17} /></span><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><p className="text-sm font-semibold text-[#30434a]">{title}{slot === 'productImages' && <span className="ml-1 text-danger">*</span>}</p><span className={`rounded-full px-2 py-0.5 text-[11px] ${totalCount > 0 ? 'bg-[#e3f5ee] text-[#087f68]' : 'bg-[#eef2f1] text-[#71807f]'}`}>{totalCount > 0 ? `已添加 ${totalCount}` : '未添加'}</span></div><p className="mt-0.5 text-xs text-[#839197]">{hint}</p></div></div>
      <label onDragOver={(event) => { event.preventDefault(); event.dataTransfer.dropEffect = 'copy' }} onDrop={(event) => { event.preventDefault(); addFiles(slot, event.dataTransfer.files) }} className={`relative mt-3 flex cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed border-[#9dcdbd] bg-white text-center transition-colors hover:border-[#087f68] hover:bg-[#f3faf7] ${featured ? 'h-24' : 'h-20'}`}><UploadCloud size={featured ? 20 : 17} className="text-[#087f68]" /><span className="mt-1 text-xs font-semibold text-[#087f68]">点击或拖入文件</span><span className="mt-0.5 text-[11px] text-[#839197]">也可在此区域粘贴</span><input type="file" accept={accept} multiple onChange={(event) => { addFiles(slot, event.target.files); event.currentTarget.value = '' }} className="absolute inset-0 cursor-pointer opacity-0" /></label>
      {sourceImages.length > 0 && <div className="mt-3"><p className="mb-1.5 text-[11px] font-medium text-[#607078]">原报价图片 · 可删除</p><div className="flex flex-wrap gap-2">{sourceImages.map((image, index) => {
        const kept = !image.id || (form.productImageKeepIds ?? []).includes(image.id)
        return <div key={`${image.id ?? image.url}-${index}`} className={`group relative size-14 overflow-hidden rounded-lg border bg-white ${kept ? 'border-[#d6e8e0]' : 'border-dashed border-[#cdd7d8] opacity-50'}`}>
          <button type="button" aria-label={`放大查看${image.name || `原报价图片 ${index + 1}`}`} onClick={() => preview.open(sourceImages, index)} {...bindImageHover(preview, image)} title={`预览${image.name || `原报价图片 ${index + 1}`}`} className="size-full cursor-zoom-in"><img src={image.url} alt={image.name || `原报价图片 ${index + 1}`} className="size-full object-cover" /></button>
          {image.id && <button type="button" aria-label={`${kept ? '删除' : '恢复'}${image.name || `原报价图片 ${index + 1}`}`} title={kept ? '从生产单中移除' : '恢复此图片'} onClick={() => kept ? removeSourceImage(image.id!) : setForm((current) => ({ ...current, productImageKeepIds: [...(current.productImageKeepIds ?? []), image.id!] }))} className="absolute right-1 top-1 grid size-6 place-items-center rounded bg-white/95 text-[#607078] shadow-sm hover:bg-[#fff7f5] hover:text-[#a94a36]">{kept ? <Trash2 size={13} /> : <RotateCcw size={13} />}</button>}
        </div>
      })}</div></div>}
      {items.length > 0 && (slot === 'dxfFiles' ? <div className="mt-3 space-y-1.5">{items.map((item) => <div key={`${item.file.name}-${item.index}`} className="flex min-w-0 items-center gap-2 rounded-lg border border-[#edf1f0] bg-white px-2.5 py-1.5 text-xs text-[#52645c]"><Paperclip size={13} className="shrink-0 text-[#8aa49a]" /><span className="min-w-0 flex-1 truncate" title={item.file.name}>{item.file.name}</span><button type="button" aria-label={`删除${item.file.name}`} title="删除附件" onClick={() => removeFile(item.index)} className="grid size-5 shrink-0 place-items-center rounded-full text-[#607078] hover:bg-[#fff7f5] hover:text-[#b34c3c]"><Trash2 size={12} /></button></div>)}</div> : <div className={`mt-3 grid grid-cols-3 gap-2 ${featured ? 'sm:grid-cols-5' : 'sm:grid-cols-4'}`}>{items.map((item) => <LocalImageAttachment key={`${item.file.name}-${item.index}`} item={item} onOpen={() => previewFile(item.file)} onRemove={() => removeFile(item.index)} />)}</div>)}
    </div>
  }
  const orderTypeRequired = !quote || grayEnabled
  const fieldClass = (key: string, withMargin = true) => `${withMargin ? 'mt-2 ' : ''}h-11 w-full rounded-lg border bg-white px-3 text-sm text-[#30434a] outline-none transition-colors placeholder:text-[#9aa7a8] focus:border-[#087f68] focus:ring-2 focus:ring-[#087f68]/10 ${validationErrors[key] ? 'border-danger bg-[#fffafa]' : 'border-[#cbdad5]'}`
  const textareaClass = (key?: string) => `mt-2 w-full rounded-lg border bg-white px-3 py-2.5 text-sm leading-6 text-[#30434a] outline-none transition-colors placeholder:text-[#9aa7a8] focus:border-[#087f68] focus:ring-2 focus:ring-[#087f68]/10 ${key && validationErrors[key] ? 'border-danger bg-[#fffafa]' : 'border-[#cbdad5]'}`
  return <div className="ui-overlay fixed inset-0 z-50 grid place-items-center p-3 sm:p-4"><form noValidate role="dialog" aria-modal="true" aria-label={quote ? '创建生产单' : '新建生产单'} onSubmit={submit} onKeyDown={(event) => { if (shouldBlockFormEnterSubmit(event)) event.preventDefault() }} className="ui-dialog flex max-h-[min(920px,calc(100vh-24px))] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-[#dce5e6] bg-white shadow-xl sm:max-h-[min(900px,calc(100vh-32px))]"><header className="flex shrink-0 items-center justify-between border-b border-[#edf1f2] px-4 py-3.5 sm:px-5"><div className="min-w-0"><div className="flex flex-wrap items-center gap-3"><h2 className="text-lg font-semibold text-[#1f3038]">{quote ? '创建生产单' : '新建生产单'}</h2>{!quote && onSwitchToBulk && <ProductionCreateModeSwitch bulk={false} onSwitch={onSwitchToBulk} disabled={saving} />}</div><p className="mt-1 text-xs text-[#839197]">填写基础信息、流程选项和生产资料后提交</p></div><button type="button" aria-label="关闭" onClick={onClose} disabled={saving} className="grid size-8 shrink-0 place-items-center rounded-md text-[#607078] hover:bg-[#f3f6f6]"><X size={18} /></button></header><div className="min-h-0 flex-1 overflow-y-auto overscroll-contain"><div className="space-y-4 p-4 sm:p-5">
    {quote && <section className="flex flex-wrap items-center gap-3 rounded-lg border border-[#cce9df] bg-[#f1faf6] px-3 py-2.5"><div className="flex min-w-0 flex-1 items-center gap-3">{(quote.image || quote.images?.[0]?.url) && <img src={quote.image || quote.images?.[0]?.url} alt="关联报价产品图" className="size-11 shrink-0 rounded-md border border-white object-cover shadow-sm" />}<div className="min-w-0"><p className="text-xs text-[#607078]">关联报价</p><p className="truncate font-mono text-sm font-semibold text-[#1f5f46]">{quote.feishuRecordId || quote.localId}</p><p className="truncate text-xs text-[#52645c]">{quote.sku || '未填写 SKU'} · {quote.item || '未填写款式'}</p></div></div><span className="rounded-full bg-white px-2.5 py-1 text-xs font-medium text-[#087f68]">{quote.status || '审核通过'}</span><p className="basis-full border-t border-[#d8eee6] pt-2 text-xs leading-5 text-[#52645c]">创建后由业务员在生产数据工作台选择跟单员并提交。</p></section>}
    <section className="rounded-lg border border-[#e5eceb] bg-white"><div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#edf1f2] px-3.5 py-2.5"><div><h3 className="text-sm font-semibold text-[#30434a]">订单信息</h3><p className="mt-0.5 text-xs text-[#839197]">先确定生产类型和交期，再填写数量</p></div><span className={`flex items-center gap-1 text-xs ${completedRequiredCount === requiredFieldKeys.length ? 'text-[#087f68]' : 'text-[#8a5b13]'}`}>{completedRequiredCount === requiredFieldKeys.length ? <CheckCircle2 size={14} /> : <AlertCircle size={14} />}必填 {completedRequiredCount}/{requiredFieldKeys.length}</span></div><div className="grid gap-3 p-3.5 md:grid-cols-2">
      <label className="text-sm text-[#52645c]">业务 SKU<input value={form.sku} onChange={(e) => update('sku', e.target.value)} className={fieldClass('sku')} placeholder="可留空，后续可在生产单中补充" /></label>
      <label className="text-sm text-[#52645c]">马帮订单<input value={form.mabangOrder} onChange={(e) => update('mabangOrder', e.target.value)} className={fieldClass('mabangOrder')} placeholder="选填" /></label>
      {orderTypeRequired && ([['style', '款式', STYLE_OPTIONS], ['material', '材质', MATERIAL_OPTIONS]] as const).map(([key, label, options]) => <label key={key} data-production-field={key} className="text-sm text-[#52645c]">{label} <span className="text-danger">*</span><select required aria-invalid={Boolean(validationErrors[key])} value={form[key] ?? ''} onChange={(e) => update(key, e.target.value)} className={fieldClass(key)}><option value="">请选择</option>{options.map((option) => <option key={option}>{option}</option>)}</select>{fieldError(key)}</label>)}
      <fieldset data-production-field="orderType" className="text-sm text-[#52645c]"><legend>订单类型{orderTypeRequired && <span className="text-danger"> *</span>}</legend><ChoiceGroup ariaLabel="订单类型" value={form.orderType[0] ?? null} options={[{ label: '样品', value: '样品' }, { label: '大货', value: '大货' }]} onChange={(type) => { setForm((current) => ({ ...current, orderType: exclusiveOrderTypeChoice(type), needsMold: null })); setValidationErrors((current) => { const next = { ...current }; delete next.orderType; delete next.needsMold; return next }); setError('') }} />{fieldError('orderType')}</fieldset>
      <fieldset data-production-field="urgency" className="text-sm text-[#52645c]"><legend>紧急程度{orderTypeRequired && <span className="text-danger"> *</span>}</legend><ChoiceGroup ariaLabel="紧急程度" value={form.urgency || null} options={[{ label: '紧急', value: '紧急' }, { label: '正常交期', value: '正常交期' }]} onChange={(option) => update('urgency', option)} />{fieldError('urgency')}</fieldset>
      <label data-production-field="orderQuantity" className="text-sm text-[#52645c]">下单数量{orderTypeRequired && <span className="text-danger"> *</span>}<input required={orderTypeRequired} type="number" min="0" step="any" value={form.orderQuantity} onChange={(e) => update('orderQuantity', e.target.value)} className={fieldClass('orderQuantity')} placeholder="请输入数量" />{fieldError('orderQuantity')}</label>
      <label className="text-sm text-[#52645c]">预计大货数量<input type="number" min="0" step="any" value={form.expectedQuantity} onChange={(e) => update('expectedQuantity', e.target.value)} className={fieldClass('expectedQuantity')} placeholder="选填" /></label>
    </div></section>
    <section className="rounded-lg border border-[#e5eceb] bg-white"><div className="border-b border-[#edf1f2] px-3.5 py-2.5"><h3 className="text-sm font-semibold text-[#30434a]">流程与费用</h3><p className="mt-0.5 text-xs text-[#839197]">流程节点和客户费用分开填写，避免误解字段关系</p></div><div className="space-y-4 p-3.5">
      <div className="rounded-lg border border-[#e2ebe7] bg-[#fbfdfc] p-3"><div className="flex items-center justify-between gap-2"><div><h4 className="text-sm font-semibold text-[#30434a]">流程节点</h4><p className="mt-0.5 text-xs text-[#839197]">选择后会影响生产单的后续节点</p></div><span className="rounded-full bg-[#eef5f2] px-2 py-0.5 text-[11px] text-[#607078]">必选</span></div><div className={`mt-3 grid gap-3 ${form.orderType[0] === '大货' ? 'md:grid-cols-2' : ''}`}><fieldset data-production-field="needsCadConfirmation" className="text-sm text-[#52645c]"><legend>是否需要确认 CAD <span className="text-danger">*</span></legend><ChoiceGroup ariaLabel="是否需要确认 CAD" value={form.needsCadConfirmation} options={[{ label: '需要', value: true }, { label: '不需要', value: false }]} onChange={(option) => update('needsCadConfirmation', option)} />{fieldError('needsCadConfirmation')}</fieldset>{form.orderType[0] === '大货' && <fieldset data-production-field="needsMold" className="text-sm text-[#52645c]"><legend>是否需要确认模具 <span className="text-danger">*</span></legend><ChoiceGroup ariaLabel="是否需要确认模具" value={form.needsMold} options={[{ label: '需要', value: true }, { label: '不需要', value: false }]} onChange={(option) => update('needsMold', option)} />{fieldError('needsMold')}</fieldset>}</div></div>
      <div className="rounded-lg border border-[#e2ebe7] bg-[#fbfdfc] p-3"><div className="flex items-center justify-between gap-2"><div><h4 className="text-sm font-semibold text-[#30434a]">客户费用</h4><p className="mt-0.5 text-xs text-[#839197]">金额均为选填，售价单位可单独切换</p></div><span className="rounded-full bg-[#eef5f2] px-2 py-0.5 text-[11px] text-[#607078]">选填</span></div><div className="mt-3 grid gap-3 md:grid-cols-2"><label className="text-sm text-[#52645c]">售价（{form.saleCurrency}）<div className="mt-2 flex gap-2"><input type="number" min="0" step="any" value={form.salePrice} onChange={(e) => update('salePrice', e.target.value)} className={fieldClass('salePrice', false)} placeholder="请输入金额" /><select aria-label="售价单位" value={form.saleCurrency} onChange={(e) => update('saleCurrency', e.target.value)} className="h-11 w-24 shrink-0 rounded-lg border border-[#cbdad5] bg-white px-2 text-sm text-[#30434a] outline-none focus:border-[#087f68] focus:ring-2 focus:ring-[#087f68]/10">{SALE_CURRENCIES.map((currency) => <option key={currency}>{currency}</option>)}</select></div>{fieldError('salePrice')}</label><label className="text-sm text-[#52645c]">收取客户的版费（RMB）<input type="number" min="0" step="any" value={form.customerVersionFee} onChange={(e) => update('customerVersionFee', e.target.value)} className={fieldClass('customerVersionFee')} placeholder="请输入金额" />{fieldError('customerVersionFee')}</label></div></div>
    </div></section>
    <section className="rounded-lg border border-[#e5eceb] bg-white"><div className="border-b border-[#edf1f2] px-3.5 py-2.5"><h3 className="text-sm font-semibold text-[#30434a]">生产说明</h3><p className="mt-0.5 text-xs text-[#839197]">生产要求会随生产单传递给后续处理人员</p></div><div className="space-y-3 p-3.5"><label data-production-field="productionRequirements" className="block text-sm text-[#52645c]">生产要求（业务填写）{orderTypeRequired && <span className="text-danger"> *</span>}<textarea required={orderTypeRequired} rows={3} value={form.productionRequirements} onChange={(e) => update('productionRequirements', e.target.value)} className={textareaClass('productionRequirements')} placeholder="请填写生产要求、工艺或特殊注意事项" />{fieldError('productionRequirements')}</label><label className="block text-sm text-[#52645c]">报价明细<textarea rows={3} value={form.quoteDetails} onChange={(e) => update('quoteDetails', e.target.value)} className={textareaClass()} placeholder="选填，可保留报价中的价格和费用说明" /></label><label className="block text-sm text-[#52645c]">备注<textarea rows={2} value={form.remark} onChange={(e) => update('remark', e.target.value)} className={textareaClass()} placeholder="选填" /></label></div></section>
    <section data-production-field="productImages" className="rounded-lg border border-[#e5eceb] bg-white"><div className="mb-0 flex flex-wrap items-center justify-between gap-2 border-b border-[#edf1f2] px-3.5 py-2.5"><div><h3 className="text-sm font-semibold text-[#30434a]">附件</h3><p className="mt-0.5 text-xs text-[#839197]">产品图片为必需资料；Logo 和 DXF 按需上传，支持拖入或粘贴</p></div><span className={`text-xs ${validationErrors.productImages ? 'text-danger' : 'text-[#607078]'}`}>产品图 {hasProductImage ? '已满足' : requiresFullValidation ? '至少 1 张' : '选填'}</span></div><div className="grid gap-3 p-3.5 md:grid-cols-2"><div className="md:col-span-2">{renderAttachmentCard('productImages', '产品图片', quote ? '原报价图片可保留或删除' : '至少上传 1 张', 'image/*', Image, quote?.images?.slice(0, 10) ?? [], true)}</div><div>{renderAttachmentCard('customerLogos', '客户 Logo', '最多 10 个图片文件', 'image/*', Image)}</div><div>{renderAttachmentCard('dxfFiles', '镭射 DXF 文件', '最多 10 个 .dxf 文件', '.dxf', FileCode2)}</div></div>{fieldError('productImages')}</section>
    {(fileError || error) && <p ref={errorRef} role="alert" className="flex items-start gap-2 rounded-md border border-[#f1d8d1] bg-[#fff7f5] px-3 py-2.5 text-sm leading-5 text-[#a94a36]"><AlertCircle size={16} className="mt-0.5 shrink-0" />{fileError || error}</p>}
  </div></div><footer className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-[#edf1f2] px-4 py-3.5 sm:px-5"><span className="text-xs text-[#607078]">{completedRequiredCount === requiredFieldKeys.length ? '必填项已完成，可以提交' : `还需完成 ${requiredFieldKeys.length - completedRequiredCount} 项必填项`}</span><div className="flex gap-2"><button type="button" onClick={onClose} disabled={saving} className="h-10 rounded-md border border-[#dce5e6] px-4 text-sm text-[#52645c]">取消</button><UiButton type="submit" disabled={saving} variant="primary" size="lg"><Send size={15} />{saving ? '正在创建…' : '创建生产单'}</UiButton></div></footer></form></div>
}

export function BatchProductionOrderDialog({ selectedCount, eligibleCount, excludedCount, onClose, onSubmit }: { selectedCount: number; eligibleCount: number; excludedCount: number; onClose: () => void; onSubmit: () => Promise<void> }) {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (saving) return
    setError('')
    setSaving(true)
    try { await onSubmit() } catch (reason) { setError(reason instanceof Error ? reason.message : '批量创建生产单失败，请稍后重试。') } finally { setSaving(false) }
  }
  return <div className="ui-overlay fixed inset-0 z-50 grid place-items-center p-4"><form onSubmit={submit} className="ui-dialog w-full max-w-md rounded-xl border border-[#dce5e6] bg-white shadow-xl"><header className="flex items-center justify-between border-b border-[#edf1f2] px-5 py-4"><h2 className="text-lg font-semibold text-[#1f3038]">确认批量创建生产单</h2><button type="button" aria-label="关闭" onClick={onClose} disabled={saving} className="grid size-8 place-items-center rounded-md text-[#607078]"><X size={18} /></button></header><div className="space-y-3 p-5"><p className="text-sm leading-6 text-[#52645c]">已选 {selectedCount} 条报价，其中 <strong className="font-semibold text-[#087f68]">{eligibleCount} 条</strong> 符合创建生产单条件。</p>{excludedCount > 0 && <p className="rounded-md border border-[#f1d8a8] bg-[#fffaf0] px-3 py-2 text-sm leading-5 text-[#8a5b13]">已排除 {excludedCount} 条：仅审核通过且当前账号有权限的报价可以创建生产单。</p>}<p className="rounded-md border border-[#dce5e6] bg-[#f8fafb] px-3 py-2 text-sm text-[#52645c]">创建后由业务员在生产数据工作台选择跟单员并提交。</p>{error && <p role="alert" className="rounded-md bg-[#fff7f5] px-3 py-2 text-sm leading-5 text-[#a94a36]">{error}</p>}</div><footer className="flex justify-end gap-2 border-t border-[#edf1f2] px-5 py-4"><button type="button" onClick={onClose} disabled={saving} className="h-10 rounded-md border border-[#dce5e6] px-4 text-sm">取消</button><UiButton type="submit" disabled={saving} variant="primary" size="lg">{saving ? '创建中' : `确认创建 ${eligibleCount} 条`}</UiButton></footer></form></div>
}
