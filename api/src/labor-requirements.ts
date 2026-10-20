import type { PoolClient } from 'pg'
import { payloadFields, payloadFieldText } from './new-quote-fields.js'

export function laborProductionRequirements(
  fields: Record<string, unknown>,
  relatedFields: Record<string, unknown> = {},
  status?: string | null,
) {
  const value = payloadFieldText(fields.生产要求)
  if (status === '审核通过') return value
  return value
    ?? payloadFieldText(relatedFields.生产要求)
    ?? payloadFieldText(relatedFields.产品描述)
    ?? payloadFieldText(fields.产品描述)
}

// Materialize the displayed fallback at approval so later related-quote edits cannot change it.
export async function laborRequirementsSnapshot(client: Pick<PoolClient, 'query'>, fields: Record<string, unknown>) {
  const value = payloadFieldText(fields.生产要求)
  if (value !== null) return value
  const relatedId = payloadFieldText(fields.关联报价ID)
  const related = relatedId ? await client.query<{ payload: unknown }>(
    'SELECT payload FROM quotes WHERE feishu_record_id = $1 AND deleted_at IS NULL LIMIT 1', [relatedId],
  ) : null
  return laborProductionRequirements(fields, payloadFields(related?.rows[0]?.payload)) ?? ''
}
