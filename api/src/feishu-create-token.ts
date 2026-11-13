import { createHash } from 'node:crypto'

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export function assertFeishuCreateToken(token: string) {
  if (!UUID_V4.test(token)) throw new Error('feishu_create_client_token_invalid')
}

// This namespace is persistent identity, not a release/version counter. Never rotate it
// on errors, payload changes or elapsed time: that would request another external record.
// Feishu's create-record documentation does not specify the token retention period;
// a stable UUID is not a promise of indefinite server-side deduplication.
export function stableFeishuCreateToken(
  kind: 'production_order' | 'production_quote',
  localRecordId: string,
  baseToken: string,
  tableId: string,
) {
  if ([localRecordId, baseToken, tableId].some((value) => !value || value.trim() !== value)) {
    throw new Error('feishu_create_identity_invalid')
  }
  const bytes = createHash('sha256')
    .update(JSON.stringify(['aibj:bitable-create', kind, localRecordId, baseToken, tableId]))
    .digest().subarray(0, 16)
  bytes[6] = (bytes[6]! & 0x0f) | 0x40
  bytes[8] = (bytes[8]! & 0x3f) | 0x80
  const hex = bytes.toString('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}
