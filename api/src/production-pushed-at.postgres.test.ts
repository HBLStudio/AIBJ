import assert from 'node:assert/strict'
import test from 'node:test'
import { Client } from 'pg'
import { productionPushedAtSql, productionPushTimeJoinsSql } from './production-pushed-at.js'

test('authorized backfill uses saved creation time without backdating audit or fabricating assignment events', { skip: !process.env.TEST_DATABASE_URL }, async () => {
  const client = new Client({ connectionString: process.env.TEST_DATABASE_URL })
  await client.connect()
  const events: object[] = []
  const run = async () => (await client.query(`WITH audit_logs AS (
    SELECT entity_id, entity_type, action, source, created_at::timestamptz, before_value, after_value
      FROM jsonb_to_recordset($1::jsonb) a(entity_id text, entity_type text, action text, source text, created_at text, before_value jsonb, after_value jsonb)
  ) SELECT po.id, ${productionPushedAtSql} AS pushed_at FROM (VALUES ('backfill'), ('existing'), ('pending')) po(id)
    ${productionPushTimeJoinsSql} ORDER BY po.id`, [JSON.stringify(events)])).rows
  const event = (id: string, after: object, source = 'user_requested_correction') => ({ entity_id: id, entity_type: 'production_order', action: 'production_order.assignment_time_backfill', source,
    created_at: '2026-11-12T12:00:00Z', before_value: { assignedAt: null }, after_value: after })
  try {
    const original = { entity_id: 'existing', entity_type: 'production_order', action: 'production_order.confirm_order', source: 'web', created_at: '2026-11-10T00:00:00Z',
      before_value: { status: '待指派跟单员' }, after_value: { workflow_status: '待提交CAD', handler_union_id: 'person' } }
    events.push(original)
    assert.equal((await run()).find(r => r.id === 'backfill')!.pushed_at, null)
    for (const after of [{}, { assignedAt: 'broken', backfillVersion: 1 }, { assignedAt: '2026-99-99', backfillVersion: 1 }, { assignedAt: '2026-11-01T00:00:00Z', backfillVersion: 2 }]) {
      events.push(event('backfill', after)); assert.equal((await run()).find(r => r.id === 'backfill')!.pushed_at, null); events.pop()
    }
    const saved = { assignedAt: '2026-11-01T01:02:03.123456+08:00', backfillVersion: 1, timeSource: 'creation_time' }
    events.push(event('backfill', saved, 'web'))
    assert.equal((await run()).find(r => r.id === 'backfill')!.pushed_at, null)
    events.push(event('backfill', saved))
    const rows = await run()
    assert.equal(rows.find(r => r.id === 'backfill')!.pushed_at.toISOString(), '2026-10-31T17:02:03.123Z')
    assert.equal(rows.find(r => r.id === 'existing')!.pushed_at.toISOString(), '2026-11-10T00:00:00.000Z')
    assert.equal(rows.find(r => r.id === 'pending')!.pushed_at, null)
    assert.equal(events[0], original)
  } finally { await client.end() }
})

