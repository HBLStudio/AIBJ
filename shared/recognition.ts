const MAX_RECOGNITION_JSON_CHARS = 200_000
const MAX_RECOGNITION_KEYS = 100
const MAX_RECOGNITION_KEY_LENGTH = 200
const MAX_RECOGNITION_DEPTH = 12
const MAX_RECOGNITION_CHILDREN = 100

function isBoundedValue(value: unknown, depth: number, budget: { chars: number }): boolean {
  if (depth > MAX_RECOGNITION_DEPTH) return false
  if (typeof value === 'string') {
    budget.chars += value.length
    return budget.chars <= MAX_RECOGNITION_JSON_CHARS
  }
  if (value == null || typeof value === 'number' || typeof value === 'boolean') return true
  if (Array.isArray(value)) {
    return value.length <= MAX_RECOGNITION_CHILDREN && value.every((item) => isBoundedValue(item, depth + 1, budget))
  }
  if (typeof value !== 'object') return false
  const entries = Object.entries(value)
  if (entries.length > MAX_RECOGNITION_CHILDREN) return false
  return entries.every(([key, child]) => {
    budget.chars += key.length
    return key.length <= MAX_RECOGNITION_KEY_LENGTH
      && budget.chars <= MAX_RECOGNITION_JSON_CHARS
      && isBoundedValue(child, depth + 1, budget)
  })
}

export function parseRecognitionResult(value: unknown): Record<string, unknown> | null {
  if (value == null || value === '') return {};
  if (typeof value === 'string' && value.length > MAX_RECOGNITION_JSON_CHARS) return null;
  const parsed = typeof value === 'string'
    ? (() => {
      try { return JSON.parse(value) as unknown; } catch { return null; }
    })()
    : value;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const keys = Object.keys(parsed);
  return keys.length <= MAX_RECOGNITION_KEYS
    && keys.every((key) => key.length <= MAX_RECOGNITION_KEY_LENGTH)
    && isBoundedValue(parsed, 0, { chars: 0 })
    ? parsed as Record<string, unknown>
    : null;
}
