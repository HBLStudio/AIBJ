import type { Dispatch, SetStateAction } from 'react'
import type { KGoldPlainChainSnapshot } from '../../shared/k-gold-plain-chain'
import { parseQuoteCastingWeight } from '../../shared/quote-casting-weight'
import type { ProductDraft } from './QuoteProductInfo'
import { ApiError, requestJson, requestJsonWithIdempotency } from './apiClient'
import { combinedSaveError, readableApiError } from './errorMessages'
import { castingWeightFieldValue, parseRecognition, qualityRequirementValue } from './quote-detail-format'
import { quoteProductSaveReloadsPricing } from './quoteAutoSave'
import type { QuoteRow, QuoteSyncPreview } from './quoteTypes'
import { withWorkspaceRecordScope } from './workspaceRecordScope'

export type QuoteDetailSaveState = { canSave: boolean; saving: boolean; save: () => Promise<boolean>; changeSeq?: number; dirtyLabels?: string[]; validate?: () => string | null; loadError?: string | null }
type Setter<T> = Dispatch<SetStateAction<T>>
type SaveContext = {
  scope?: string
  globalSaving: boolean
  globalCanSave: boolean
  setGlobalSaving: Setter<boolean>
  productDirty: boolean
  catalogDirty: boolean
  changedProductFields: Record<string, string>
  catalogPick: KGoldPlainChainSnapshot | null
  syncDraftId: string | null
  titleId: string
  setSyncDraftId: Setter<string | null>
  setSyncPreview: Setter<QuoteSyncPreview | null>
  setPricingRefreshKey: Setter<number>
  setQuote: Setter<QuoteRow | null>
  setPersistedMaterialStyle: Setter<{ material: string; style: string }>
  productDraft: ProductDraft
  pricingSave: QuoteDetailSaveState | null
  detailSave: QuoteDetailSaveState | null
  saveProductFields: (fields: Record<string, string>) => Promise<void>
  setCatalogPick: Setter<KGoldPlainChainSnapshot | null>
  setOperationRecordsRefreshKey: Setter<number>
}

