import assert from 'node:assert/strict'
import test from 'node:test'
import type { Pool } from 'pg'
import { increaseLaborFee, increaseQuotePayload } from './labor-increase.js'
import type { LaborQueryRow } from './labor-workspace-access.js'

test('increaseQuotePayload copies source fields, resets workflow status, and drops the old Feishu record id', () => {
  const payload = increaseQuotePayload({
    source: { app_token: 'base', table_id: 'tbl', record_id: 'rec-old' },
    fields: {
      工费类型: '原始工费',
      确认工费状态: '审核通过',
      合同状态: '已下发',
      工费: 1280,
      生产单记录ID: ['prod-rec-1'],
      供应商: '公式供应商',
    },
  })
  assert.deepEqual(payload.source, { app_token: 'base', table_id: 'tbl' })
  assert.equal('record_id' in (payload.source as Record<string, unknown>), false)
  assert.deepEqual(payload.fields, {
    工费类型: '涨价工费',
    确认工费状态: '报价处理',
    合同状态: '未下发',
    工费: 1280,
    供应商: '公式供应商',
  })
  assert.equal('生产单记录ID' in payload.fields, false)
})

function laborRow(): LaborQueryRow {
  return {
    id: 'labor-source',
    production_quote_id: 'pq-source',
    feishu_record_id: 'rec-source',
    production_record_id: 'prod-rec-1',
    supplier_name: '测试供应商',
    labor_type: '原始工费',
    labor_status: '审核通过',
    contract_status: '已下发',
    quoter_union_id: 'on-quoter',
    quoter_name: '报价员',
    purchaser_union_id: 'on-buyer',
    purchaser_name: '采购员',
    final_amount: 1280,
    final_price: 10,
    final_plate_fee: 2,
    sync_status: 'synced',
    updated_at: '2026-09-10T00:00:00.000Z',
    created_at: '2026-09-01T00:00:00.000Z',
    fields: {},
  }
}

