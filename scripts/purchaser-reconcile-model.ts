import { personName, personUnionId } from '../api/src/quote-store-records.js'

export function purchaserValue(value: unknown): { unionId: string | null; name: string | null; people: unknown[] } {
  if (value == null || value === '') return { unionId: null, name: null, people: [] }
  if (Array.isArray(value)) {
    const people = value.flatMap((item) => purchaserValue(item).people)
    const ids = [...new Set(people.map(personUnionId))]
    if (ids.length > 1) throw new Error('multiple_purchasers')
    return { unionId: ids[0] ?? null, name: personName(people), people }
  }
  if (typeof value !== 'object') throw new Error('invalid_purchaser')
  const item = value as Record<string, unknown>
  if ('users' in item) return purchaserValue(item.users)
  if ('value' in item) return purchaserValue(item.value)
  const unionId = personUnionId(item)
  if (!unionId?.startsWith('on_')) throw new Error('purchaser_requires_union_id')
  const name = personName(item)
  return { unionId, name, people: [{ id: unionId, id_type: 'union_id', ...(name ? { name } : {}) }] }
}

export function supplierText(value: unknown): string {
  if (typeof value === 'string') return value.trim()
  if (Array.isArray(value)) return value.map(supplierText).filter(Boolean).join(', ')
  if (value && typeof value === 'object') {
    const item = value as Record<string, unknown>
    return supplierText(item.text ?? item.value ?? item.name)
  }
  return ''
}

export function purchaserPayload(payload: unknown, people: unknown[]) {
  const original = payload && typeof payload === 'object' && !Array.isArray(payload) ? payload as Record<string, unknown> : {}
  const fields = original.fields && typeof original.fields === 'object' && !Array.isArray(original.fields) ? original.fields : {}
  return { ...original, fields: { ...fields, 采购员: people } }
}
