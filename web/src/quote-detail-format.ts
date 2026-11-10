import { parseRecognitionResult } from '../../shared/recognition'
import { parseQuoteCastingWeight } from '../../shared/quote-casting-weight'

export const QUALITY_OPTIONS = ['普通品质', '高品质'] as const
export const DEFAULT_QUALITY_REQUIREMENT = '高品质' satisfies typeof QUALITY_OPTIONS[number]

function formatCell(value: unknown): string {
  if (value == null || value === '') return '—'
  if (Array.isArray(value)) return value.map((item) => formatCell(item)).filter((item) => item !== '—').join('、') || '—'
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value)
}

export function numericCastingWeight(value: unknown): string {
  if (parseQuoteCastingWeight(value) === null) return ''
  return String(value).trim().replace(/\s*(?:g|克)$/i, '')
}

export function castingWeightFieldValue(value: unknown): string {
  const raw = String(value ?? '').trim()
  if (!raw || raw === '—') return ''
  // Keep invalid source text visible for confirmation; strict pricing rejects it.
  return numericCastingWeight(value) || raw
}

function formatCastingWeight(value: unknown): string {
  return castingWeightFieldValue(value) || '—'
}

function isQualityRequirement(value: unknown): value is typeof QUALITY_OPTIONS[number] {
  return typeof value === 'string' && (QUALITY_OPTIONS as readonly string[]).includes(value)
}

export function qualityRequirementValue(value: unknown): typeof QUALITY_OPTIONS[number] {
  return isQualityRequirement(value) ? value : DEFAULT_QUALITY_REQUIREMENT
}

export function parseRecognition(raw: string | null | undefined): { spec: string; qualityRequirement: string; castingWeight: string } {
  if (!raw) return { spec: '—', qualityRequirement: DEFAULT_QUALITY_REQUIREMENT, castingWeight: '—' }
  const data = parseRecognitionResult(raw)
  return {
    spec: formatCell(data?.规格),
    qualityRequirement: qualityRequirementValue(data?.品质要求),
    castingWeight: formatCastingWeight(data?.倒模重量),
  }
}
