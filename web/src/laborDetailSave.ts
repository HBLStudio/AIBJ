import { ApiError } from './apiClient'
import { combinedSaveError } from './errorMessages'
import { laborDraftChanges } from './laborDetailDraft'
import { isNonnegativeDecimal } from './decimalValidation'

export type LaborDetailSaveState = {
  canSave: boolean
  saving: boolean
  save: () => Promise<boolean>
  changeSeq?: number
  dirtyLabels?: string[]
  validate?: () => string | null
  loadError?: string | null
}

export type InFlightLaborSave = {
  promise: Promise<string>
  savedDetailSeq?: number | null
}

export type SaveLaborDetailContext = {
  recordId: string
  getDraft: () => Record<string, string>
  originalDraftRef: { current: Record<string, string> }
  requirementsOnly: boolean
  allowedFields?: readonly string[]
  allowDetailSave?: boolean
  canSaveFields: boolean
  getDetailSave: () => LaborDetailSaveState | null
  saveFields: (recordId: string, fields: Record<string, string>) => Promise<void>
  applySavedFields: (fields: Record<string, string>) => void
  onOperationRecordsRefresh: () => void
  setLaborSaving: (saving: boolean) => void
  inFlightRef: { current: InFlightLaborSave | null }
  waitForInFlight?: boolean
}

export function mergeSavedLaborDraft(
  original: Record<string, string>,
  savedFields: Record<string, string>,
): Record<string, string> {
  if (!Object.keys(savedFields).length) return original
  return { ...original, ...savedFields }
}

export async function saveLaborDetailChanges({
  recordId,
  getDraft,
  originalDraftRef,
  requirementsOnly,
  allowedFields,
  allowDetailSave,
  canSaveFields,
  getDetailSave,
  saveFields,
  applySavedFields,
  onOperationRecordsRefresh,
  setLaborSaving,
  inFlightRef,
  waitForInFlight = false,
}: SaveLaborDetailContext): Promise<string | false> {
  let waitedSavedDetailSeq: number | null | undefined = undefined
  if (inFlightRef.current) {
    if (!waitForInFlight) return false
    const active = inFlightRef.current
    await active.promise
    waitedSavedDetailSeq = active.savedDetailSeq
  }

  const entry: InFlightLaborSave = { promise: Promise.resolve(recordId), savedDetailSeq: null }
  const run = async (): Promise<string> => {
    setLaborSaving(true)
    let savedAny = false
    try {
      const currentDraft = getDraft()
      const detailSave = getDetailSave()
      const canSaveDetails = allowDetailSave ?? !requirementsOnly
      const detailAlreadySavedByWaited = waitedSavedDetailSeq !== undefined
        && waitedSavedDetailSeq !== null
        && (detailSave?.changeSeq ?? 0) === waitedSavedDetailSeq
      const needsDetailSave = canSaveDetails && Boolean(detailSave?.canSave) && !detailAlreadySavedByWaited

      if (canSaveDetails && detailSave?.loadError) {
        throw new Error('工费明细尚未加载成功，请先点击「重试加载」后再保存。')
      }
      if (needsDetailSave && detailSave?.validate) {
        const validationError = detailSave.validate()
        if (validationError) throw new ApiError(validationError, 400, validationError, null)
      }

      const fields = laborDraftChanges(currentDraft, originalDraftRef.current, requirementsOnly, allowedFields)
      for (const [field, code] of Object.entries({ 最终价格: 'labor_final_price_invalid', 最终版费: 'labor_final_plate_fee_invalid', 样品费: 'labor_sample_fee_invalid' })) {
        const value = fields[field]?.trim()
        if (value && !isNonnegativeDecimal(value)) throw new ApiError(code, 400, code, null)
      }
      if (Object.prototype.hasOwnProperty.call(fields, 'SKU')) {
        const sku = fields.SKU.trim()
        if (!sku) throw new ApiError('labor_sku_required', 400, 'labor_sku_required', null)
        if (sku.length > 200) throw new ApiError('labor_sku_invalid', 400, 'labor_sku_invalid', null)
        fields.SKU = sku
      }
      if (Object.keys(fields).length && canSaveFields) {
        await saveFields(recordId, fields)
        originalDraftRef.current = mergeSavedLaborDraft(originalDraftRef.current, fields)
        applySavedFields(fields)
        savedAny = true
      }

      if (needsDetailSave && detailSave) {
        const detailSeq = detailSave.changeSeq ?? 0
        try {
          const detailSaved = await detailSave.save()
          if (!detailSaved) throw new Error('工费明细保存失败，请稍后重试')
        } catch (reason) {
          throw combinedSaveError(savedAny, reason, '工费明细保存失败，请稍后重试')
        }
        entry.savedDetailSeq = detailSeq
        savedAny = true
        const latestDraft = getDraft()
        if (latestDraft.半成品重量 !== undefined) {
          const derived = { 半成品重量: latestDraft.半成品重量 }
          originalDraftRef.current = mergeSavedLaborDraft(originalDraftRef.current, derived)
          applySavedFields(derived)
        }
      }

      return recordId
    } finally {
      if (savedAny) onOperationRecordsRefresh()
      setLaborSaving(false)
    }
  }

  entry.promise = run()
  inFlightRef.current = entry
  try {
    return await entry.promise
  } finally {
    if (inFlightRef.current === entry) inFlightRef.current = null
  }
}
