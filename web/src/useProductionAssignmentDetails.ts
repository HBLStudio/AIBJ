import { PRODUCTION_IMAGE_MAX_BYTES } from '../../shared/production-image-limits'
import { useEffect, useRef, useState } from 'react'
import { normalizeSaleCurrency } from '../../shared/currencies'
import { assignmentDetailsSchema } from '../../shared/production-assignment-details'
import { manualProductionErrorMessages } from '../../shared/manual-production-order-errors'
import { productionPayloadText, type ProductionDetail } from './productionWorkspaceTypes'

export type AssignmentDraft = { mabangOrder: string; expectedQuantity: string; salePrice: string; saleCurrency: string; customerVersionFee: string; remark: string; quoteDetails: string }
export type AssignmentFileSlot = 'productImages' | 'customerLogos' | 'dxfFiles'
const attachmentSlots = ['productImages', 'customerLogos', 'dxfFiles'] as const
const emptyFiles = (): Record<AssignmentFileSlot, File[]> => ({ productImages: [], customerLogos: [], dxfFiles: [] })
const emptyDraft = (): AssignmentDraft => ({ mabangOrder: '', expectedQuantity: '', salePrice: '', saleCurrency: 'USD', customerVersionFee: '', remark: '', quoteDetails: '' })

export function useProductionAssignmentDetails(detail: ProductionDetail | null, enabled: boolean) {
  const initialized = useRef<string | null>(null)
  const [values, setValues] = useState(emptyDraft)
  const [saved, setSaved] = useState('')
  const [files, setFiles] = useState(emptyFiles)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!detail || initialized.current === detail.id) return
    initialized.current = detail.id
    const next: AssignmentDraft = {
      mabangOrder: productionPayloadText(detail.payload, 'mabangOrder') || detail.mabangOrder || '',
      expectedQuantity: productionPayloadText(detail.payload, 'expectedQuantity'),
      salePrice: productionPayloadText(detail.payload, 'salePrice') || (detail.salePrice ? String(detail.salePrice.amount) : ''),
      saleCurrency: normalizeSaleCurrency(productionPayloadText(detail.payload, 'saleCurrency') || detail.salePrice?.currency),
      customerVersionFee: productionPayloadText(detail.payload, 'customerVersionFee'),
      remark: productionPayloadText(detail.payload, 'remark') || detail.remark || '',
      quoteDetails: productionPayloadText(detail.payload, 'quoteDetails') || detail.quoteDetails || '',
    }
    setValues(next); setSaved(JSON.stringify(next)); setFiles(emptyFiles()); setError('')
  }, [detail])
  const dirty = enabled && saved !== '' && (JSON.stringify(values) !== saved || attachmentSlots.some((slot) => files[slot].length > 0))
  return {
    values, files, error, dirty,
    update: (key: keyof AssignmentDraft, value: string) => { setValues((current) => ({ ...current, [key]: value })); setError('') },
    addFiles: (slot: AssignmentFileSlot, selected: File[]) => {
      const existing = detail?.[slot]?.length ?? 0
      if (existing + files[slot].length + selected.length > 10) { setError('每类附件最多 10 个。'); return }
      if (slot !== 'dxfFiles' && selected.some((file) => !file.type.startsWith('image/'))) { setError('产品图片和LOGO图只能上传图片。'); return }
      if ([...attachmentSlots.flatMap((key) => files[key]), ...selected].reduce((sum, file) => sum + file.size, 0) > PRODUCTION_IMAGE_MAX_BYTES) { setError('附件合计不能超过 1024MB。'); return }
      setFiles((current) => ({ ...current, [slot]: [...current[slot], ...selected] })); setError('')
    },
    removeFile: (slot: AssignmentFileSlot, index: number) => setFiles((current) => ({ ...current, [slot]: current[slot].filter((_, i) => i !== index) })),
    validate: () => {
      const parsed = assignmentDetailsSchema.safeParse(values)
      if (parsed.success) return true
      setError(manualProductionErrorMessages[parsed.error.issues[0]?.message] || '请检查补充资料：金额及数量须不小于 0，马帮单号最多 200 字、报价明细及生产单业务备注最多 8000 字。')
      return false
    },
    appendFiles: (body: FormData) => { for (const slot of attachmentSlots) for (const file of files[slot]) body.append(slot, file) },
    markSaved: () => { setSaved(JSON.stringify(values)); setFiles(emptyFiles()) },
  }
}
