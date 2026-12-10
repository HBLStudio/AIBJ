import { useEffect, useRef } from 'react'

export const DETAIL_AUTO_SAVE_DELAY_MS = 800
export const QUOTE_AUTO_SAVE_DELAY_MS = DETAIL_AUTO_SAVE_DELAY_MS

export type DetailAutoSaveGate = {
  enabled: boolean
  canSave: boolean
  saving: boolean
  hasSyncDraft: boolean
  blocked?: boolean
}

export type QuoteAutoSaveGate = DetailAutoSaveGate & {
  emptyDescription: boolean
}

export function shouldScheduleDetailAutoSave(gate: DetailAutoSaveGate) {
  return gate.enabled && gate.canSave && !gate.saving && !gate.hasSyncDraft && !gate.blocked
}

export function shouldScheduleQuoteAutoSave(gate: QuoteAutoSaveGate) {
  return shouldScheduleDetailAutoSave({ ...gate, blocked: gate.emptyDescription })
}

export function quoteAutoSaveKey(parts: {
  productDraft: {
    material: string
    style: string
    specification: string
    qualityRequirement: string
    castingWeight: string
    customer: string
    sku: string
    description: string
  }
  catalogBusinessId: string | null
  detailCanSave: boolean
  detailChangeSeq: number
  pricingCanSave: boolean
  pricingChangeSeq: number
}) {
  return [
    parts.productDraft.material,
    parts.productDraft.style,
    parts.productDraft.specification,
    parts.productDraft.qualityRequirement,
    parts.productDraft.castingWeight,
    parts.productDraft.customer,
    parts.productDraft.sku,
    parts.productDraft.description,
    parts.catalogBusinessId ?? '',
    parts.detailCanSave ? String(parts.detailChangeSeq) : '0',
    parts.pricingCanSave ? String(parts.pricingChangeSeq) : '0',
  ].join('\0')
}

export function quoteProductSaveReloadsPricing(fields: Record<string, string>) {
  return 'material' in fields || 'style' in fields || 'kGoldPlainChainBusinessId' in fields
}

export function laborAutoSaveFieldsDirty(draft: Record<string, string>, original: Record<string, string>, saveFields: readonly string[]) {
  return saveFields.some((key) => {
    if (key === '半成品重量') return false
    if (key === '银价' && draft.银价来源 !== 'manual') return false
    if (key === 'SKU') return (draft[key] ?? '').trim() !== (original[key] ?? '').trim()
    return (draft[key] ?? '') !== (original[key] ?? '')
  })
}

export function useDetailAutoSave(options: {
  enabled: boolean
  canSave: boolean
  saving: boolean
  hasSyncDraft?: boolean
  blocked?: boolean
  saveKey: string
  save: () => Promise<boolean | void>
  onError: (reason: unknown) => void
}) {
  const saveRef = useRef(options.save)
  const savingRef = useRef(options.saving)
  const onErrorRef = useRef(options.onError)
  saveRef.current = options.save
  savingRef.current = options.saving
  onErrorRef.current = options.onError
  const attemptedKeyRef = useRef<string | null>(null)

  useEffect(() => {
    if (!shouldScheduleDetailAutoSave({
      enabled: options.enabled,
      canSave: options.canSave,
      saving: options.saving,
      hasSyncDraft: Boolean(options.hasSyncDraft),
      blocked: options.blocked,
    })) return
    const key = options.saveKey
    if (attemptedKeyRef.current === key) return
    const timer = window.setTimeout(() => {
      if (savingRef.current) return
      if (attemptedKeyRef.current === key) return
      attemptedKeyRef.current = key
      void Promise.resolve(saveRef.current()).catch((reason) => {
        onErrorRef.current(reason)
      })
    }, DETAIL_AUTO_SAVE_DELAY_MS)
    return () => window.clearTimeout(timer)
  }, [options.blocked, options.canSave, options.enabled, options.hasSyncDraft, options.saveKey, options.saving])
}

export function useQuoteAutoSave(options: {
  enabled: boolean
  canSave: boolean
  saving: boolean
  hasSyncDraft: boolean
  emptyDescription: boolean
  saveKey: string
  save: () => Promise<boolean>
  onError: (reason: unknown) => void
}) {
  useDetailAutoSave({
    ...options,
    blocked: options.emptyDescription,
  })
}
