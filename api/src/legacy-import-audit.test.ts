import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import {
  backfillLegacyImportAudits,
  legacyImportAuditAfterValue,
  loadLegacyImportActor,
  upsertLegacyImportAudit,
} from './legacy-import-audit.js'

const actor = { id: '11111111-1111-4111-8111-111111111111', name: '黄彬琳', unionId: 'on_admin' }

test('legacy import audit after-value keeps importer and omits empty optional fields', () => {
  assert.deepEqual(legacyImportAuditAfterValue({
    legacyRecordId: 'recvOld',
    importerName: '黄彬琳',
    legacyBusinessId: '  ',
    salesperson: '林雪君',
    quoter: null,
  }), {
    legacyRecordId: 'recvOld',
    importer: '黄彬琳',
    salesperson: '林雪君',
  })
})

test('loadLegacyImportActor requires a unique active 黄彬琳 unless union_id is given', async () => {
  const queries: Array<{ sql: string; params?: unknown[] }> = []
  const byName = {
    query: async (sql: string, params?: unknown[]) => {
      queries.push({ sql, params })
      return { rows: [actor] }
    },
  }
  assert.deepEqual(await loadLegacyImportActor(byName), actor)
  assert.equal(queries[0]?.params?.[0], '黄彬琳')

  await assert.rejects(
    loadLegacyImportActor({ query: async () => ({ rows: [] }) }),
    /legacy_import_actor_not_found/,
  )
  await assert.rejects(
    loadLegacyImportActor({ query: async () => ({ rows: [actor, { ...actor, id: 'other' }] }) }),
    /legacy_import_actor_ambiguous/,
  )

  const byUnion = {
    query: async (sql: string, params?: unknown[]) => {
      queries.push({ sql, params })
      return { rows: [actor] }
    },
  }
  assert.deepEqual(await loadLegacyImportActor(byUnion, 'on_admin'), actor)
  assert.equal(queries.at(-1)?.params?.[0], 'on_admin')
})

test('upsertLegacyImportAudit inserts once then updates actor and created_at', async () => {
  const queries: Array<{ sql: string; params?: unknown[] }> = []
  let existing: Array<{ id: string }> = []
  const client = {
    query: async (sql: string, params?: unknown[]) => {
      queries.push({ sql, params })
      if (sql.includes('SELECT id::text AS id')) return { rows: existing }
      if (sql.includes('INSERT INTO audit_logs')) {
        existing = [{ id: String(params?.[0]) }]
        return { rows: [], rowCount: 1 }
      }
      if (sql.includes('UPDATE audit_logs')) return { rows: [], rowCount: 1 }
      if (sql.includes('DELETE FROM audit_logs')) return { rows: [], rowCount: params?.[0] ? (params[0] as string[]).length : 0 }
      return { rows: [] }
    },
  }
  const afterValue = legacyImportAuditAfterValue({
    legacyRecordId: 'recvOld',
    importerName: '黄彬琳',
    salesperson: '林雪君',
  })
  const inserted = await upsertLegacyImportAudit(client, {
    quoteId: '22222222-2222-4222-8222-222222222222',
    actorId: actor.id,
    createdAt: '2026-09-09T09:45:12.000Z',
    afterValue,
  })
  assert.equal(inserted.inserted, true)
  assert.match(queries[1]?.sql ?? '', /INSERT INTO audit_logs/)
  assert.equal(queries[1]?.params?.[2], 'quote.legacy_import')
  assert.equal(queries[1]?.params?.[5], '2026-09-09T09:45:12.000Z')
  assert.equal(JSON.parse(String(queries[1]?.params?.[4])).importer, '黄彬琳')

  const updated = await upsertLegacyImportAudit(client, {
    quoteId: '22222222-2222-4222-8222-222222222222',
    actorId: actor.id,
    createdAt: '2026-09-09T09:45:12.000Z',
    afterValue,
  })
  assert.equal(updated.inserted, false)
  assert.equal(updated.id, inserted.id)
  assert.match(queries.at(-1)?.sql ?? '', /UPDATE audit_logs/)
  assert.equal(queries.at(-1)?.params?.[1], actor.id)
  assert.equal(queries.at(-1)?.params?.[2], '2026-09-09T09:45:12.000Z')
})

