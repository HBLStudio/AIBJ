import { createContext, useContext, useEffect, type Dispatch, type SetStateAction } from 'react'
import { productionWorkflowReturnTargets, productionWorkflowSteps, type ProductionWorkflowReturnTarget } from '../../shared/production-workflow-steps'
import { productionPayloadText, type ProductionDetail } from './productionWorkspaceTypes'
import { productionPayloadBoolean } from '../../shared/production-payload-values'
import { productionNeedsLaborConfirmation } from '../../shared/production-labor-choice'

export type ProductionWorkflowChoices = {
  orderType?: string | null
  needsCadConfirmation?: boolean | null
  needsProductImages?: boolean | null
  needsMold?: boolean | null
  needLaborConfirmation?: boolean | null
}

export const ProductionWorkflowPreviewContext = createContext<{
  choices: ProductionWorkflowChoices | null
  setChoices: Dispatch<SetStateAction<ProductionWorkflowChoices | null>>
} | null>(null)

export function useProductionWorkflowPreview(choices: ProductionWorkflowChoices | null) {
  const setChoices = useContext(ProductionWorkflowPreviewContext)?.setChoices
  const active = choices !== null
  const { orderType, needsCadConfirmation, needsProductImages, needsMold, needLaborConfirmation } = choices ?? {}
  useEffect(() => {
    if (!setChoices) return
    setChoices(active ? { orderType, needsCadConfirmation, needsProductImages, needsMold, needLaborConfirmation } : null)
    return () => setChoices(null)
  }, [setChoices, active, orderType, needsCadConfirmation, needsProductImages, needsMold, needLaborConfirmation])
}

function productionDetailWorkflowOptions(detail: ProductionDetail, choices: ProductionWorkflowChoices | null = null) {
  const payload = detail.payload && typeof detail.payload === 'object' && !Array.isArray(detail.payload)
    ? detail.payload as Record<string, unknown> : {}
  return {
    createMethod: detail.createMethod,
    workflowEntry: productionPayloadText(detail.payload, 'workflowEntry'),
    hasCadImages: Boolean(detail.cadImages?.length),
    cadResult: detail.cadResult,
    sampleResult: detail.sampleResult,
    remakeResult: detail.remakeResult,
    workflowEvents: detail.workflowEvents,
    sourceSkipLaborConfirmation: detail.sourceSkipLaborConfirmation,
    sourceNeedsProductImages: detail.sourceNeedsProductImages,
    laborStatus: detail.laborStatus,
    needsMold: choices?.needsMold !== undefined ? choices.needsMold : productionPayloadBoolean(payload, 'needsMold') === true,
    needsCadConfirmation: choices?.needsCadConfirmation !== undefined ? choices.needsCadConfirmation : productionPayloadBoolean(payload, 'needsCadConfirmation') !== false,
    needsProductImages: choices?.needsProductImages !== undefined ? choices.needsProductImages : productionPayloadBoolean(payload, 'needsProductImages') !== false,
    skipLaborConfirmation: choices?.needLaborConfirmation != null ? !choices.needLaborConfirmation : !productionNeedsLaborConfirmation(payload),
  }
}

export function productionDetailWorkflowSteps(detail: ProductionDetail, choices: ProductionWorkflowChoices | null = null) {
  return productionWorkflowSteps(detail.status, choices?.orderType !== undefined ? choices.orderType : detail.orderType, productionDetailWorkflowOptions(detail, choices))
}

export function productionDetailWorkflowReturnTargets(detail: ProductionDetail): ProductionWorkflowReturnTarget[] {
  return productionWorkflowReturnTargets(detail.status, detail.orderType, productionDetailWorkflowOptions(detail))
}