test('first completed assignment survives drafts, reassignment, returns, unrelated flows and pagination', { skip: !process.env.TEST_DATABASE_URL }, async () => {
  const client = new Client({ connectionString: process.env.TEST_DATABASE_URL })
  await client.connect()
  const events: object[] = []
  const add = (id: string, action: string, hour: number, before = {}, after = {}, entity = 'production_order') => {
    events.push({ entity_type: entity, entity_id: id, action, source: 'web', created_at: `2026-11-12T${String(hour).padStart(2, '0')}:00:00Z`, before_value: before, after_value: after })
  }
  const run = async (offset = 0, order = 'pushed_at DESC NULLS LAST, po.created_at DESC, po.id DESC') => (await client.query<{ id: string; pushed_at: Date | null }>(`
    WITH audit_logs AS (
      SELECT entity_type, entity_id, action, source, created_at::timestamptz, before_value, after_value
        FROM jsonb_to_recordset($1::jsonb) AS a(entity_type text, entity_id text, action text, source text, created_at text, before_value jsonb, after_value jsonb)
    ), labor_fee_confirmations(id, production_quote_id) AS (VALUES ('labor-a', 'quote-a')),
    supplier_contracts(id, production_quote_id) AS (VALUES ('contract-a', 'quote-a'))
    SELECT po.id, ${productionPushedAtSql} AS pushed_at
      FROM (VALUES ('a', '2026-11-01'::timestamptz, 'quote-a'), ('b', '2026-11-02'::timestamptz, 'quote-b'),
                   ('missing', '2026-11-12'::timestamptz, null), ('auto', '2026-11-03'::timestamptz, null)) po(id, created_at, quote_id)
      CROSS JOIN LATERAL (SELECT po.quote_id AS id) current_pq
      ${productionPushTimeJoinsSql}
     ORDER BY ${order} LIMIT 2 OFFSET $2`, [JSON.stringify(events), offset])).rows
  const hour = async (id: string) => [...await run(), ...await run(2)].find(row => row.id === id)?.pushed_at?.getUTCHours() ?? null
  try {
    await client.query('BEGIN READ ONLY')
    add('a', 'production_order.create', 1)
    add('a', 'production_order.save_handler', 2, {}, { handler_union_id: 'first' })
    add('a', 'production_order.save_assignment_draft', 3, {}, { handlerId: 'first' })
    assert.equal(await hour('a'), null, 'saving a person is not completing the workflow')
    add('a', 'production_order.confirm_order', 4, { status: '待指派跟单员' }, { handler_union_id: 'first', workflow_status: '待提交CAD' })
    assert.equal(await hour('a'), 4)
    for (const action of ['save_handler', 'confirm_order', 'submit_cad', 'confirm_supplier', 'return_to_step', 'withdraw_submission', 'confirm_sample', 'mark_shipped']) {
      add('a', `production_order.${action}`, 20, { status: '待指派跟单员' }, { handler_union_id: 'second', workflow_status: '待确认供应商' })
      assert.equal(await hour('a'), 4, action)
    }
    add('labor-a', 'labor.approve', 22, { status: '老板审核' }, { status: '审核通过' }, 'labor_fee_confirmation')
    add('contract-a', 'contract.export', 23, { status: '未下发' }, { status: '已下发' }, 'supplier_contract')
    assert.equal(await hour('a'), 4)
    add('b', 'production_order.confirm_order', 5, { status: '待指派跟单员' }, { handler_union_id: 'first', workflow_status: '待确认供应商' })
    assert.deepEqual((await run()).map(row => row.id), ['b', 'a'])
    add('auto', 'production_order.create', 6, {}, { payload: { designSourceSync: true, handlerId: 'designer' } })
    assert.equal(await hour('auto'), 6, 'automatic self assignment uses the committed creation event')
    assert.deepEqual((await run()).map(row => row.id), ['auto', 'b'])
    assert.deepEqual((await run(2)).map(row => row.id), ['a', 'missing'])
    assert.deepEqual((await run(0, 'po.created_at DESC, po.id DESC')).map(row => row.id), ['missing', 'auto'])
    add('missing', 'production_order.confirm_order', 7, { status: '待确认供应商' }, { handler_union_id: 'new-follower', workflow_status: '待确认供应商' })
    assert.equal(await hour('missing'), null, 'supplementary assignment is not evidence of the original completion')
    // A rolled-back assignment produces no committed event.
    add('missing', 'production_order.confirm_order', 7, {}, { handler_union_id: 'first' })
    events.pop()
    assert.equal(await hour('missing'), null)
    add('missing', 'production_order.create_manual', 8, {}, { assignmentCompleted: false })
    assert.equal(await hour('missing'), null)
    add('missing', 'production_order.create_manual', 9, {}, { assignmentCompleted: true })
    assert.equal(await hour('missing'), 9)
    add('missing', 'production_order.confirm_order', 10)
    assert.equal(await hour('missing'), 9)
    add('b', 'production_order.save_handler', 1, { workflow_status: '待指派跟单员' }, { workflow_status: '待确认供应商', handler_union_id: 'designer' })
    assert.equal(await hour('b'), 1, 'a recorded historical automatic assignment transition is authoritative')
  } finally {
    await client.query('ROLLBACK').catch(() => undefined)
    await client.end()
  }
})
