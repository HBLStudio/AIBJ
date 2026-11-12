import assert from 'node:assert/strict'
import test from 'node:test'
import { Client } from 'pg'
import { productionDefaultOrderSql, productionPushedAtSql, productionPushTimeJoinsSql } from './production-pushed-at.js'

// Shadow relations with constructed data; the database is in a readonly transaction.
// No formal orders, audits or other business data are read or written.
test('PostgreSQL resolves workflow push times across transitions, related records and pagination', { skip: !process.env.TEST_DATABASE_URL }, async () => {
  const client = new Client({ connectionString: process.env.TEST_DATABASE_URL })
  await client.connect()
  type Event = [string, string, string, string, object, object]
  const events: Event[] = []
  const add = (entity: string, id: string, action: string, hour: number, before = {}, after = {}) => {
    events.push([entity, id, action, `2026-11-12T${String(hour).padStart(2, '0')}:00:00Z`, before, after])
  }
  const run = async (offset = 0) => (await client.query<{ id: string; pushed_at: Date | null }>(`
    WITH audit_logs AS (
      SELECT entity_type, entity_id, action, created_at::timestamptz, before_value, after_value
        FROM jsonb_to_recordset($1::jsonb) AS a(entity_type text, entity_id text, action text, created_at text, before_value jsonb, after_value jsonb)
    ), labor_fee_confirmations(id, production_quote_id) AS (VALUES ('labor-a', 'quote-a'), ('labor-other', 'other')),
    supplier_contracts(id, production_quote_id) AS (VALUES ('contract-a', 'quote-a'), ('contract-other', 'other'))
    SELECT po.id, ${productionPushedAtSql} AS pushed_at
      FROM (VALUES ('a', '2026-11-01'::timestamptz, 'quote-a'), ('b', '2026-11-02'::timestamptz, 'quote-b'),
                   ('missing', '2026-11-12'::timestamptz, null), ('ambiguous', '2026-11-03'::timestamptz, null)) po(id, created_at, quote_id)
      CROSS JOIN LATERAL (SELECT po.quote_id AS id) current_pq
      ${productionPushTimeJoinsSql}
     ORDER BY ${productionDefaultOrderSql} LIMIT 2 OFFSET $2`, [JSON.stringify(events.map(([entity_type, entity_id, action, created_at, before_value, after_value]) => ({ entity_type, entity_id, action, created_at, before_value, after_value }))), offset])).rows
  try {
    await client.query('BEGIN READ ONLY')
    assert.deepEqual((await run()).map(row => row.id), ['missing', 'ambiguous'])
    add('production_order', 'a', 'production_order.create_manual', 1)
    add('production_order', 'b', 'production_order.create', 2)
    add('production_order', 'a', 'production_order.fields.save', 23)
    add('production_order', 'a', 'production_order.sync', 23)
    add('labor_fee_confirmation', 'labor-other', 'labor.approve', 23, { status: '老板审核' }, { status: '审核通过' })
    assert.deepEqual((await run()).map(row => row.id), ['b', 'a'])
    add('production_order', 'a', 'production_order.save_handler', 3, { handler_union_id: 'one' }, { handler_union_id: 'two' })
    assert.equal((await run())[0]!.pushed_at!.getUTCHours(), 3)
    add('production_order', 'a', 'production_order.save_handler', 23, { handler_union_id: 'two' }, { handler_union_id: 'two' })
    assert.equal((await run())[0]!.pushed_at!.getUTCHours(), 3)
    for (const [index, action] of ['submit_cad', 'confirm_cad', 'confirm_supplier', 'withdraw_submission', 'return_to_step', 'submit_mold_photos', 'confirm_mold', 'submit_sample_photos', 'confirm_sample', 'confirm_remake', 'void', 'confirm_void', 'mark_shipped'].entries()) {
      add('production_order', 'a', `production_order.${action}`, index + 3)
      assert.equal((await run())[0]!.pushed_at!.getUTCHours(), index + 3, action)
    }
    add('labor_fee_confirmation', 'labor-a', 'labor.submit_review', 17, { status: '报价处理' }, { status: '老板审核' })
    assert.equal((await run())[0]!.pushed_at!.getUTCHours(), 17)
    add('labor_fee_confirmation', 'labor-a', 'labor.fields.save', 23, { status: '老板审核' }, { status: '老板审核' })
    add('labor_fee_confirmation', 'labor-a', 'labor.urgent', 23)
    assert.equal((await run())[0]!.pushed_at!.getUTCHours(), 17)
    add('labor_fee_confirmation', 'labor-a', 'labor.approve', 18, { status: '老板审核' }, { status: '审核通过' })
    add('supplier_contract', 'contract-a', 'contract.export', 19, { status: '未下发' }, { status: '已下发' })
    assert.equal((await run())[0]!.pushed_at!.getUTCHours(), 19)
    add('supplier_contract', 'contract-a', 'contract.export', 23, { status: '已下发' }, { status: '已下发' })
    assert.equal((await run())[0]!.pushed_at!.getUTCHours(), 19, 're-download must not reorder')
    add('production_order', 'b', 'production_order.confirm_order', 19)
    assert.deepEqual((await run()).map(row => row.id), ['b', 'a'], 'ties keep stable creation/id order')
    const tail = await run(2)
    assert.deepEqual(tail.map(row => row.id), ['missing', 'ambiguous'])
    assert.ok(tail.every(row => row.pushed_at === null), 'no unrelated/ambiguous history or fabricated fallback')
    add('production_order', 'a', 'production_order.confirm_order', 20)
    assert.deepEqual((await run()).map(row => row.id), ['a', 'b'])
    events.pop() // A failed/rolled-back attempt leaves no committed workflow event.
    assert.deepEqual((await run()).map(row => row.id), ['b', 'a'])
  } finally {
    await client.query('ROLLBACK').catch(() => undefined)
    await client.end()
  }
})
