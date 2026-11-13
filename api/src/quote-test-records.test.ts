import assert from 'node:assert/strict'
import test from 'node:test'
import { loadConfig } from '../../shared/config.js'
import { TEST_RECORD_OWNER_UNION_ID } from '../../shared/test-records.js'
import { buildApp } from './app.js'
import { quoteBelongsToSalesScope, quoteBelongsToScope, quoteCanCopy, quoteCanWrite, quoteScopeCondition, type QuoteScope } from './quote-access.js'
import { testRecordListSql, testRecordSql } from './test-record-scope.js'
import { loadQuoteSsePayload } from './quote-sse.js'
import { exportQuotes } from './quote-export.js'
import { listQuoteAssignees } from './quote-workflow-preview-routes.js'
import { quoteRowFromDb } from './quote-store.js'

const markedPayload = { testRecordOwnerUnionId: TEST_RECORD_OWNER_UNION_ID, fields: { 材质: 'S925', 款式: '戒指' } }
const quote = {
  id: '29cc100f-c996-42a6-bd55-d669549e7a62', feishu_record_id: 'recTestQuote', owner_id: 'user-id',
  status: 'business_confirmation', payload: markedPayload, version: 1,
  created_at: new Date('2026-11-13T00:00:00Z'), updated_at: new Date('2026-11-13T00:00:00Z'),
}
const config = loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session' })

function scope(unionId = 'on_other', extra: Partial<QuoteScope> = {}): QuoteScope {
  return { userId: 'user-id', unionId, isSuperAdmin: true, hasSalesRole: false, hasQuoterRole: false, ...extra }
}

function harness(unionId = 'on_other', row: Record<string, unknown> = quote, sourceRow?: Record<string, unknown>, options: { liveRow?: Record<string, unknown>; laborDraft?: boolean; appliedDraft?: boolean } = {}) {
  const captured: Array<{ sql: string; values: unknown[] }> = []
  const pool = {
    query: async (sql: string, values: unknown[] = []) => {
      captured.push({ sql, values })
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: unionId, user_id: 'user-id', name: '用户', acting_as_role: null }] }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'super_admin' }] }
      if (sql.includes('FROM permission_policies')) return { rows: [{ role_code: 'super_admin', effect: 'allow' }] }
      if (sql.includes('COUNT(*)')) return { rows: [{ total: '3', test_total: '3' }] }
      if (sql.includes('FROM quote_copy_requests r')) return { rows: [{
        source_quote_id: quote.id, source_feishu_record_id: quote.feishu_record_id, copied_quote_id: quote.id,
      }] }
      if (sql.includes('FROM quote_sync_drafts')) return { rows: [{
        source_quote_id: options.laborDraft ? null : 'recSourceQuote', source_labor_id: options.laborDraft ? 'labor-source' : null, active: true,
        applied_at: options.appliedDraft ? '2026-11-12' : null, applied_version: options.appliedDraft ? 2 : null,
        source_fields: markedPayload.fields, source_rows: [], created_by: 'user-id',
      }], rowCount: 1 }
      if (sql.includes('FROM labor_fee_confirmations l')) return { rows: sourceRow ? [sourceRow] : [], rowCount: sourceRow ? 1 : 0 }
      if (sql.includes('FROM quotes WHERE') && /FOR (?:SHARE|UPDATE)/.test(sql)) return { rows: [options.liveRow ?? row], rowCount: 1 }
      if (sql.includes('FROM quotes q') || sql.includes('FROM quotes WHERE')) {
        return { rows: [values[0] === 'recSourceQuote' && sourceRow ? sourceRow : row], rowCount: 1 }
      }
      return { rows: [], rowCount: 0 }
    },
    connect: async () => ({ query: pool.query, release() {} }),
  }
  return { pool: pool as never, captured }
}

