import '../shared/load-env.js'
import assert from 'node:assert/strict'
import { Client } from 'pg'
import { productionWorkflowEvents, productionWorkflowEventsSql, productionSourceSkipLaborSql } from '../api/src/production-workflow-events.js'
import { productionWorkflowSteps, productionWorkflowStepEvent } from '../shared/production-workflow-steps.js'
import { productionCurrentQuoteLateralSql } from '../api/src/production-order-list-query.js'
import { productionListStatus } from '../api/src/production-order-fields.js'
import { productionIsVoid } from '../shared/production-order-workflow.js'

// All fixtures are CTE values; this script never creates or modifies DB rows.
const client = new Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000, query_timeout: 15000 })
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required')
const schemas = {
  production_orders: 'id text, feishu_record_id text, create_method text, source_production_order_id text, deleted_at timestamptz, payload jsonb',
  production_quotes: 'id text, production_order_id text, production_record_id text, deleted_at timestamptz, contract_status text, effective_quoter_union_id text, purchaser_union_id text',
  labor_fee_confirmations: 'id text, production_quote_id text',
  supplier_contracts: 'id text, production_quote_id text, deleted_at timestamptz',
  audit_logs: 'id text, action text, entity_type text, entity_id text, actor_id text, acting_as_role text, before_value jsonb, after_value jsonb, created_at timestamptz',
  users: 'id text, feishu_union_id text, name text, avatar_url text',
}
type Fixture = Partial<Record<keyof typeof schemas, Array<Record<string, unknown>>>>
const order = (id: string, extra: Record<string, unknown> = {}) => ({ id, create_method: 'manual', payload: {}, ...extra })
const quote = (id: string, orderId: string | null, extra: Record<string, unknown> = {}) => ({ id, production_order_id: orderId, contract_status: '已下发', ...extra })
let sequence = 0
const audit = (action: string, entityType: string, entityId: string, actor: string, before: unknown = {}, after: unknown = {}) => ({
  id: String(++sequence).padStart(5, '0'), action, entity_type: entityType, entity_id: entityId,
  acting_as_role: actor, before_value: before, after_value: after, created_at: '2026-10-24T08:00:00Z',
})
async function readFixture(fixture: Fixture, id: string) {
  const values: unknown[] = []
  const ctes = Object.entries(schemas).map(([name, schema]) => {
    values.push(JSON.stringify(fixture[name as keyof Fixture] ?? []))
    return name + ' AS (SELECT * FROM jsonb_to_recordset($' + values.length + '::jsonb) AS x(' + schema + '))'
  })
  values.push(id)
  const result = await client.query('WITH ' + ctes.join(', ') + ' SELECT ' + productionWorkflowEventsSql('po') + ' AS events, '
    + productionSourceSkipLaborSql('po') + ' AS source_skip FROM production_orders po WHERE po.id = $' + values.length, values)
  assert.equal(result.rows.length, 1)
  return { events: productionWorkflowEvents(result.rows[0].events), sourceSkip: result.rows[0].source_skip }
}

