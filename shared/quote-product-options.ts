export const MATERIAL_OPTIONS = ['S925', '9K', '10K', '14K', '18K', '24K', 'PT950', 'PT900', '铜', '不锈钢', '合金', '裸石/珍珠/其他'] as const

export const STYLE_OPTIONS = [
  '套链（链条+吊坠）',
  '素链-项链',
  '素链-手链',
  '戒指',
  '耳圈',
  '耳钉',
  '手镯',
  '手链（链条+吊坠）',
  '吊坠',
  '定制配件',
  '配件',
  '石位链-手链',
  '石位链-项链',
  '耳夹',
  '项圈',
  '发夹',
  '脚链（链条+吊坠）',
  '素链-脚链',
  '裸石/珍珠/其他',
] as const

export type QuoteMaterialOption = (typeof MATERIAL_OPTIONS)[number]
export type QuoteStyleOption = (typeof STYLE_OPTIONS)[number]

const MATERIAL_OPTION_SET = new Set<string>(MATERIAL_OPTIONS)
const STYLE_OPTION_SET = new Set<string>(STYLE_OPTIONS)

export function isAllowedQuoteMaterial(value: string): value is QuoteMaterialOption {
  return MATERIAL_OPTION_SET.has(value)
}

export function isAllowedQuoteStyle(value: string): value is QuoteStyleOption {
  return STYLE_OPTION_SET.has(value)
}

export function normalizeMaterial(value: unknown) {
  const text = String(value ?? '').trim()
  if (isAllowedQuoteMaterial(text)) return text
  const stripped = text.replace(/(银|金)$/, '')
  return isAllowedQuoteMaterial(stripped) ? stripped : ''
}

export function normalizeStyle(value: unknown) {
  const text = String(value ?? '').trim()
  return isAllowedQuoteStyle(text) ? text : ''
}

export const STORED_STEEL_MATERIAL_PATTERN = '^(SUS)?(304|316)?不锈钢(304|316)?$'
const storedSteelMaterialPattern = new RegExp(STORED_STEEL_MATERIAL_PATTERN, 'i')

/** Normalize known historical names for reads and rules; retain unknown values. */
export function normalizeStoredMaterial(value: string | null | undefined): string {
  const text = String(value ?? '').trim()
  const canonical = normalizeMaterial(text)
  if (canonical) return canonical
  return storedSteelMaterialPattern.test(text.replace(/\s+/g, '')) ? '不锈钢' : text
}