test('increaseLaborFee copies a new local row and does not mutate the source quote or contract', async () => {
  const queries: Array<{ sql: string; params?: unknown[] }> = []
  const client = {
    async query(sql: string, params?: unknown[]) {
      queries.push({ sql, params })
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'quoter', workspace: 'labor' }] }
      if (sql.includes('FROM production_quotes') && sql.includes('FOR UPDATE')) {
        return {
          rows: [{
            id: 'pq-source',
            source_base_token: 'base',
            source_table_id: 'tbl',
            feishu_record_id: 'rec-source',
            production_record_id: 'prod-rec-1',
            primary_quoter_union_id: 'on-quoter',
            backup_quoter_union_id: null,
            effective_quoter_union_id: 'on-quoter',
            purchaser_union_id: 'on-buyer',
            supplier_name: '测试供应商',
            final_amount: 1280,
            payload: {
              source: { record_id: 'rec-source' },
              fields: { 工费: 1280, 生产单记录ID: ['prod-rec-1'], 供应商: '公式供应商' },
            },
            labor_status: '审核通过',
            labor_type: '原始工费',
            contract_status: '已下发',
          }],
        }
      }
      if (sql.includes('FROM production_orders')) {
        return {
          rows: [{
            id: 'po-source',
            quote_id: 'quote-1',
            quote_version: 1,
            handler_union_id: 'on-follow',
            payload: { sku: 'SKU-1', handlerId: 'on-follow', productionRequirements: '抛光' },
            salesperson_union_id: 'on-sales',
            sku: 'SKU-1',
            order_type: '大货',
          }],
        }
      }
      if (sql.includes('FROM labor_fee_confirmations') && sql.includes('FOR UPDATE')) {
        return { rows: [{ owner_id: 'owner-1', final_amount: 1280, final_price: 10, final_plate_fee: 2, snapshot: {} }] }
      }
      if (sql.includes('FROM supplier_contracts')) return { rows: [{ owner_id: 'purchaser-1' }] }
      if (sql.includes('INSERT INTO outbox_messages')) return { rows: [{ id: 'outbox-create' }] }
      return { rows: [], rowCount: 1 }
    },
    release() {},
  }
  const pool = { connect: async () => client } as unknown as Pool
  const result = await increaseLaborFee(pool, laborRow(), {
    userId: 'user-quoter',
    unionId: 'on-quoter',
    name: '报价员',
  }, ['quoter'])
  assert.match(result.laborId, /^[0-9a-f-]{36}$/)
  assert.match(result.productionQuoteId, /^[0-9a-f-]{36}$/)
  assert.notEqual(result.laborId, 'labor-source')
  assert.notEqual(result.productionQuoteId, 'pq-source')
  assert.deepEqual(
    { status: result.status, laborType: result.laborType, contractStatus: result.contractStatus },
    { status: '报价处理', laborType: '涨价工费', contractStatus: '未下发' },
  )
  assert.equal(queries.some(({ sql }) => sql.includes('UPDATE production_quotes')), false)
  assert.equal(queries.some(({ sql }) => sql.includes('UPDATE labor_fee_confirmations')), false)
  assert.equal(queries.some(({ sql }) => sql.includes('UPDATE supplier_contracts')), false)
  const orderInsert = queries.find(({ sql }) => sql.includes('INSERT INTO production_orders'))
  assert.equal(orderInsert?.params?.[6], 'on-sales')
  assert.equal(orderInsert?.params?.[7], 'SKU-1')
  assert.equal(orderInsert?.params?.[8], '大货')
  assert.equal(orderInsert?.params?.[9], 'po-source')
  const quoteInsert = queries.find(({ sql }) => sql.includes('INSERT INTO production_quotes'))
  assert.equal(Boolean(quoteInsert), true)
  assert.match(String(quoteInsert?.sql), /feishu_record_id[\s\S]*NULL/)
  assert.equal(quoteInsert?.params?.[3], '报价处理')
  assert.equal(quoteInsert?.params?.[4], '涨价工费')
  assert.equal(quoteInsert?.params?.[5], '未下发')
  assert.equal(quoteInsert?.params?.[10], '测试供应商')
  assert.equal(quoteInsert?.params?.[13], 'pq-source')
  assert.equal(quoteInsert?.params?.[14], result.productionOrderId)
  const copied = quoteInsert?.params?.[12] as { source?: Record<string, unknown>; fields?: Record<string, unknown> }
  assert.equal(copied.source?.record_id, undefined)
  assert.equal(copied.fields?.工费类型, '涨价工费')
  assert.equal(copied.fields?.生产单记录ID, undefined)
  const laborInsert = queries.find(({ sql }) => sql.includes('INSERT INTO labor_fee_confirmations'))
  assert.equal(laborInsert?.params?.[0], result.laborId)
  assert.equal(laborInsert?.params?.[1], result.productionQuoteId)
  assert.equal(laborInsert?.params?.[2], '报价处理')
  const details = queries.find(({ sql }) => sql.includes('INSERT INTO labor_detail_sets'))
  assert.equal(details?.params?.[0], result.laborId)
  assert.equal(details?.params?.[2], 'labor-source')
  const contractInsert = queries.find(({ sql }) => sql.includes('INSERT INTO supplier_contracts'))
  assert.equal(contractInsert?.params?.[0], result.productionQuoteId)
  assert.equal(contractInsert?.params?.[1], '未下发')
  const audit = queries.find(({ sql }) => sql.includes("'labor.increase_labor'"))
  assert.equal(audit?.params?.[2], result.laborId)
  assert.equal((audit?.params?.[3] as { contractStatus?: string }).contractStatus, '已下发')
  const outbox = queries.find(({ sql }) => sql.includes("'feishu.production_order.create'"))
  assert.equal(outbox?.params?.[0], result.productionOrderId)
  assert.equal((outbox?.params?.[1] as { orderId?: string }).orderId, result.productionOrderId)
  assert.equal(outbox?.params?.[2], `feishu.production_order.create:${result.productionOrderId}`)
  const job = queries.find(({ sql, params }) => sql.includes('INSERT INTO jobs') && params?.[1] === 'feishu.production_order.create')
  assert.equal((job?.params?.[0] as { orderId?: string }).orderId, result.productionOrderId)
})

test('increaseLaborFee requires a signed-in actor', async () => {
  const pool = { connect: async () => { throw new Error('should_not_connect') } } as unknown as Pool
  await assert.rejects(increaseLaborFee(pool, laborRow(), null, ['quoter']), /invalid_labor_action/)
})