await client.connect()
try {
  await client.query('BEGIN TRANSACTION READ ONLY')
  await client.query("SET LOCAL statement_timeout = '15s'")
  assert.equal((await client.query('SHOW transaction_read_only')).rows[0].transaction_read_only, 'on')
  const associations: Fixture = {
    production_orders: [order('direct', { feishu_record_id: 'shared-rec' }), order('ambiguous'), order('fallback', { feishu_record_id: 'fallback-rec' }), order('deleted'), order('deleted-contract')],
    production_quotes: [
      quote('q-direct', 'direct'), quote('q-stale', null, { production_record_id: 'shared-rec' }),
      quote('q-deleted', 'direct', { deleted_at: '2026-10-01' }),
      quote('q-a', 'ambiguous'), quote('q-b', 'ambiguous'),
      quote('q-fallback', null, { production_record_id: 'fallback-rec' }),
      quote('q-old-direct', 'fallback', { deleted_at: '2026-10-01' }),
      quote('q-only-deleted', 'deleted', { deleted_at: '2026-10-01' }), quote('q-cd', 'deleted-contract'),
    ],
    labor_fee_confirmations: ['q-direct', 'q-stale', 'q-deleted', 'q-a', 'q-b', 'q-fallback', 'q-old-direct', 'q-only-deleted'].map((id) => ({ id: 'l-' + id, production_quote_id: id })),
    supplier_contracts: [{ id: 'c-deleted', production_quote_id: 'q-cd', deleted_at: '2026-10-01' }],
    audit_logs: [
      ...['q-direct', 'q-stale', 'q-deleted', 'q-a', 'q-b', 'q-fallback', 'q-old-direct', 'q-only-deleted'].map((id) => audit('labor.approve', 'labor_fee_confirmation', 'l-' + id, id)),
      audit('contract.export', 'supplier_contract', 'c-deleted', 'deleted-contract', { status: '未下发' }, { status: '已下发' }),
    ],
  }
  assert.deepEqual((await readFixture(associations, 'direct')).events.map((event) => event.actorName), ['q-direct'])
  assert.deepEqual((await readFixture(associations, 'ambiguous')).events, [])
  assert.deepEqual((await readFixture(associations, 'fallback')).events.map((event) => event.actorName), ['q-fallback'])
  assert.deepEqual((await readFixture(associations, 'deleted')).events, [])
  assert.deepEqual((await readFixture(associations, 'deleted-contract')).events, [])
  const exports = await readFixture({
    production_orders: [order('export')], production_quotes: [quote('q', 'export')],
    supplier_contracts: [{ id: 'c', production_quote_id: 'q' }],
    audit_logs: [
      audit('contract.export', 'supplier_contract', 'c', 'first', { status: '未下发' }, { status: '已下发' }),
      audit('contract.export', 'supplier_contract', 'c', 'download', { status: '已下发' }, { status: '已下发' }),
      audit('contract.export', 'supplier_contract', 'c', 'reissue', { status: '已变更' }, { status: '已下发' }),
      audit('contract.export', 'supplier_contract', 'c', 'download-again', { status: '已下发' }, { status: '已下发' }),
    ],
  }, 'export')
  assert.deepEqual(exports.events.map((event) => event.actorName), ['first', 'reissue'])
  const phases = await readFixture({
    production_orders: [order('sample'), order('bulk', { create_method: 'sample_to_bulk', source_production_order_id: 'sample', payload: { skipLaborConfirmation: true } })],
    audit_logs: [
      audit('production_order.confirm_supplier', 'production_order', 'sample', 'sample-actor'),
      audit('production_order.confirm_supplier', 'production_order', 'bulk', 'bulk-actor'),
      audit('production_order.confirm_cad', 'production_order', 'sample', 'cad-actor', {}, { cad_result: '作废' }),
    ],
  }, 'bulk')
  assert.equal(phases.sourceSkip, false)
  assert.deepEqual(phases.events.map((event) => event.phase), ['sample', 'bulk', 'sample'])
  assert.equal(phases.events[2].cadResult, '作废')
  const deletedSource = await readFixture({
    production_orders: [order('source', { deleted_at: '2026-10-01' }), order('bulk', { create_method: 'sample_to_bulk', source_production_order_id: 'source' })],
    audit_logs: [audit('production_order.confirm_supplier', 'production_order', 'source', 'deleted-source')],
  }, 'bulk')
  assert.deepEqual(deletedSource.events, [])
  assert.equal(deletedSource.sourceSkip, null)
  console.log('Read-only SQL fixtures: 8 scenarios passed')

  const latestContract = (issued: boolean) => "(SELECT json_build_object('createdAt', a.created_at, 'actorUnionId', u.feishu_union_id) FROM supplier_contracts c JOIN audit_logs a ON a.entity_type = 'supplier_contract' AND a.entity_id = c.id AND a.action = 'contract.export' LEFT JOIN users u ON u.id = a.actor_id WHERE c.production_quote_id = current_pq.id AND c.deleted_at IS NULL "
    + (issued ? "AND a.before_value->>'status' IN ('未下发', '已变更') AND a.after_value->>'status' = '已下发' " : '') + 'ORDER BY a.created_at DESC, a.id DESC LIMIT 1)'
  const actual = await client.query('SELECT po.id, po.workflow_status, po.order_type, po.create_method, po.cad_result, po.payload, po.void_status, po.remake_result, po.handler_union_id, po.sample_result, '
    + productionWorkflowEventsSql('po') + ' AS events, ' + productionSourceSkipLaborSql('po')
    + ' AS source_skip, ' + latestContract(true) + ' AS last_issue, ' + latestContract(false) + ' AS last_export FROM production_orders po '
    + productionCurrentQuoteLateralSql('po') + " WHERE po.deleted_at IS NULL AND po.create_method <> 'excel'")
  let contractIssues = 0
  let cadVoids = 0
  let returns = 0
  let repeatedExportsExcluded = 0
  for (const row of actual.rows) {
    const events = productionWorkflowEvents(row.events)
    assert.ok(events.filter((event) => event.action === 'contract.export').every((event) => ['未下发', '已变更'].includes(event.beforeStatus ?? '') && event.afterStatus === '已下发'))
    const lastCurrentIssue = events.filter((event) => event.action === 'contract.export' && event.phase !== 'sample').at(-1)
    assert.equal(lastCurrentIssue?.createdAt, row.last_issue?.createdAt)
    if (row.last_issue) assert.equal(lastCurrentIssue?.actorUnionId, row.last_issue.actorUnionId)
    if (row.last_issue && row.last_export && Date.parse(row.last_export.createdAt) > Date.parse(row.last_issue.createdAt)) repeatedExportsExcluded++
    const status = productionListStatus({
      createMethod: row.create_method, workflowStatus: row.workflow_status, handlerUnionId: row.handler_union_id,
      voided: productionIsVoid({ workflowStatus: row.workflow_status, voidStatus: row.void_status, remakeResult: row.remake_result }),
      complete: row.workflow_status === '已完成', cadResult: row.cad_result, orderType: row.order_type, sampleResult: row.sample_result,
    })
    const steps = productionWorkflowSteps(status, row.order_type, {
      createMethod: row.create_method, cadResult: row.cad_result, workflowEvents: events,
      skipLaborConfirmation: row.payload?.skipLaborConfirmation === true, sourceSkipLaborConfirmation: row.source_skip,
    })
    for (const step of steps) {
      const event = productionWorkflowStepEvent(step, events)
      if (step.key.endsWith('contract') && event) contractIssues++
      if (step.key.endsWith('cad-review') && event?.cadResult === '作废') {
        assert.equal(step.tone, 'danger')
        cadVoids++
      }
      if (step.key === 'void' && event?.remakeResult === '确认退货') returns++
    }
  }
  console.log(JSON.stringify({ readOnly: true, ordersChecked: actual.rows.length, repeatedExportsExcluded, contractNodesWithRealIssue: contractIssues, cadVoidNodesVerified: cadVoids, returnNodesVerified: returns }))
} finally {
  await client.query('ROLLBACK').catch(() => {})
  await client.end()
}
