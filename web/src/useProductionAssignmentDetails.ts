import { useEffect, useRef, useState } from 'react'
import { normalizeSaleCurrency } from '../../shared/currencies'
import { assignmentDetailsSchema } from '../../shared/production-assignment-details'
import { manualProductionErrorMessages } from '../../shared/manual-production-order-errors'
import { productionPayloadText, type ProductionDetail } from './productionWorkspaceTypes'

export type AssignmentDraft = { mabangOrder: string; expectedQuantity: string; salePrice: string; saleCurrency: string; customerVersionFee: string; remark: string }
export type AssignmentFileSlot = 'customerLogos' | 'dxfFiles'
const emptyDraft = (): AssignmentDraft => ({ mabangOrder: '', expectedQuantity: '', salePrice: '', saleCurrency: 'USD', customerVersionFee: '', remark: '' })

export function useProductionAssignmentDetails(detail: ProductionDetail | null, enabled: boolean) {
  const initialized = useRef<string | null>(null)
  const [values, setValues] = useState(emptyDraft)
  const [saved, setSaved] = useState('')
  const [files, setFiles] = useState<Record<AssignmentFileSlot, File[]>>({ customerLogos: [], dxfFiles: [] })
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
    }
    setValues(next); setSaved(JSON.stringify(next)); setFiles({ customerLogos: [], dxfFiles: [] }); setError('')
  }, [detail])
  const dirty = enabled && saved !== '' && (JSON.stringify(values) !== saved || files.customerLogos.length > 0 || files.dxfFiles.length > 0)
  return {
    values, files, error, dirty,
    update: (key: keyof AssignmentDraft, value: string) => { setValues((current) => ({ ...current, [key]: value })); setError('') },
    addFiles: (slot: AssignmentFileSlot, selected: File[]) => {
      const existing = detail?.[slot]?.length ?? 0
      if (existing + files[slot].length + selected.length > 10) { setError('每类附件最多 10 个。'); return }
      if (selected.some((file) => slot === 'customerLogos' ? !file.type.startsWith('image/') : !file.name.toLowerCase().endsWith('.dxf'))) { setError(slot === 'customerLogos' ? '客户 Logo 只能上传图片。' : '请上传 .dxf 文件。'); return }
      if ([...files.customerLogos, ...files.dxfFiles, ...selected].reduce((sum, file) => sum + file.size, 0) > 16 * 1024 * 1024) { setError('附件合计不能超过 16MB。'); return }
      setFiles((current) => ({ ...current, [slot]: [...current[slot], ...selected] })); setError('')
    },
    removeFile: (slot: AssignmentFileSlot, index: number) => setFiles((current) => ({ ...current, [slot]: current[slot].filter((_, i) => i !== index) })),
    validate: () => {
      const parsed = assignmentDetailsSchema.safeParse(values)
      if (parsed.success) return true
      setError(manualProductionErrorMessages[parsed.error.issues[0]?.message] || '请检查补充资料：金额及数量须不小于 0，马帮订单最多 200 字、备注最多 8000 字。')
      return false
    },
    appendFiles: (body: FormData) => { for (const slot of ['customerLogos', 'dxfFiles'] as const) for (const file of files[slot]) body.append(slot, file) },
    markSaved: () => { setSaved(JSON.stringify(values)); setFiles({ customerLogos: [], dxfFiles: [] }) },
  }
}
