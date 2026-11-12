import type { Pool } from 'pg'
import { payloadFieldText } from './new-quote-fields.js'

export const LEGACY_LABOR_QUOTER_NOTE_SOURCE = 'legacy_labor_quoter_note'

// A read projection keeps the imported original and export source intact.
// Never assign today's user or timestamp to an unrecorded historical action.
export async function loadLegacyLaborQuoterNote(
  pool: Pick<Pool, 'query'>,
  laborId: string | null | undefined,
  fields: Record<string, unknown>,
  existing: ReadonlyArray<{ sourceKey: string | null }>,
) {
  const body = payloadFieldText(fields.报价备注)
  if (!laborId || !body || existing.some((comment) => comment.sourceKey === LEGACY_LABOR_QUOTER_NOTE_SOURCE)) return null
  const result = await pool.query<{ legacy_labor_id: string | null }>(
    `SELECT legacy_labor_id FROM labor_fee_confirmations
      WHERE id = $1 AND deleted_at IS NULL AND legacy_labor_id IS NOT NULL`,
    [laborId],
  )
  if (!result.rows[0]?.legacy_labor_id?.trim()) return null
  return {
    id: `legacy-labor-quoter-note:${laborId}`,
    authorUnionId: null,
    authorName: '历史资料',
    body,
    commentType: 'quoter_note',
    approvalAction: null,
    sourceKey: LEGACY_LABOR_QUOTER_NOTE_SOURCE,
    createdAt: '',
    withdrawnAt: null,
    editedAt: null,
    source: 'labor' as const,
    attachments: [],
    mentions: [],
  }
}