test('quote responses derive authoritative record scope from saved markers and current responsible people', () => {
  assert.equal(quoteRowFromDb(quote).recordScope, 'test')
  assert.equal(quoteRowFromDb({ ...quote, payload: { fields: { 采购员: [{ id: TEST_RECORD_OWNER_UNION_ID, id_type: 'union_id' }] } } }).recordScope, 'test')
  assert.equal(quoteRowFromDb({ ...quote, payload: {} }).recordScope, 'regular')
  assert.equal(quoteRowFromDb({ ...quote, payload: undefined }).recordScope, 'regular')
})

test('bookmark detail without a URL scope returns the actual record scope only after authorization', async () => {
  for (const [unionId, payload, expectedStatus, expectedScope] of [
    [TEST_RECORD_OWNER_UNION_ID, markedPayload, 200, 'test'],
    [TEST_RECORD_OWNER_UNION_ID, { fields: markedPayload.fields }, 200, 'regular'],
    ['on_other', markedPayload, 404, undefined],
  ] as const) {
    const { pool } = harness(unionId, { ...quote, payload })
    const app = await buildApp(config, pool)
    try {
      const response = await app.inject({ url: '/api/quotes/recTestQuote', headers: { cookie: 'test_session=s' } })
      assert.equal(response.statusCode, expectedStatus)
      assert.equal(response.json().recordScope, expectedScope)
      if (expectedStatus === 404) assert.deepEqual(response.json(), { error: 'quote_not_found' })
    } finally { await app.close() }
  }
})

test('test detail fence precedes administrator, workspace editor, copy and existing access grants', async () => {
  const pool = { query: async () => { throw new Error('hidden records must not query access grants') } } as never
  for (const reader of [scope(), scope('on_other', { hasWorkspaceEditor: true }), scope('on_other', { hasWorkspaceReader: true })]) {
    assert.equal(await quoteBelongsToScope(pool, reader, quote), false)
    assert.equal(await quoteCanWrite(pool, reader, quote), false)
    assert.equal(quoteCanCopy(reader, quote), false)
  }
  assert.equal(await quoteBelongsToScope(pool, scope(TEST_RECORD_OWNER_UNION_ID), quote), true)
  assert.equal(await quoteCanWrite(pool, scope(TEST_RECORD_OWNER_UNION_ID), quote), true)
  const assigned = { ...quote, payload: { fields: { 跟单员: [{ id: TEST_RECORD_OWNER_UNION_ID, id_type: 'union_id' }] } } }
  assert.equal(await quoteBelongsToScope(pool, scope(), assigned), false)
})

test('SQL detail scope keeps the test fence even for another administrator and workspace reader', () => {
  for (const reader of [scope(), scope('on_other', { hasWorkspaceReader: true })]) {
    assert.ok(quoteScopeCondition(reader, () => '$1')?.includes(testRecordListSql('q')))
  }
  assert.equal(quoteScopeCondition(scope(TEST_RECORD_OWNER_UNION_ID), () => '$1'), null)
})

test('sales ownership helper rejects another real users test record', () => {
  assert.equal(quoteBelongsToSalesScope(scope('on_other', { hasSalesRole: true }), quote), false)
})

test('quoter assignment workload counts only regular quotes', async () => {
  const { pool, captured } = harness()
  await listQuoteAssignees(pool)
  const counts = captured.find(item => item.sql.includes('AS review_count'))
  assert.ok(counts?.sql.includes(testRecordListSql('q')))
})

test('quote lists reject another real user requesting test scope before reading records', async () => {
  const { pool, captured } = harness()
  const app = await buildApp(config, pool)
  try {
    const response = await app.inject({ url: '/api/quotes?scope=test', headers: { cookie: 'test_session=s' } })
    assert.equal(response.statusCode, 403)
    assert.equal(response.json().error, 'test_record_scope_forbidden')
    assert.equal(captured.some(item => item.sql.includes('FROM quotes q')), false)
    const malformed = await app.inject({ url: '/api/quotes?scope=all', headers: { cookie: 'test_session=s' } })
    assert.equal(malformed.statusCode, 400)
  } finally { await app.close() }
})

