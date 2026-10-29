import { normalizeStoredMaterial } from './quote-product-options.js'

const GOLD_VALUE_RULES = {
  '9K': { fineness: 0.39, loss: 1.11 },
  '10K': { fineness: 0.43, loss: 1.11 },
  '14K': { fineness: 0.59, loss: 1.11 },
  '18K': { fineness: 0.755, loss: 1.11 },
  '24K': { fineness: 1, loss: 1.08 },
  PT950: { fineness: 1, loss: 1.2 },
  PT900: { fineness: 1, loss: 1.2 },
} as const

export function isSilverMaterial(material: string) {
  return /^(S925|银)$/.test(normalizeStoredMaterial(material))
}

export function isGoldMaterial(material: string) {
  return Object.hasOwn(GOLD_VALUE_RULES, normalizeStoredMaterial(material))
}

export function getGoldValueRule(material: string) {
  const value = normalizeStoredMaterial(material)
  return Object.hasOwn(GOLD_VALUE_RULES, value) ? GOLD_VALUE_RULES[value as keyof typeof GOLD_VALUE_RULES] : undefined
}