test('upsertLegacyImportAudit removes duplicate import audits', async () => {
  const deleted: unknown[] = []
  const client = {
    query: async (sql: string, params?: unknown[]) => {
      if (sql.includes('SELECT id::text AS id')) {
        return { rows: [{ id: 'audit-1' }, { id: 'audit-2' }, { id: 'audit-3' }] }
      }
      if (sql.includes('DELETE FROM audit_logs')) {
        deleted.push(params?.[0])
        return { rows: [], rowCount: 2 }
      }
      return { rows: [], rowCount: 1 }
    },
  }
  const result = await upsertLegacyImportAudit(client, {
    quoteId: '22222222-2222-4222-8222-222222222222',
    actorId: actor.id,
    createdAt: '2026-09-09T09:45:12.000Z',
    afterValue: legacyImportAuditAfterValue({ legacyRecordId: 'recvOld', importerName: '黄彬琳' }),
  })
  assert.equal(result.inserted, false)
  assert.equal(result.removedDuplicates, 2)
  assert.deepEqual(deleted, [['audit-2', 'audit-3']])
})

test('backfillLegacyImportAudits apply upserts each imported quote', async () => {
  const quotes = [{
    id: '22222222-2222-4222-8222-222222222222',
    created_at: '2026-09-09T09:45:12.000Z',
    feishu_record_id: 'recvvPMbIC7RXp',
    legacy_record_id: 'recvulnLIjdCbN',
    salesperson: '林雪君',
    quoter: '黄晓玲',
  }]
  const sqls: string[] = []
  const pool = {
    query: async (sql: string) => {
      sqls.push(sql)
      if (sql.includes('FROM quotes q')) return { rows: quotes }
      if (sql.includes('SELECT id::text AS id')) return { rows: [] }
      return { rows: [], rowCount: 1 }
    },
  }
  const result = await backfillLegacyImportAudits(pool, actor)
  assert.equal(result.dryRun, false)
  assert.equal(result.inserted, 1)
  assert.equal(result.updated, 0)
  assert.equal(result.records[0]?.legacyRecordId, 'recvulnLIjdCbN')
  assert.equal(sqls.some((sql) => sql.includes('INSERT INTO audit_logs')), true)
})

test('backfillLegacyImportAudits dry-run lists quotes without writing', async () => {
  const quotes = [{
    id: '22222222-2222-4222-8222-222222222222',
    created_at: '2026-09-09T09:45:12.000Z',
    feishu_record_id: 'recvvPMbIC7RXp',
    legacy_record_id: 'recvulnLIjdCbN',
    salesperson: '林雪君',
    quoter: '黄晓玲',
  }]
  const sqls: string[] = []
  const pool = {
    query: async (sql: string) => {
      sqls.push(sql)
      return { rows: quotes }
    },
  }
  const result = await backfillLegacyImportAudits(pool, actor, { dryRun: true })
  assert.equal(result.dryRun, true)
  assert.equal(result.count, 1)
  assert.equal(result.records[0]?.legacyRecordId, 'recvulnLIjdCbN')
  assert.equal(sqls.some((sql) => sql.includes('INSERT') || sql.includes('UPDATE')), false)
})

test('legacy import script writes audits through upsertLegacyImportAudit', () => {
  const source = fs.readFileSync(new URL('../../scripts/import-legacy-quotes.ts', import.meta.url), 'utf8')
  assert.match(source, /loadLegacyImportActor/)
  assert.match(source, /upsertLegacyImportAudit/)
  assert.doesNotMatch(source, /INSERT INTO audit_logs[\s\S]*quote\.legacy_import/)
})
