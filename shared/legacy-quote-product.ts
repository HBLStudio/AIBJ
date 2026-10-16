import {
  isAllowedQuoteMaterial,
  isAllowedQuoteStyle,
  normalizeMaterial,
  normalizeStyle,
} from './quote-product-options.js'

function asText(value: unknown): string {
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  if (Array.isArray(value)) return value.map(asText).filter(Boolean).join('、')
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>
    return asText(record.text ?? record.name ?? record.value)
  }
  return ''
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
}

function labeledValues(text: string, labels: readonly string[]): string[] {
  if (!text) return []
  const found: string[] = []
  for (const label of labels) {
    const pattern = new RegExp(`${label}[：:]\\s*([^\\n]+)`, 'g')
    for (const match of text.matchAll(pattern)) {
      const value = match[1]?.trim()
      if (value) found.push(value)
    }
  }
  return found
}

export function normalizeLegacyImportMaterial(value: unknown): string {
  const text = asText(value)
  if (!text) return ''
  const direct = normalizeMaterial(text)
  if (direct) return direct
  const compact = text.replace(/\s+/g, '')
  if (/^(?:S)?925(?:纯)?银$/i.test(compact)) return 'S925'
  if (/^(?:黄铜|紫铜|青铜)$/.test(compact)) return '铜'
  if (/(?:316|304)?不锈钢/.test(compact)) return '不锈钢'
  if (/^(?:316|304)$/.test(compact)) return '不锈钢'
  const first = text.split(/[\s+＋,，、;；/|]+/).find(Boolean) ?? ''
  if (first && first !== text) return normalizeLegacyImportMaterial(first)
  return ''
}

function firstAllowedMaterial(values: unknown[]): string {
  for (const value of values) {
    const mapped = normalizeLegacyImportMaterial(value)
    if (isAllowedQuoteMaterial(mapped)) return mapped
  }
  return ''
}

function firstAllowedStyle(values: unknown[]): string {
  for (const value of values) {
    const mapped = normalizeStyle(value)
    if (isAllowedQuoteStyle(mapped)) return mapped
  }
  return ''
}

function materialFromFreeText(text: string): string {
  if (!text) return ''
  if (/(?:316|304)?不锈钢/.test(text)) return '不锈钢'
  if (/(?:S)?925\s*(?:纯)?银/i.test(text) || /\bS925\b/i.test(text)) return 'S925'
  if (/黄铜/.test(text)) return '铜'
  return ''
}

const STYLE_PARAM_HINTS: Array<{ style: string; keys: readonly string[] }> = [
  { style: '套链（链条+吊坠）', keys: ['套链链条参数'] },
  { style: '耳钉', keys: ['单只耳钉面部尺寸', '耳针部件参数'] },
  { style: '耳圈', keys: ['单只耳圈整体尺寸'] },
  { style: '戒指', keys: ['戒指整体尺寸'] },
  { style: '手链（链条+吊坠）', keys: ['手链整体基础参数'] },
  { style: '石位链-项链', keys: ['链身整体尺寸'] },
  { style: '素链-项链', keys: ['项链整体尺寸'] },
  { style: '素链-手链', keys: ['手链整体尺寸'] },
  { style: '吊坠', keys: ['吊坠整体尺寸'] },
]

export function styleFromRecognitionParams(recognition: Record<string, unknown>): string {
  const params = asRecord(recognition.产品参数)
  if (!params) return firstAllowedStyle([recognition.款式])
  const fromField = firstAllowedStyle([params.款式, recognition.款式])
  if (fromField) return fromField
  const keys = new Set(Object.keys(params))
  for (const hint of STYLE_PARAM_HINTS) {
    if (hint.keys.some((key) => keys.has(key))) return hint.style
  }
  return ''
}

export function extractLegacyMaterialStyle(input: {
  recognition: Record<string, unknown>
  description: string
  columnMaterial: string
  columnStyle: string
}) {
  const params = asRecord(input.recognition.产品参数) ?? {}
  const description = input.description.trim()
  const material = firstAllowedMaterial([
    input.recognition.材质,
    input.recognition.金属材质,
    input.recognition.主体材质,
    params.材质,
    ...labeledValues(description, ['材质']),
    materialFromFreeText(asText(params.材质密度基准)),
    materialFromFreeText(description),
    input.columnMaterial,
  ])
  const style = firstAllowedStyle([
    styleFromRecognitionParams(input.recognition),
    ...labeledValues(description, ['款式', '品类']),
    input.columnStyle,
  ])
  return { material, style }
}