export async function saveQuoteDetailChanges({ scope, globalSaving, globalCanSave, setGlobalSaving, productDirty, catalogDirty, changedProductFields, catalogPick, syncDraftId, titleId, setSyncDraftId, setSyncPreview, setPricingRefreshKey, setQuote, setPersistedMaterialStyle, productDraft, pricingSave, detailSave, saveProductFields, setCatalogPick, setOperationRecordsRefreshKey }: SaveContext) {
    if (globalSaving) return false
    if (!globalCanSave) return true
    setGlobalSaving(true)
    let saved = true
    let savedAny = false
    let lastError: unknown = null
    let syncRefreshWarning: string | null = null
    let pendingProductDirty = productDirty || catalogDirty
    let pendingProductFields: Record<string, string> = {
      ...changedProductFields,
      ...(catalogPick ? { kGoldPlainChainBusinessId: catalogPick.businessId } : {}),
    }
    const rememberFailure = (reason: unknown, fallback: string) => {
      saved = false
      lastError ??= reason instanceof Error ? reason : new Error(fallback)
    }
    try {
      if (!syncDraftId && detailSave?.canSave && detailSave.validate) {
        const validationError = detailSave.validate()
        if (validationError) throw new ApiError(validationError, 400, validationError, null)
      }
      // Pricing and sync validate persisted weight, so first commit an explicit
      // correction. Do not reload pricing here: its pending gold price must survive.
      const correctedWeight = pendingProductFields.castingWeight
      if (pendingProductDirty && correctedWeight !== undefined
        && (correctedWeight.trim() === '' || parseQuoteCastingWeight(correctedWeight) !== null)
        && (pricingSave?.canSave || syncDraftId)) {
        await saveProductFields({ castingWeight: correctedWeight })
        savedAny = true
        delete pendingProductFields.castingWeight
        pendingProductDirty = Object.keys(pendingProductFields).length > 0
      }
      // Sync, product and detail writes validate the complete calculation against
      // persisted inputs. Stop here on failure so a sync refresh cannot lose edits.
      if (pricingSave?.canSave) {
        try {
          if (!await pricingSave.save()) throw new Error('保存报价输入失败，请稍后重试')
        } catch (reason) {
          throw combinedSaveError(savedAny, reason, '保存报价输入失败，请稍后重试')
        }
        savedAny = true
      }
      if (syncDraftId) {
        try {
          await requestJsonWithIdempotency(withWorkspaceRecordScope(`/api/quotes/${encodeURIComponent(titleId)}/sync-drafts/apply`, scope), {
            method: 'POST', headers: { 'content-type': 'application/json', 'Idempotency-Key': syncDraftId }, body: JSON.stringify({ draftId: syncDraftId }),
          })
        } catch (reason) {
          throw combinedSaveError(savedAny, reason, '同步报价保存失败，请重试')
        }
        savedAny = true
        setSyncDraftId(null)
        setSyncPreview(null)
        setPricingRefreshKey((current) => current + 1)
        try {
          const refreshedQuote = await requestJson<QuoteRow>(`/api/quotes/${encodeURIComponent(titleId)}`)
          setQuote(refreshedQuote)
          setPersistedMaterialStyle({ material: refreshedQuote.material ?? '', style: refreshedQuote.style ?? '' })
          const refreshedRecognition = parseRecognition(refreshedQuote.recognitionResult)
          const refreshedProductFields: ProductDraft = {
            material: refreshedQuote.material ?? '',
            style: refreshedQuote.style ?? '',
            specification: refreshedQuote.specification ?? (refreshedRecognition.spec === '—' ? '' : refreshedRecognition.spec),
            qualityRequirement: refreshedQuote.qualityRequirement === undefined ? refreshedRecognition.qualityRequirement : qualityRequirementValue(refreshedQuote.qualityRequirement),
            castingWeight: castingWeightFieldValue(refreshedQuote.castingWeight ?? refreshedRecognition.castingWeight),
            customer: refreshedQuote.customer === '未填写' ? '' : refreshedQuote.customer ?? '',
            sku: refreshedQuote.sku ?? '',
            description: refreshedQuote.description ?? '',
          }
          pendingProductFields = {
            ...Object.fromEntries(Object.entries(productDraft).filter(([key, value]) => {
              return value !== refreshedProductFields[key as keyof ProductDraft]
            })) as Record<string, string>,
            ...(catalogPick ? { kGoldPlainChainBusinessId: catalogPick.businessId } : {}),
          }
          pendingProductDirty = Object.keys(pendingProductFields).length > 0
        } catch (refreshReason) {
          pendingProductDirty = false
          pendingProductFields = {}
          syncRefreshWarning = `同步内容已保存，但报价详情刷新失败：${readableApiError(refreshReason, '请刷新页面确认最新数据')}`
        }
      }
      if (pendingProductDirty) {
        if ('description' in pendingProductFields && !pendingProductFields.description.trim()) {
          rememberFailure(new Error('产品描述不能为空'), '产品描述不能为空')
        } else {
          try {
            await saveProductFields(pendingProductFields)
            setCatalogPick(null)
            if (quoteProductSaveReloadsPricing(pendingProductFields)) setPricingRefreshKey((current) => current + 1)
            savedAny = true
          } catch (reason) {
            rememberFailure(reason, '保存报价字段失败')
          }
        }
      }
      if (detailSave?.canSave) {
        try {
          const detailSaved = await detailSave.save()
          if (detailSaved) savedAny = true
          else rememberFailure(new Error('明细保存失败，请稍后重试。'), '明细保存失败，请稍后重试。')
        } catch (reason) {
          rememberFailure(reason, '明细保存失败，请稍后重试。')
        }
      }
      if (!saved) throw combinedSaveError(savedAny, lastError, '报价保存失败，请检查后重试')
      if (syncRefreshWarning) throw new Error(syncRefreshWarning)
      return saved
    } finally {
      if (savedAny) setOperationRecordsRefreshKey((current) => current + 1)
      setGlobalSaving(false)
    }
  }
