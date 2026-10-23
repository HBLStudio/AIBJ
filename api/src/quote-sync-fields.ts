import { parseRecognitionResult } from '../../shared/recognition.js'
import { quoteFieldText } from './quote-sync-utils.js'

export function quoteSyncCastingWeight(fields: Record<string, unknown>) {
  const recognition = parseRecognitionResult(fields.识别结果) ?? {}
  const raw = quoteFieldText(fields.倒模重量) || quoteFieldText(recognition.倒模重量)
  const match = raw.match(/^((?:\d+(?:\.\d*)?|\.\d+))\s*(?:g|克)?$/i)
  return match && Number.isFinite(Number(match[1])) ? String(Number(match[1])) : null
}

export function quoteSyncFields(target: Record<string, unknown>, source: Record<string, unknown>): Record<string, unknown> {
  const weight = quoteSyncCastingWeight(source)
  if (weight === null) return { ...target }
  return {
    ...target,
    倒模重量: weight,
    识别结果: JSON.stringify({ ...(parseRecognitionResult(target.识别结果) ?? {}), 倒模重量: weight }),
  }
}
