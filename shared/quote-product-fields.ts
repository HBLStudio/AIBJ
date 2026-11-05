import { parseRecognitionResult } from './recognition.js'

export function quoteProductFieldValue(fields: Record<string, unknown>, key: '规格' | '品质要求'): unknown {
  if (Object.hasOwn(fields, key)) return fields[key]
  return parseRecognitionResult(fields.识别结果)?.[key]
}
