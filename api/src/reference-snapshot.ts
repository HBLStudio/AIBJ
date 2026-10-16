const MAX_SNAPSHOT_FIELDS = 100
const MAX_SNAPSHOT_DEPTH = 8
const MAX_SNAPSHOT_CHILDREN = 100
const MAX_SNAPSHOT_STRING = 4_000

function isBoundedValue(value: unknown, depth = 0): boolean {
  if (depth > MAX_SNAPSHOT_DEPTH) return false
  if (value == null || typeof value === 'boolean') return true
  if (typeof value === 'string') return value.length <= MAX_SNAPSHOT_STRING
  if (typeof value === 'number') return Number.isFinite(value)
  if (Array.isArray(value)) {
    return value.length <= MAX_SNAPSHOT_CHILDREN && value.every((item) => isBoundedValue(item, depth + 1))
  }
  if (typeof value !== 'object') return false
  const entries = Object.entries(value)
  return entries.length <= MAX_SNAPSHOT_CHILDREN
    && entries.every(([key, item]) => key.length <= 100 && isBoundedValue(item, depth + 1))
}

export function normalizeReferenceSnapshotFields(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const entries = Object.entries(value)
  if (entries.length > MAX_SNAPSHOT_FIELDS) return null
  const fields: Record<string, unknown> = {}
  for (const [key, item] of entries) {
    if (!key.trim() || key.length > 100 || !isBoundedValue(item)) return null
    fields[key] = item
  }
  return fields
}

export function normalizeReferenceSnapshot(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const snapshot = value as Record<string, unknown>
  const fields = normalizeReferenceSnapshotFields(snapshot.fields)
  if (!fields) return null
  const sourceVersion = Number(snapshot.sourceVersion)
  return {
    sourceVersion: Number.isSafeInteger(sourceVersion) && sourceVersion > 0 ? sourceVersion : 1,
    fields,
  }
}

export function referenceFieldsFromPayload(payload: unknown): Record<string, unknown> {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return {}
  const root = payload as Record<string, unknown>
  return root.fields && typeof root.fields === 'object' && !Array.isArray(root.fields)
    ? root.fields as Record<string, unknown>
    : root
}
