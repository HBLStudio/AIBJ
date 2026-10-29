import { payloadFieldText } from './new-quote-fields.js'
import { normalizeMaterial } from '../../shared/quote-product-options.js'

function firstText(...values: unknown[]) {
  for (const value of values) {
    const text = typeof value === 'string' ? value.trim() : payloadFieldText(value)
    if (text) return text.slice(0, 100)
  }
  return ''
}

export function laborRelatedCalculationFields(related: { calculation_inputs?: unknown } | null | undefined) {
  const calculation = related?.calculation_inputs && typeof related.calculation_inputs === 'object'
    ? related.calculation_inputs as { inputs?: { fields?: Record<string, unknown> } }
    : null
  return calculation?.inputs?.fields && typeof calculation.inputs.fields === 'object'
    ? calculation.inputs.fields as Record<string, unknown>
    : {}
}

export function laborWorkingMaterialStyle(input: {
  previewMaterial?: string | null
  previewStyle?: string | null
  relatedFields?: Record<string, unknown>
  calculationFields?: Record<string, unknown>
  payloadFields?: Record<string, unknown>
}) {
  const material = firstText(input.previewMaterial, input.payloadFields?.材质, input.relatedFields?.材质, input.calculationFields?.材质)
  return {
    material: normalizeMaterial(material) || material,
    style: firstText(input.previewStyle, input.payloadFields?.款式, input.relatedFields?.款式, input.calculationFields?.款式),
  }
}
