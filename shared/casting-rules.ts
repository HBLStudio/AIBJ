const GOLD_MATERIALS = new Set(['9K', '10K', '14K', '18K', '24K', 'PT950', 'PT900', '金'])

export function isCastingFeeGoldMaterial(material: string | null | undefined) {
  return GOLD_MATERIALS.has(String(material ?? '').trim())
}

export function hasCastingWeight(material: string | null | undefined, style: string | null | undefined) {
  const materialValue = String(material ?? '').trim()
  const styleValue = String(style ?? '').trim()
  return GOLD_MATERIALS.has(materialValue) || (
    materialValue !== '不锈钢'
      && styleValue !== '素链-手链'
      && styleValue !== '素链-项链'
  )
}

export function hasCastingFee(material: string | null | undefined, style: string | null | undefined) {
  return hasCastingWeight(material, style) && !isCastingFeeGoldMaterial(material)
}
