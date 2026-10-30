import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import {
  applySkipLaborConfirmationToQuotes,
  assertSkipLaborConfirmationAllowed,
  productionPayloadSkipsLabor,
  resolveSkipLaborContractStatus,
  resolveSkipLaborInbound,
  skipLaborFeishuFields,
  skipLaborConfirmationAllowed,
} from './production-order-skip-labor.js'

test('skipping labor is limited to gold materials or 易发配件', () => {
  assert.equal(skipLaborConfirmationAllowed({ material: '18K', supplier: '其他供应商' }), true)
  assert.equal(skipLaborConfirmationAllowed({ material: 'S925', supplier: '易发配件' }), true)
  assert.equal(skipLaborConfirmationAllowed({ material: 'S925', supplier: '易发配件（含包装）' }), true)
  assert.equal(skipLaborConfirmationAllowed({ material: 'S925', supplier: '其他供应商' }), false)
  assert.throws(
    () => assertSkipLaborConfirmationAllowed({ material: '铜', supplier: '其他供应商' }),
    /production_order_labor_skip_unsupported/,
  )
})

test('payload skipLaborConfirmation is only true when explicitly set', () => {
  assert.equal(productionPayloadSkipsLabor({ skipLaborConfirmation: true }), true)
  assert.equal(productionPayloadSkipsLabor({ skipLaborConfirmation: false }), false)
  assert.equal(productionPayloadSkipsLabor({}), false)
  assert.equal(productionPayloadSkipsLabor(null), false)
})

test('skip labor inbound only auto-approves first create or Feishu lag on 审核通过', () => {
  assert.equal(resolveSkipLaborInbound({ skip: false, inboundLaborStatus: '报价处理' }), null)
  assert.deepEqual(
    resolveSkipLaborInbound({ skip: true, inboundLaborStatus: '报价处理' }),
    { laborStatus: '审核通过', contractStatus: '未下发', writeBack: true },
  )
  assert.deepEqual(
    resolveSkipLaborInbound({
      skip: true,
      existingLaborStatus: '审核通过',
      inboundLaborStatus: '报价处理',
      existingContractStatus: '未下发',
    }),
    { laborStatus: '审核通过', contractStatus: '未下发', writeBack: true },
  )
  assert.equal(
    resolveSkipLaborInbound({ skip: true, existingLaborStatus: '报价处理', inboundLaborStatus: '报价处理' }),
    null,
  )
  assert.equal(
    resolveSkipLaborInbound({ skip: true, inboundLaborStatus: '老板审核' }),
    null,
  )
  assert.equal(
    resolveSkipLaborInbound({
      skip: true,
      existingLaborStatus: '审核通过',
      inboundLaborStatus: '审核通过',
    }),
    null,
  )
})

test('skip labor keeps already issued contract status', () => {
  assert.equal(resolveSkipLaborContractStatus('已下发'), '已下发')
  assert.equal(resolveSkipLaborContractStatus(null, '已变更'), '已变更')
  assert.equal(resolveSkipLaborContractStatus(null, null), '未下发')
  assert.deepEqual(skipLaborFeishuFields('未下发'), { 确认工费状态: '审核通过', 合同状态: '未下发' })
})

test('skip labor updates local quotes and enqueues Feishu 审核通过', async () => {
  const queries: Array<{ sql: string; params?: unknown[] }> = []
  await applySkipLaborConfirmationToQuotes(
    {
      query: async (sql, params) => {
        queries.push({ sql, params })
        if (sql.includes('FROM production_quotes')) {
          return {
            rows: [{
              id: 'pq-1',
              feishu_record_id: 'rec-nq-1',
              labor_status: '报价处理',
              contract_status: null,
              labor_id: 'labor-1',
            }],
          }
        }
        if (sql.includes('INSERT INTO outbox_messages')) return { rows: [{ id: 'outbox-1' }] }
        return { rows: [] }
      },
    },
    'rec-prod-1',
  )
  const quoteUpdate = queries.find((item) => item.sql.includes('SET labor_status = \'审核通过\''))
  assert.equal(quoteUpdate?.params?.[1], '未下发')
  assert.equal(JSON.parse(String(quoteUpdate?.params?.[2] ?? '{}')).确认工费状态, '审核通过')
  assert.equal(queries.some((item) => item.sql.includes('UPDATE labor_fee_confirmations')), true)
  assert.equal(queries.some((item) => item.sql.includes('UPDATE supplier_contracts')), true)
  const cancelNotification = queries.find((item) => item.sql.includes("notification_type = 'labor.order_created'"))
  assert.match(cancelNotification?.sql ?? '', /feishu_status = 'not_applicable'/)
  assert.match(cancelNotification?.sql ?? '', /read_at = COALESCE\(read_at, now\(\)\)/)
  assert.deepEqual(cancelNotification?.params, ['labor-1'])
  assert.equal(
    queries.some((item) => item.sql.includes('INSERT INTO jobs') && item.params?.[1] === 'feishu.new_quote.update'),
    true,
  )
})

test('confirm supplier keeps skipLaborConfirmation while Feishu production fields stay out of the workbench', () => {
  const actions = fs.readFileSync(new URL('./production-order-actions.ts', import.meta.url), 'utf8')
  const submission = fs.readFileSync(new URL('./production-order-submission.ts', import.meta.url), 'utf8')
  assert.match(actions, /confirmProductionSupplier/)
  assert.match(submission, /needLaborConfirmation/)
  assert.match(submission, /production_order_labor_confirmation_required/)
  assert.match(submission, /applySkipLaborConfirmationToQuotes/)
  assert.match(actions, /skip_labor/)
  const inbound = fs.readFileSync(new URL('./production-order-inbound-sync.ts', import.meta.url), 'utf8')
  assert.match(inbound, /ignored: true/)
  assert.doesNotMatch(inbound, /productionPayloadSkipsLabor|INSERT INTO production_orders|UPDATE production_orders/)
})

test('skip labor refreshes entry time without rewriting already approved status', async () => {
  const queries: Array<{ sql: string; params?: unknown[] }> = []
  await applySkipLaborConfirmationToQuotes(
    {
      query: async (sql, params) => {
        queries.push({ sql, params })
        if (sql.includes('FROM production_quotes')) {
          return {
            rows: [{
              id: 'pq-2',
              feishu_record_id: 'rec-nq-2',
              labor_status: '审核通过',
              contract_status: '未下发',
              labor_id: 'labor-2',
            }],
          }
        }
        return { rows: [] }
      },
    },
    'rec-prod-2',
  )
  assert.equal(queries.some((item) => item.sql.includes('SET labor_status = \'审核通过\'')), false)
  const entry = queries.find((item) => item.sql.includes('SET payload = jsonb_set'))
  assert.equal(entry?.params?.[0], 'pq-2')
  assert.ok(Math.abs(JSON.parse(String(entry?.params?.[1])).合同模块进入时间 - Date.now()) < 5_000)
})
