import { quotePayloadFields } from './quote-payload.js'
import { text } from './quote-store-formatters.js'
import { personUnionId, quoteReturnMarker } from './quote-store-records.js'

export type QuoteSubmitLockSource = {
  id: string
  status: string
  payload?: unknown
  quoter_union_id?: string | null
}

type Queryable = {
  query: (sql: string, values?: unknown[]) => Promise<{ rows: Array<{ quoter_union_id?: string | null }> }>
}

export function quoteHasReturnMarker(payload: unknown, status?: string) {
  return status === 'returned' || text(quotePayloadFields(payload).退回标记) === quoteReturnMarker
}

export async function loadLockedSubmitQuoterUnionId(
  db: Queryable,
  quote: QuoteSubmitLockSource,
  options?: { forUpdate?: boolean },
): Promise<string | null> {
  const original = await db.query(
    `SELECT quoter_union_id FROM quote_quoter_access WHERE quote_id = $1 AND is_original = true${options?.forUpdate ? ' FOR UPDATE' : ''}`,
    [quote.id],
  )
  const originalId = original.rows[0]?.quoter_union_id?.trim() || null
  if (originalId) return originalId
  if (!quoteHasReturnMarker(quote.payload, quote.status)) return null
  return personUnionId(quotePayloadFields(quote.payload).报价员) || quote.quoter_union_id || null
}
