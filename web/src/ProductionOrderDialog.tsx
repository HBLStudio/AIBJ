import { useEffect, useRef, useState, type FormEvent } from 'react'
import { FileCode2, Image, Paperclip, RotateCcw, Send, Trash2, UploadCloud, X } from 'lucide-react'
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

export type ProductionOrderFile = { slot: 'productImages' | 'customerLogos' | 'dxfFiles' | 'packagingImages' | 'cadImages'; file: File }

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
  const update = (key: keyof ProductionOrderDraft, value: string | boolean | null) => setForm((current) => ({ ...current, [key]: value }))
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (saving) return
    setFileError('')
    const needsMold = form.orderType[0] === '大货' ? form.needsMold : false
    if (form.needsCadConfirmation === null) {
      setError(manualProductionErrorMessages.production_order_needs_cad_confirmation_required)
      return
    }
    if (form.orderType[0] === '大货' && needsMold === null) {
      setError(manualProductionErrorMessages.production_order_needs_mold_required)
      return
    }
    const normalizedForm: ProductionOrderInput = { ...form, needsCadConfirmation: form.needsCadConfirmation, needsMold: needsMold ?? false }
    if (!quote || grayEnabled) {
      const parsed = manualProductionOrderSchema.safeParse({ ...normalizedForm, orderType: normalizedForm.orderType[0] })
      if (!parsed.success) {
        setError([...new Set(parsed.error.issues.map((issue) => manualProductionErrorMessages[issue.message] ?? '生产单表单格式不正确，请检查后重试。'))].join(' '))
        return
      }
      const hasQuoteImage = Boolean(quote?.images?.some((image) => !image.id || (normalizedForm.productImageKeepIds ?? []).includes(image.id)))
      if (!(form.attachments ?? []).some((item) => item.slot === 'productImages') && (!quote || (grayEnabled && !hasQuoteImage))) { setError('请上传产品图片。'); return }
    }
    setError('')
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
    setForm((currentForm) => ({ ...currentForm, attachments: [...(currentForm.attachments ?? []), ...selected.map((file) => ({ slot, file }))] }))
  }
  const removeFile = (index: number) => setForm((current) => ({ ...current, attachments: (current.attachments ?? []).filter((_, itemIndex) => itemIndex !== index) }))
  const removeSourceImage = (id: string) => setForm((current) => ({
    ...current,
    productImageKeepIds: (current.productImageKeepIds ?? []).filter((imageId) => imageId !== id),
  }))
  const renderAttachmentCard = (slot: ProductionOrderFile['slot'], title: string, hint: string, accept: string, icon: typeof Image, sourceImages: Array<{ url: string; name?: string; id?: string }> = []) => {
    const Icon = icon
    const items = (form.attachments ?? []).map((item, index) => ({ ...item, index })).filter((item) => item.slot === slot)
    return <div onMouseEnter={() => { activeUploadSlotRef.current = slot; setActiveUploadSlot(slot) }} onFocus={() => { activeUploadSlotRef.current = slot; setActiveUploadSlot(slot) }} className={`rounded-lg border bg-[#fbfdfc] p-3 transition-colors ${activeUploadSlot === slot ? 'border-[#8fc9b8] shadow-sm shadow-[#087f68]/10' : 'border-[#e5eceb]'} hover:border-[#a9d4c8]`}>
      <div className="flex items-start gap-2.5"><span className="grid size-9 shrink-0 place-items-center rounded-md bg-[#eaf7f2] text-[#087f68]"><Icon size={18} /></span><div className="min-w-0"><p className="text-sm font-semibold text-[#30434a]">{title}</p><p className="mt-0.5 text-xs text-[#839197]">{hint}</p></div></div>
      <label className="relative mt-3 flex h-16 cursor-pointer flex-col items-center justify-center rounded-md border border-dashed border-[#b9d8cf] bg-white text-center hover:bg-[#f3faf7]"><UploadCloud size={17} className="text-[#087f68]" /><span className="mt-1 text-xs font-medium text-[#087f68]">点击选择文件</span><input type="file" accept={accept} multiple onChange={(event) => { addFiles(slot, event.target.files); event.currentTarget.value = '' }} className="absolute inset-0 cursor-pointer opacity-0" /></label>
      {sourceImages.length > 0 && <div className="mt-2"><p className="mb-1.5 text-[11px] font-medium text-[#607078]">原报价图片 · 可删除</p><div className="grid grid-cols-5 gap-1.5">{sourceImages.map((image, index) => {
        const kept = !image.id || (form.productImageKeepIds ?? []).includes(image.id)
        return <div key={`${image.id ?? image.url}-${index}`} className={`group relative aspect-square overflow-hidden rounded border bg-white ${kept ? 'border-[#e4ece9]' : 'border-dashed border-[#cdd7d8] opacity-50'}`}>
          <button type="button" aria-label={`放大查看${image.name || `原报价图片 ${index + 1}`}`} onClick={() => preview.open(sourceImages, index)} {...bindImageHover(preview, image)} title={`预览${image.name || `原报价图片 ${index + 1}`}`} className="size-full cursor-zoom-in"><img src={image.url} alt={image.name || `原报价图片 ${index + 1}`} className="size-full object-cover" /></button>
          {image.id && <button type="button" aria-label={`${kept ? '删除' : '恢复'}${image.name || `原报价图片 ${index + 1}`}`} title={kept ? '从生产单中移除' : '恢复此图片'} onClick={() => kept ? removeSourceImage(image.id!) : setForm((current) => ({ ...current, productImageKeepIds: [...(current.productImageKeepIds ?? []), image.id!] }))} className="absolute right-1 top-1 grid size-6 place-items-center rounded bg-white/95 text-[#607078] shadow-sm hover:bg-[#fff7f5] hover:text-[#a94a36]">{kept ? <Trash2 size={13} /> : <RotateCcw size={13} />}</button>}
        </div>
      })}</div></div>}
      {items.length > 0 && <div className="mt-2 space-y-1.5">{items.map((item) => <div key={`${item.file.name}-${item.index}`} className="flex items-center gap-2 rounded-md bg-white px-2 py-1.5 text-xs text-[#52645c]"><button type="button" onClick={() => { if (item.file.type.startsWith('image/')) previewFile(item.file) }} className="flex min-w-0 flex-1 items-center gap-2 text-left"><Paperclip size={13} className="shrink-0 text-[#8aa49a]" /><span className="min-w-0 flex-1 truncate" title={item.file.name}>{item.file.name}</span></button><button type="button" aria-label={`删除${item.file.name}`} title="删除附件" onClick={() => removeFile(item.index)} className="grid size-6 shrink-0 place-items-center rounded text-[#607078] hover:bg-[#fff7f5] hover:text-[#b34c3c]"><Trash2 size={13} /></button></div>)}</div>}
    </div>
  }
  return <div className="ui-overlay fixed inset-0 z-50 grid place-items-center p-4"><form role="dialog" aria-modal="true" aria-label={quote ? '创建生产单' : '新建生产单'} onSubmit={submit} onKeyDown={(event) => { if (shouldBlockFormEnterSubmit(event)) event.preventDefault() }} className="ui-dialog flex max-h-[min(900px,calc(100vh-32px))] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-[#dce5e6] bg-white shadow-xl"><header className="flex shrink-0 items-center justify-between border-b border-[#edf1f2] px-5 py-4"><div className="flex flex-wrap items-center gap-4"><h2 className="text-lg font-semibold text-[#1f3038]">{quote ? '创建生产单' : '新建生产单'}</h2>{!quote && onSwitchToBulk && <ProductionCreateModeSwitch bulk={false} onSwitch={onSwitchToBulk} disabled={saving} />}</div><button type="button" aria-label="关闭" onClick={onClose} disabled={saving} className="grid size-8 place-items-center rounded-md text-[#607078] hover:bg-[#f3f6f6]"><X size={18} /></button></header><div className="min-h-0 flex-1 overflow-y-auto overscroll-contain"><div className="grid gap-4 p-5 md:grid-cols-2">
    {quote && <p className="md:col-span-2 text-sm text-[#52645c]">关联报价 <span className="font-mono text-[#2a3c45]">{quote.feishuRecordId || quote.localId}</span></p>}
    {quote && <p className="md:col-span-2 rounded-md border border-[#dce5e6] bg-[#f8fafb] px-3 py-2 text-sm text-[#52645c]">创建后由业务员在生产数据工作台选择跟单员并提交。</p>}
    <label className="text-sm text-[#52645c]">马帮订单<input value={form.mabangOrder} onChange={(e) => update('mabangOrder', e.target.value)} className="mt-1 h-10 w-full rounded-md border border-[#dce5e6] px-3" /></label>
    <label className="text-sm text-[#52645c]">业务 SKU<input value={form.sku} onChange={(e) => update('sku', e.target.value)} className="mt-1 h-10 w-full rounded-md border border-[#dce5e6] px-3" /></label>
    {(!quote || grayEnabled) && ([['style', '款式', STYLE_OPTIONS], ['material', '材质', MATERIAL_OPTIONS]] as const).map(([key, label, options]) => <label key={key} className="text-sm text-[#52645c]">{label} <span className="text-danger">*</span><select required value={form[key] ?? ''} onChange={(e) => update(key, e.target.value)} className="mt-1 h-10 w-full rounded-md border border-[#dce5e6] px-3"><option value="">请选择</option>{options.map((option) => <option key={option}>{option}</option>)}</select></label>)}
    <fieldset className="text-sm text-[#52645c]"><legend>订单类型{(!quote || grayEnabled) && <span className="text-danger"> *</span>}</legend><div role="radiogroup" aria-label="订单类型" className="mt-1 flex gap-2">{['样品', '大货'].map((type) => <button type="button" key={type} role="radio" aria-checked={form.orderType[0] === type} onClick={() => { setForm((current) => ({ ...current, orderType: exclusiveOrderTypeChoice(type), needsMold: null })); setError('') }} className={`h-10 rounded-md border px-4 ${form.orderType[0] === type ? 'border-[#087f68] bg-[#eef8f5] text-[#087f68]' : 'border-[#dce5e6]'}`}>{type}</button>)}</div></fieldset>
    <fieldset className="text-sm text-[#52645c]"><legend>紧急程度{(!quote || grayEnabled) && <span className="text-danger"> *</span>}</legend><div role="radiogroup" aria-label="紧急程度" className="mt-1 flex flex-wrap gap-2">{['紧急', '正常交期'].map((option) => <button type="button" key={option} role="radio" aria-checked={form.urgency === option} onClick={() => update('urgency', option)} className={`h-10 rounded-md border px-4 transition-colors ${form.urgency === option ? 'border-[#087f68] bg-[#eef8f5] text-[#087f68]' : 'border-[#dce5e6] bg-white hover:border-[#9fb8b1]'}`}>{option}</button>)}</div></fieldset>
    <fieldset className="text-sm text-[#52645c]"><legend>是否需要确认 CAD <span className="text-danger">*</span></legend><div role="radiogroup" aria-label="是否需要确认 CAD" className="mt-1 inline-flex h-10 overflow-hidden rounded-md border border-[#dce5e6] bg-white">{([{ label: '需要', value: true }, { label: '不需要', value: false }] as const).map((option) => <button type="button" key={option.label} role="radio" aria-checked={form.needsCadConfirmation === option.value} onClick={() => { update('needsCadConfirmation', option.value); setError('') }} className={`min-w-20 border-r border-[#dce5e6] px-4 font-medium transition-colors last:border-r-0 ${form.needsCadConfirmation === option.value ? 'bg-[#087f68] text-white' : 'bg-white text-[#52645c] hover:bg-[#f3f8f6]'}`}>{option.label}</button>)}</div></fieldset>
    {form.orderType[0] === '大货' && <fieldset className="text-sm text-[#52645c]"><legend>是否需要确认模具 <span className="text-danger">*</span></legend><div role="radiogroup" aria-label="是否需要确认模具" className="mt-1 inline-flex h-10 overflow-hidden rounded-md border border-[#dce5e6] bg-white">{([{ label: '需要', value: true }, { label: '不需要', value: false }] as const).map((option) => <button type="button" key={option.label} role="radio" aria-checked={form.needsMold === option.value} onClick={() => { update('needsMold', option.value); setError('') }} className={`min-w-20 border-r border-[#dce5e6] px-4 font-medium transition-colors last:border-r-0 ${form.needsMold === option.value ? 'bg-[#087f68] text-white' : 'bg-white text-[#52645c] hover:bg-[#f3f8f6]'}`}>{option.label}</button>)}</div></fieldset>}
    {(['orderQuantity', 'expectedQuantity', 'customerVersionFee'] as const).map((key) => <label key={key} className="text-sm text-[#52645c]">{{ orderQuantity: '下单数量', expectedQuantity: '预计大货数量', customerVersionFee: '收取客户的版费（RMB）' }[key]}{key === 'orderQuantity' && (!quote || grayEnabled) && <span className="text-danger"> *</span>}<input type="number" min="0" step="any" value={form[key]} onChange={(e) => update(key, e.target.value)} className="mt-1 h-10 w-full rounded-md border border-[#dce5e6] px-3" /></label>)}
    <label className="text-sm text-[#52645c]">售价（默认 USD）<div className="mt-1 flex gap-2"><input type="number" min="0" step="any" value={form.salePrice} onChange={(e) => update('salePrice', e.target.value)} className="h-10 min-w-0 flex-1 rounded-md border border-[#dce5e6] px-3" /><select aria-label="售价单位" value={form.saleCurrency} onChange={(e) => update('saleCurrency', e.target.value)} className="h-10 w-24 rounded-md border border-[#dce5e6] px-2">{SALE_CURRENCIES.map((currency) => <option key={currency}>{currency}</option>)}</select></div></label>
    <label className="text-sm text-[#52645c] md:col-span-2">生产要求（业务填写）{(!quote || grayEnabled) && <span className="text-danger"> *</span>}<textarea rows={3} value={form.productionRequirements} onChange={(e) => update('productionRequirements', e.target.value)} className="mt-1 w-full rounded-md border border-[#dce5e6] px-3 py-2" /></label>
    <label className="text-sm text-[#52645c] md:col-span-2">报价明细<textarea rows={3} value={form.quoteDetails} onChange={(e) => update('quoteDetails', e.target.value)} className="mt-1 w-full rounded-md border border-[#dce5e6] px-3 py-2" /></label>
    <label className="text-sm text-[#52645c] md:col-span-2">备注<textarea rows={2} value={form.remark} onChange={(e) => update('remark', e.target.value)} className="mt-1 w-full rounded-md border border-[#dce5e6] px-3 py-2" /></label>
    <section className="md:col-span-2"><div className="mb-2 flex items-center justify-between"><h3 className="text-sm font-semibold text-[#30434a]">附件</h3><span className="text-xs text-[#8a989c]">{quote ? '产品图可继续上传' : '至少 1 张产品图'} · 可粘贴图片 · 合计不超过 16MB</span></div><div className="grid gap-3 md:grid-cols-3">{renderAttachmentCard('productImages', '产品图片', quote ? '原报价图片只读，可继续上传' : '至少上传 1 张', 'image/*', Image, quote?.images?.slice(0, 10) ?? [])}{renderAttachmentCard('customerLogos', '客户 Logo', '最多 10 个图片文件', 'image/*', Image)}{renderAttachmentCard('dxfFiles', '镭射 DXF 文件', '最多 10 个 .dxf 文件', '.dxf', FileCode2)}</div></section>
    {(fileError || error) && <p ref={errorRef} role="alert" className="md:col-span-2 rounded-md bg-[#fff7f5] px-3 py-2 text-sm text-[#a94a36]">{fileError || error}</p>}
  </div></div><footer className="flex shrink-0 justify-end gap-2 border-t border-[#edf1f2] px-5 py-4"><button type="button" onClick={onClose} disabled={saving} className="h-10 rounded-md border border-[#dce5e6] px-4 text-sm">取消</button><UiButton type="submit" disabled={saving} variant="primary" size="lg"><Send size={15} />{saving ? '提交中' : '创建生产单'}</UiButton></footer></form></div>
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