test('owner list range applies before list, counts, facets and ids; testTotal ignores status', async () => {
  for (const recordScope of ['', 'test']) {
    const { pool, captured } = harness(TEST_RECORD_OWNER_UNION_ID)
    const app = await buildApp(config, pool)
    try {
      const response = await app.inject({
        url: `/api/quotes?scope=${recordScope}&status=${encodeURIComponent('报价审核')}&query=戒指`,
        headers: { cookie: 'test_session=s' },
      })
      assert.equal(response.statusCode, 200)
      assert.equal(response.json().testTotal, 3)
      const list = captured.find(item => item.sql.includes('LIMIT') && item.sql.includes('OFFSET') && item.sql.includes('FROM quotes q'))
      assert.ok(list?.sql.includes(testRecordListSql('q', recordScope)))
      const summary = captured.find(item => item.sql.includes('WITH scoped_quotes'))
      assert.ok(summary?.sql.includes(testRecordListSql('q', recordScope)))
      const testCount = captured.find(item => item.sql.startsWith('SELECT COUNT(*)::text AS test_total'))
      assert.ok(testCount?.sql.includes(testRecordSql('q')))
      assert.equal(testCount?.values.includes('quote_review'), false)
      const ids = await app.inject({ url: `/api/quotes?scope=${recordScope}&idsOnly=true`, headers: { cookie: 'test_session=s' } })
      assert.equal(ids.statusCode, 200)
      assert.ok([...captured].reverse().find(item => item.sql.includes('AS selection_cursor'))?.sql.includes(testRecordListSql('q', recordScope)))
    } finally { await app.close() }
  }
})

test('cross-scope private-comment privilege cannot reveal test comments or assets', async () => {
  for (const suffix of ['comments', 'comments/assets/asset-1']) {
    const { pool, captured } = harness()
    const app = await buildApp(config, pool)
    try {
      const response = await app.inject({ url: `/api/quotes/recTestQuote/${suffix}`, headers: { cookie: 'test_session=s' } })
      assert.equal(response.statusCode, 404)
      assert.equal(captured.some(item => item.sql.includes('FROM file_assets a') || item.sql.includes('WHERE c.quote_id')), false)
    } finally { await app.close() }
  }
})

test('live quote payload never publishes a test quote to another administrator or regular owner stream', async () => {
  const { pool } = harness()
  const event = { recordId: quote.feishu_record_id, localId: quote.id, tableId: '', action: 'updated' }
  assert.equal(await loadQuoteSsePayload(pool, scope(), event), null)
  assert.equal(await loadQuoteSsePayload(pool, scope(TEST_RECORD_OWNER_UNION_ID), event), null)
  assert.ok((await loadQuoteSsePayload(pool, scope(TEST_RECORD_OWNER_UNION_ID), event, 'test'))?.quote)
})

test('regular quote and labor sync candidates exclude test sources even for the owner', async () => {
  const regular = { ...quote, payload: { fields: markedPayload.fields } }
  for (const sourceType of ['quote', 'labor']) {
    const { pool, captured } = harness(TEST_RECORD_OWNER_UNION_ID, regular)
    const app = await buildApp(config, pool)
    try {
      const response = await app.inject({
        url: `/api/quotes/recTestQuote/sync-candidates?sourceType=${sourceType}`,
        headers: { cookie: 'test_session=s' },
      })
      assert.equal(response.statusCode, 200)
      const count = captured.find(item => item.sql.startsWith('SELECT COUNT(*)::text AS total'))
      assert.ok(count?.sql.includes(testRecordListSql(sourceType === 'quote' ? 'q' : 'pq')))
    } finally { await app.close() }
  }
})

test('test target sync requires the explicit test range and rejects another real user', async () => {
  for (const [unionId, suffix, expected] of [
    [TEST_RECORD_OWNER_UNION_ID, '', 409],
    ['on_other', '?scope=test', 403],
  ] as const) {
    const { pool } = harness(unionId)
    const app = await buildApp(config, pool)
    try {
      const response = await app.inject({ url: `/api/quotes/recTestQuote/sync-candidates${suffix}`, headers: { cookie: 'test_session=s' } })
      assert.equal(response.statusCode, expected)
    } finally { await app.close() }
  }
})

