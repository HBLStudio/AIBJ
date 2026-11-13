import assert from 'node:assert/strict'
import test from 'node:test'
import { applyDesignSampleLaborMatch, copyDesignSampleLaborDetails, findLatestDesignSampleLabor } from './design-sample-labor-match.js'

test('selects latest approved design sample and keeps bulk operational fields', async () => {
  const calls: Array<{ sql: string; params?: unknown[] }> = []
  const match = await findLatestDesignSampleLabor({
    query: async <T extends Record<string, unknown>>(sql: string, params?: unknown[]) => {
      calls.push({ sql, params })
      return { rows: [{
        labor_id: 'sample-labor', production_quote_id: 'sample-quote',
        fields: { SKU: 'SKU-1', 材质: 'S925', 工费: 12, 数量: 1, 订单类型: ['样品'] },
        final_amount: '18.50', final_price: '12.00', approved_at: '2026-11-05T01:00:00.000Z',
      }] as unknown as T[] }
    },
  }, { sku: 'SKU-1', salespersonUnionId: 'sales-1', orderType: '大货', material: 'S925', recordScope: 'regular' })
  assert.equal(match?.sampleLaborId, 'sample-labor')
  assert.match(calls[0]?.sql ?? '', /labor\.approve/)
  assert.deepEqual(applyDesignSampleLaborMatch({
    SKU: 'SKU-1', 数量: 40, 下单数量: 40, 订单类型: ['大货'], 业务员: [{ id: 'sales-1' }], 确认工费状态: '报价处理',
  }, match!), {
    SKU: 'SKU-1', 材质: 'S925', 工费: 12, 数量: 40, 下单数量: 40, 订单类型: ['大货'], 业务员: [{ id: 'sales-1' }], 确认工费状态: '报价处理',
  })
})

test('does not query for samples when order is not bulk or is stainless steel', async () => {
  let count = 0
  const client = { query: async <T extends Record<string, unknown>>(_sql: string, _params?: unknown[]) => { count += 1; return { rows: [] as T[] } } }
  assert.equal(await findLatestDesignSampleLabor(client, { sku: 'SKU', salespersonUnionId: 'sales', orderType: '样品', material: 'S925' }), null)
  assert.equal(await findLatestDesignSampleLabor(client, { sku: 'SKU', salespersonUnionId: 'sales', orderType: '大货', material: '304不锈钢' }), null)
  assert.equal(count, 0)
})

test('creates normally without sample copying when the final target scope is unavailable', async () => {
  let queries = 0
  const client = { query: async <T extends Record<string, unknown>>() => { queries++; return { rows: [] as T[] } } }
  assert.equal(await findLatestDesignSampleLabor(client, {
    sku: 'SKU', salespersonUnionId: 'on-sales', orderType: '大货', material: 'S925',
  }), null)
  assert.equal(queries, 0)
})

test('accepts Feishu bulk option arrays and preserves record ids, approval dates and assigned people', async () => {
  let calls = 0
  const result = await findLatestDesignSampleLabor({ query: async <T extends Record<string, unknown>>() => { calls++; return { rows: [] as T[] } } }, {
    sku: 'SKU', salespersonUnionId: 'on-sales', orderType: [{ id: 'opt8j6VRYm' }], material: null, recordScope: 'regular',
  })
  assert.equal(calls, 1)
  assert.equal(result, null)
  assert.deepEqual(applyDesignSampleLaborMatch({ 报价单ID: 'bulk', 业务员: [{ id: 'on-sales' }] }, {
    fields: { 报价单ID: 'sample', 生产单记录ID: 'sample-production', 老板已确认的时间: 123, 合同导出时间: 456, 备份报价员: [{ id: 'on-other' }], 业务员: [{ id: 'on-other' }], 银价: 15 },
  }), { 报价单ID: 'bulk', 业务员: [{ id: 'on-sales' }], 银价: 15 })
})

test('copies an explicit empty detail snapshot once without overwriting an existing draft', async () => {
  const queries: Array<{ sql: string; params?: unknown[] }> = []
  const client = { query: async <T extends Record<string, unknown>>(sql: string, params?: unknown[]) => { queries.push({ sql, params }); return { rows: [] as T[] } } }
  const match = { sampleLaborId: 'sample', sampleProductionQuoteId: 'pq', approvedAt: null, fields: {}, finalAmount: null, finalPrice: null, finalPlateFee: null, detailRows: null }
  await copyDesignSampleLaborDetails(client, 'target', match)
  assert.equal(queries.length, 0)
  await copyDesignSampleLaborDetails(client, 'target', { ...match, detailRows: [] })
  assert.deepEqual(queries[0]?.params, ['target', '[]'])
  assert.match(queries[0]?.sql ?? '', /ON CONFLICT.*DO NOTHING/)
})
