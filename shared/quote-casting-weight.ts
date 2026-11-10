import { parseRecognitionResult } from './recognition.js'
import { hasCastingWeight } from './casting-rules.js'

export type QuoteCastingWeightState = 'none' | 'top_only' | 'recognition_only' | 'consistent' | 'conflict' | 'invalid'

function empty(value: unknown) {
  return value == null || (typeof value === 'string' && !value.trim())
}

export function parseQuoteCastingWeight(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) && value >= 0 ? value : null
  if (typeof value !== 'string') return null
  const match = value.trim().match(/^(\d+(?:\.\d*)?|\.\d+)\s*(?:g|克)?$/i)
  if (!match) return null
  const weight = Number(match[1])
  return Number.isFinite(weight) ? weight : null
}

export function inspectQuoteCastingWeight(fields: Record<string, unknown>) {
  const recognition = empty(fields.识别结果) ? {} : parseRecognitionResult(fields.识别结果)
  const top = parseQuoteCastingWeight(fields.倒模重量)
  const recognized = parseQuoteCastingWeight(recognition?.倒模重量)
  const invalid = recognition === null
    || (!empty(fields.倒模重量) && top === null)
    || (!empty(recognition?.倒模重量) && recognized === null)
  const state: QuoteCastingWeightState = invalid ? 'invalid'
    : top !== null && recognized !== null ? (top === recognized ? 'consistent' : 'conflict')
      : top !== null ? 'top_only'
        : recognized !== null ? 'recognition_only' : 'none'
  return { state, top, recognized, recognition }
}

export function quoteCastingWeightValue(fields: Record<string, unknown>): unknown {
  if (Object.hasOwn(fields, '倒模重量')) return fields.倒模重量
  return inspectQuoteCastingWeight(fields).recognition?.倒模重量
}

export function readQuoteCastingWeight(fields: Record<string, unknown>): number | null {
  return parseQuoteCastingWeight(quoteCastingWeightValue(fields))
}

export function validateQuoteCastingWeight(material: string, fields: Record<string, unknown>) {
  if (!hasCastingWeight(material, String(fields.款式 ?? ''))) return null
  const value = quoteCastingWeightValue(fields)
  return !empty(value) && parseQuoteCastingWeight(value) === null ? 'quote_casting_weight_invalid' as const : null
}

export function setQuoteCastingWeight(fields: Record<string, unknown>, value: string): void {
  const weight = value.trim()
  if (weight && parseQuoteCastingWeight(weight) === null) throw new Error('quote_casting_weight_invalid')
  fields.倒模重量 = weight
}