for (const operation of ['sync-drafts', 'sync-drafts/apply']) test(`${operation} rejects a test source for a regular target before writing`, async () => {
  const regular = { ...quote, payload: { fields: markedPayload.fields } }
    const { pool, captured } = harness(TEST_RECORD_OWNER_UNION_ID, regular, { ...quote, id: 'recSourceQuote' })
    const app = await buildApp(config, pool)
    try {
      const response = await app.inject({
        method: 'POST', url: `/api/quotes/recTestQuote/${operation}`,
        headers: { cookie: 'test_session=s' },
        payload: operation.endsWith('apply') ? { draftId: 'draft-id' } : { sourceRecordId: 'recSourceQuote' },
      })
      assert.equal(response.statusCode, 409)
      assert.equal(response.json().error, 'sync_record_scope_mismatch')
      assert.equal(captured.some(item => /(?:INSERT INTO quote_sync_drafts|UPDATE quotes SET)/.test(item.sql)), false)
    } finally { await app.close() }
})

for (const laborDraft of [false, true]) for (const appliedDraft of [false, true]) {
  test(`old ${laborDraft ? 'labor' : 'quote'} draft ${appliedDraft ? 'replay' : 'apply'} rechecks live test source instead of trusting the unmarked snapshot`, async () => {
    const regular = { ...quote, payload: { fields: markedPayload.fields } }
    const { pool, captured } = harness(TEST_RECORD_OWNER_UNION_ID, regular, quote, { laborDraft, appliedDraft })
    const app = await buildApp(config, pool)
    try {
      const response = await app.inject({
        method: 'POST', url: '/api/quotes/recTestQuote/sync-drafts/apply',
        headers: { cookie: 'test_session=s' }, payload: { draftId: 'old-draft' },
      })
      assert.equal(response.statusCode, 409)
      assert.equal(response.json().error, 'sync_record_scope_mismatch')
      assert.ok(captured.some(item => item.sql.includes(laborDraft ? 'FOR SHARE OF pq, l' : 'FOR SHARE OF q')))
      assert.equal(captured.some(item => /(?:UPDATE quotes SET|UPDATE quote_sync_drafts SET|COMMIT)/.test(item.sql)), false)
      assert.ok(captured.some(item => item.sql === 'ROLLBACK'))
    } finally { await app.close() }
  })
}

test('owner explicit test sync candidates stay in the same range for quote and labor sources', async () => {
  for (const sourceType of ['quote', 'labor']) {
    const { pool, captured } = harness(TEST_RECORD_OWNER_UNION_ID)
    const app = await buildApp(config, pool)
    try {
      const response = await app.inject({
        url: `/api/quotes/recTestQuote/sync-candidates?scope=test&sourceType=${sourceType}`,
        headers: { cookie: 'test_session=s' },
      })
      assert.equal(response.statusCode, 200)
      const count = captured.find(item => item.sql.startsWith('SELECT COUNT(*)::text AS total'))!
      const alias = sourceType === 'quote' ? 'q' : 'pq'
      assert.ok(count.sql.includes(testRecordSql(alias)))
      assert.equal(count.sql.includes(testRecordListSql(alias)), false)
    } finally { await app.close() }
  }
})

