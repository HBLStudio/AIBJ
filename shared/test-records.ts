// Bound to the account verified for the user-authorized test workspace.
// A display name, importer, creator or approval actor is never an identity key.
export const TEST_RECORD_OWNER_UNION_ID = 'on_e9362053db85b48d80c567124032c039'
export const TEST_RECORD_OWNER_FIELD = 'testRecordOwnerUnionId'
export const TEST_RECORD_PERSON_FIELDS = ['业务员', '跟单员', '报价员', '备份报价员', '采购员', '设计开发', '设计师', '负责人'] as const
const columns = ['salesperson_union_id', 'handler_union_id', 'primary_quoter_union_id', 'backup_quoter_union_id', 'effective_quoter_union_id', 'purchaser_union_id']
const payloadPeople = ['salespersonUnionId', 'handlerId', 'quoterUnionId', 'purchaserUnionId']

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

export function canViewTestRecords(unionId: unknown) {
  return unionId === TEST_RECORD_OWNER_UNION_ID
}

export function testRecordPurchaserUnionId(value: unknown): string | null {
  const purchaserUnionId = record(value).purchaser_union_id
  return typeof purchaserUnionId === 'string' && purchaserUnionId.trim() ? purchaserUnionId.trim() : null
}

function assignedToTestOwner(value: unknown) {
  return typeof value === 'string' && canViewTestRecords(value.trim())
}

function matchesPerson(value: unknown, depth = 0): boolean {
  if (depth > 8) return false
  if (typeof value === 'string') {
    if (value.length > 20_000 || !/^\s*[[{]/.test(value)) return false
    try { return matchesPerson(JSON.parse(value), depth + 1) } catch { return false }
  }
  if (Array.isArray(value)) return value.some(person => matchesPerson(person, depth + 1))
  const person = record(value)
  if (person.users !== undefined) return matchesPerson(person.users, depth + 1)
  const identityType = person.id_type ?? person.idType
  return (identityType === undefined || identityType === 'union_id')
    && assignedToTestOwner(person.union_id ?? person.id)
}

export function isTestRecord(value: unknown, options: { trustRegularCreation?: boolean } = {}): boolean {
  const row = record(value)
  const payload = record(row.payload)
  if (canViewTestRecords(payload[TEST_RECORD_OWNER_FIELD])) return true
  // Only the database provenance trigger may attach/preserve this proof.
  if (options.trustRegularCreation !== false && hasTrustedRegularCreation(payload)) return false
  if (columns.some(key => assignedToTestOwner(row[key]))) return true
  if (payloadPeople.some(key => assignedToTestOwner(payload[key]))) return true
  const fields = record(payload.fields)
  return TEST_RECORD_PERSON_FIELDS.some(key => matchesPerson(fields[key]))
}

export function hasTrustedRegularCreation(payload: unknown): boolean {
  const proof = record(record(payload).trustedRegularCreation)
  return proof.app === 'jewelry-ai' && proof.contractVersion === 'project-owner-v1'
    && typeof proof.creationId === 'string' && proof.creationId.length > 0
}
