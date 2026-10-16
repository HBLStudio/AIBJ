import crypto from 'node:crypto'
import { LEGACY_QUOTE_IMPORT_ACTION, LEGACY_QUOTE_IMPORT_ACTOR_NAME } from '../../shared/legacy-quote.js'

type QueryResult<T> = { rows: T[]; rowCount?: number }
type QueryClient = {
  query: <T = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<QueryResult<T>>
}

export type LegacyImportActor = {
  id: string
  name: string
  unionId: string
}

export type LegacyImportAuditAfterValue = {
  legacyRecordId: string
  legacyBusinessId?: string
  salesperson?: string
  quoter?: string
  importer: string
}

function optionalText(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

export function legacyImportAuditAfterValue(input: {
  legacyRecordId: string
  importerName: string
  legacyBusinessId?: string | null
  salesperson?: string | null
  quoter?: string | null
}): LegacyImportAuditAfterValue {
  const afterValue: LegacyImportAuditAfterValue = {
    legacyRecordId: input.legacyRecordId,
    importer: input.importerName,
  }
  const legacyBusinessId = optionalText(input.legacyBusinessId)
  const salesperson = optionalText(input.salesperson)
  const quoter = optionalText(input.quoter)
  if (legacyBusinessId) afterValue.legacyBusinessId = legacyBusinessId
  if (salesperson) afterValue.salesperson = salesperson
  if (quoter) afterValue.quoter = quoter
  return afterValue
}

export async function loadLegacyImportActor(pool: QueryClient, unionId?: string | null): Promise<LegacyImportActor> {
  if (unionId) {
    const result = await pool.query<LegacyImportActor>(
      `SELECT id::text AS id, name, feishu_union_id AS "unionId"
         FROM users
        WHERE feishu_union_id = $1 AND is_active = true
        LIMIT 2`,
      [unionId],
    )
    if (result.rows.length !== 1) throw new Error('legacy_import_actor_not_found')
    return result.rows[0]!
  }
  const result = await pool.query<LegacyImportActor>(
    `SELECT id::text AS id, name, feishu_union_id AS "unionId"
       FROM users
      WHERE name = $1 AND is_active = true
      LIMIT 3`,
    [LEGACY_QUOTE_IMPORT_ACTOR_NAME],
  )
  if (result.rows.length === 0) throw new Error('legacy_import_actor_not_found')
  if (result.rows.length > 1) throw new Error('legacy_import_actor_ambiguous')
  return result.rows[0]!
}

export async function upsertLegacyImportAudit(
  client: QueryClient,
  input: {
    quoteId: string
    actorId: string
    createdAt: Date | string | null
    afterValue: LegacyImportAuditAfterValue
  },
) {
  const existing = await client.query<{ id: string }>(
    `SELECT id::text AS id
       FROM audit_logs
      WHERE entity_type = 'quote' AND entity_id = $1 AND action = $2
      ORDER BY created_at ASC, id ASC`,
    [input.quoteId, LEGACY_QUOTE_IMPORT_ACTION],
  )
  const [first, ...extras] = existing.rows
  if (first) {
    await client.query(
      `UPDATE audit_logs
          SET actor_id = $2,
              created_at = COALESCE($3::timestamptz, created_at),
              after_value = $4::jsonb,
              source = 'admin_script'
        WHERE id = $1`,
      [first.id, input.actorId, input.createdAt, JSON.stringify(input.afterValue)],
    )
    if (extras.length > 0) {
      await client.query('DELETE FROM audit_logs WHERE id = ANY($1::uuid[])', [extras.map((row) => row.id)])
    }
    return { id: first.id, inserted: false, removedDuplicates: extras.length }
  }
  const id = crypto.randomUUID()
  await client.query(
    `INSERT INTO audit_logs (id, actor_id, action, entity_type, entity_id, before_value, after_value, source, created_at)
     VALUES ($1, $2, $3, 'quote', $4, '{}'::jsonb, $5::jsonb, 'admin_script', COALESCE($6::timestamptz, now()))`,
    [id, input.actorId, LEGACY_QUOTE_IMPORT_ACTION, input.quoteId, JSON.stringify(input.afterValue), input.createdAt],
  )
  return { id, inserted: true, removedDuplicates: 0 }
}

export type LegacyImportedQuoteRow = {
  id: string
  created_at: Date | string
  feishu_record_id: string | null
  legacy_record_id: string
  salesperson: string | null
  quoter: string | null
}

export async function listLegacyImportedQuotes(pool: QueryClient) {
  const result = await pool.query<LegacyImportedQuoteRow>(
    `SELECT q.id::text AS id,
            q.created_at,
            q.feishu_record_id,
            q.payload #>> '{fields,旧系统ID}' AS legacy_record_id,
            COALESCE(q.payload #>> '{fields,业务员,0,name}', q.payload #>> '{fields,业务员,name}') AS salesperson,
            COALESCE(q.payload #>> '{fields,报价员,0,name}', q.payload #>> '{fields,报价员,name}') AS quoter
       FROM quotes q
      WHERE q.deleted_at IS NULL
        AND COALESCE(q.payload #>> '{fields,旧系统ID}', '') <> ''
      ORDER BY q.created_at ASC, q.id ASC`,
  )
  return result.rows
}

export async function backfillLegacyImportAudits(
  pool: QueryClient,
  actor: LegacyImportActor,
  options?: { dryRun?: boolean },
) {
  const quotes = await listLegacyImportedQuotes(pool)
  const results: Array<{
    quoteId: string
    legacyRecordId: string
    feishuRecordId: string | null
    inserted?: boolean
    removedDuplicates?: number
  }> = []
  if (options?.dryRun) {
    return { dryRun: true as const, actor, count: quotes.length, records: quotes.map((row) => ({
      quoteId: row.id,
      legacyRecordId: row.legacy_record_id,
      feishuRecordId: row.feishu_record_id,
      createdAt: row.created_at,
    })) }
  }
  for (const row of quotes) {
    const result = await upsertLegacyImportAudit(pool, {
      quoteId: row.id,
      actorId: actor.id,
      createdAt: row.created_at,
      afterValue: legacyImportAuditAfterValue({
        legacyRecordId: row.legacy_record_id,
        importerName: actor.name,
        salesperson: row.salesperson,
        quoter: row.quoter,
      }),
    })
    results.push({
      quoteId: row.id,
      legacyRecordId: row.legacy_record_id,
      feishuRecordId: row.feishu_record_id,
      inserted: result.inserted,
      removedDuplicates: result.removedDuplicates,
    })
  }
  return {
    dryRun: false as const,
    actor,
    count: results.length,
    inserted: results.filter((row) => row.inserted).length,
    updated: results.filter((row) => !row.inserted).length,
    removedDuplicates: results.reduce((sum, row) => sum + (row.removedDuplicates ?? 0), 0),
    records: results,
  }
}