test('new sync drafts persist the selected source range with their saved snapshot', async () => {
  for (const recordScope of ['', 'test']) {
    const row = recordScope ? quote : { ...quote, payload: { fields: markedPayload.fields } }
    const { pool, captured } = harness(TEST_RECORD_OWNER_UNION_ID, row, { ...row, id: 'source-quote' })
    const app = await buildApp(config, pool)
    try {
      const response = await app.inject({
        method: 'POST', url: `/api/quotes/recTestQuote/sync-drafts?scope=${recordScope}`,
        headers: { cookie: 'test_session=s' }, payload: { sourceRecordId: 'recSourceQuote' },
      })
      assert.equal(response.statusCode, 200)
      const snapshot = captured.find(item => item.sql.includes('INSERT INTO quote_sync_drafts'))?.values[6] as Record<string, unknown>
      assert.equal(snapshot.testRecordSourceScope, recordScope || 'regular')
      assert.equal(snapshot.testRecordOwnerUnionId, recordScope ? TEST_RECORD_OWNER_UNION_ID : undefined)
    } finally { await app.close() }
  }
})

test('ordinary export rejects owner test records before loading rows or generating a workbook', async () => {
  const { pool } = harness(TEST_RECORD_OWNER_UNION_ID)
  await assert.rejects(exportQuotes(pool, config, {
    recordIds: ['recTestQuote'], scope: scope(TEST_RECORD_OWNER_UNION_ID), userId: null,
    createWorkbook: async () => { throw new Error('must not generate a mixed-range file') },
  }), /quote_export_record_forbidden/)
})

test('owner can export an explicitly selected test range while regular rows stay forbidden there', async () => {
  for (const testRow of [true, false]) {
    const { pool } = harness(TEST_RECORD_OWNER_UNION_ID, testRow ? quote : { ...quote, payload: { fields: markedPayload.fields } })
    let generated = false
    const result = exportQuotes(pool, config, {
      recordIds: ['recTestQuote'], scope: scope(TEST_RECORD_OWNER_UNION_ID), recordScope: 'test', userId: null,
      createWorkbook: async rows => {
        generated = true
        assert.equal(rows.length, 1)
        return { buffer: Buffer.from('isolated-test-workbook'), fileName: 'test.xlsx' }
      },
    })
    if (testRow) assert.equal((await result).count, 1)
    else await assert.rejects(result, /quote_export_record_forbidden/)
    assert.equal(generated, testRow)
  }
})

test('copy idempotency replay cannot expose a subsequently marked test copy', async () => {
  for (const batch of [false, true]) {
    const { pool } = harness()
    const app = await buildApp(config, pool)
    try {
      const response = await app.inject({
        method: 'POST', url: batch ? '/api/quotes/batch-copy' : '/api/quotes/recTestQuote/copy',
        headers: { cookie: 'test_session=s', 'idempotency-key': 'previous-copy' },
        ...(batch ? { payload: { recordIds: ['recTestQuote'] } } : {}),
      })
      if (batch) assert.deepEqual(response.json().copied, [])
      else assert.equal(response.statusCode, 409)
    } finally { await app.close() }
  }
})

test('copy locks and rechecks the current source before inheriting its payload', async () => {
  const regular = { ...quote, payload: { fields: markedPayload.fields } }
  const { pool, captured } = harness('on_other', regular, undefined, { liveRow: quote })
  const app = await buildApp(config, pool)
  try {
    const response = await app.inject({
      method: 'POST', url: '/api/quotes/recTestQuote/copy', headers: { cookie: 'test_session=s' },
    })
    assert.equal(response.statusCode, 404)
    assert.equal(captured.some(item => item.sql.includes('INSERT INTO quotes (')), false)
  } finally { await app.close() }
})

test('workflow rechecks the test fence after acquiring the write lock', async () => {
  const regular = { ...quote, payload: { fields: markedPayload.fields } }
  const { pool, captured } = harness('on_other', regular, undefined, { liveRow: quote })
  const app = await buildApp(config, pool)
  try {
    const response = await app.inject({
      method: 'POST', url: '/api/quotes/recTestQuote/actions',
      headers: { cookie: 'test_session=s' }, payload: { action: 'submit_review', targetUnionId: 'on_quoter' },
    })
    assert.equal(response.statusCode, 404)
    assert.equal(captured.some(item => item.sql.includes('UPDATE quotes')), false)
    assert.ok(captured.some(item => item.sql === 'ROLLBACK'))
  } finally { await app.close() }
})
