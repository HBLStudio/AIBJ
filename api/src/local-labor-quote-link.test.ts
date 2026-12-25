import assert from 'node:assert/strict'
import test from 'node:test'
import { ensureLocalLaborRecord } from './local-labor-record.js'
import { confirmProductionSupplier } from './production-order-submission.js'
import { SUPPLIER_ROSTER_NAME_FIELD } from '../../shared/reference-config.js'

const input = {
  order: {
    id: 'production-order', quoteId: 'source-quote', sku: 'ORIGINAL-SKU',
    orderType: '样品', handlerUnionId: 'on-follower', salespersonUnionId: 'on-sales',
    payload: { followerSku: 'CHANGED-SKU', followerRequirements: '跟单要求', material: 'S925' },
  },
  supplierName: '供应商', quoterUnionId: 'on-quoter',
  purchaserUnionId: 'on-purchaser', purchaserName: '采购员', needLaborConfirmation: true,
}

function fixture(options: {
  existing?: Record<string, unknown>; source?: Record<string, unknown> | null; failQuoteRead?: boolean
} = {}) {
  const calls: Array<{ sql: string; params?: unknown[] }> = []
  const client = { query: async (sql: string, params?: unknown[]) => {
    calls.push({ sql, params })
    if (sql.includes('SELECT id, name FROM users')) return { rows: [{ id: 'quoter-user', name: '报价员' }] }
    if (sql.includes('FROM production_quotes pq')) return { rows: options.existing ? [options.existing] : [] }
    if (sql.includes('FROM quotes')) {
      if (options.failQuoteRead) throw new Error('database_unavailable')
      return { rows: options.source === null ? [] : [options.source ?? { id: 'source-quote', feishu_record_id: 'rec-source' }] }
    }
    if (sql.includes('INSERT INTO production_quotes')) return { rows: [{ id: 'production-quote' }] }
    if (sql.includes('INSERT INTO labor_fee_confirmations')) return { rows: [{ id: 'labor' }] }
    return { rows: [] }
  } } as unknown as Parameters<typeof ensureLocalLaborRecord>[0]
  return { client, calls }
}

function writtenFields(calls: ReturnType<typeof fixture>['calls']) {
  const quote = calls.find(({ sql }) => sql.includes('INSERT INTO production_quotes') || sql.includes('UPDATE production_quotes'))!
  const raw = JSON.parse(String(quote.params?.[4]))
  const fields = raw.fields ?? raw
  const labor = calls.find(({ sql }) => sql.includes('INSERT INTO labor_fee_confirmations') || sql.includes('UPDATE labor_fee_confirmations'))!
  const snapshot = JSON.parse(String(labor.params?.[labor.sql.includes('INSERT INTO') ? 2 : 1]))
  const contract = calls.find(({ sql }) => sql.includes('INSERT INTO supplier_contracts'))!
  return { fields, snapshot: snapshot.fields, contract: JSON.parse(String(contract.params?.[2])).fields, labor }
}

for (const needLaborConfirmation of [true, false]) test(`source quote follows the production relationship after SKU changes, confirmation=${needLaborConfirmation}`, async () => {
  const { client, calls } = fixture()
  await ensureLocalLaborRecord(client, { ...input, needLaborConfirmation })
  const quote = calls.find(({ sql }) => sql.includes('INSERT INTO production_quotes'))!
  const fields = JSON.parse(String(quote.params?.[4])).fields
  assert.equal(fields.关联报价ID, 'rec-source')
  assert.equal(fields.SKU, 'CHANGED-SKU')
  const contract = calls.find(({ sql }) => sql.includes('INSERT INTO supplier_contracts'))!
  assert.equal(JSON.parse(String(contract.params?.[2])).fields.关联报价ID, 'rec-source')
  const read = calls.find(({ sql }) => sql.includes('FROM quotes'))!
  assert.deepEqual(read.params, ['source-quote'])
  assert.match(read.sql, /deleted_at IS NULL/)
  assert.doesNotMatch(read.sql, /SKU|ILIKE/)
  if (needLaborConfirmation) {
    const written = writtenFields(calls)
    assert.equal(written.snapshot.关联报价ID, 'rec-source')
    assert.match(written.labor.sql, /quote_id/)
    assert.equal(written.labor.params?.includes('source-quote'), true)
  } else {
    assert.equal(calls.some(({ sql }) => sql.includes('INSERT INTO labor_fee_confirmations')), false)
  }
  assert.equal(calls.some(({ sql }) => /INSERT INTO (labor_detail_sets|outbox_messages)/.test(sql)), false)
})

for (const preserveSavedDrafts of [true, false]) test(`resubmission preserves manually selected quote, drafts=${preserveSavedDrafts}`, async () => {
  const { client, calls } = fixture({
    existing: {
      id: 'production-quote', labor_id: 'labor', linked_quote_id: 'manual-quote',
      quote_payload: { fields: { 关联报价ID: 'rec-manual', 工费: 88 } },
      labor_snapshot: { fields: { 关联报价ID: 'rec-manual', 工费: 99 } },
      contract_payload: { fields: { 关联报价ID: 'rec-manual', 工费: 100 } },
    },
    source: { id: 'manual-quote', feishu_record_id: 'rec-manual' },
  })
  await ensureLocalLaborRecord(client, { ...input, preserveSavedDrafts })
  const written = writtenFields(calls)
  assert.equal(written.fields.关联报价ID, 'rec-manual')
  assert.equal(written.snapshot.关联报价ID, 'rec-manual')
  assert.equal(written.contract.关联报价ID, 'rec-manual')
  assert.equal(written.labor.params?.includes('manual-quote'), true)
  assert.equal(calls.some(({ sql }) => sql.includes('INSERT INTO labor_detail_sets')), false)
  if (preserveSavedDrafts) {
    assert.equal(written.fields.工费, 99)
    assert.equal(written.contract.工费, 100)
  }
})

test('resubmission fills a missing link on the same labor record', async () => {
  const { client, calls } = fixture({
    existing: { id: 'production-quote', labor_id: 'labor', quote_payload: { fields: { 工费: 12 } } },
  })
  await ensureLocalLaborRecord(client, { ...input, preserveSavedDrafts: true })
  assert.equal(writtenFields(calls).fields.关联报价ID, 'rec-source')
  assert.equal(writtenFields(calls).fields.工费, 12)
  assert.equal(calls.some(({ sql }) => sql.includes('INSERT INTO production_quotes')), false)
  assert.equal(calls.some(({ sql }) => sql.includes('INSERT INTO labor_fee_confirmations')), false)
})

for (const scenario of ['no-source', 'deleted-source', 'missing-feishu-id'] as const) test(`source boundary ${scenario} does not guess another quote`, async () => {
  const { client, calls } = fixture({ source: scenario === 'deleted-source' ? null : { id: 'source-quote', feishu_record_id: null } })
  await ensureLocalLaborRecord(client, {
    ...input, order: { ...input.order, quoteId: scenario === 'no-source' ? null : input.order.quoteId },
  })
  const written = writtenFields(calls)
  assert.equal(written.fields.关联报价ID ?? '', '')
  if (scenario === 'no-source') assert.equal(calls.some(({ sql }) => sql.includes('FROM quotes')), false)
  if (scenario === 'missing-feishu-id') assert.equal(written.labor.params?.includes('source-quote'), true)
})

test('source lookup failure aborts before changing labor data', async () => {
  const { client, calls } = fixture({ failQuoteRead: true })
  await assert.rejects(ensureLocalLaborRecord(client, input), /database_unavailable/)
  assert.equal(calls.some(({ sql }) => /^(INSERT|UPDATE)/.test(sql)), false)
})

test('supplier confirmation passes the persisted source quote instead of payload quote fields', async () => {
  const { client, calls } = fixture()
  const query = client.query.bind(client)
  client.query = (async (sql: string, params?: unknown[]) => {
    if (sql.includes('FROM reference_records r')) return { rows: [{
      payload: { fields: { [SUPPLIER_ROSTER_NAME_FIELD]: '供应商' } },
      purchaser_union_id: 'on-purchaser', purchaser_name: '采购员',
    }] }
    if (sql.includes('SELECT 1 FROM users')) return { rows: [{}] }
    return query(sql, params)
  }) as typeof client.query
  await confirmProductionSupplier(client, {
    id: 'production-order', quote_id: 'source-quote', feishu_record_id: null,
    order_type: '样品', handler_union_id: 'on-follower', salesperson_union_id: 'on-sales',
  } as Parameters<typeof confirmProductionSupplier>[1], {
    ...input.order.payload, quoteId: 'untrusted-payload-quote',
    finalConfirmationImages: [{ asset_id: 'supplier-final-image', name: '最终确认.jpg', content_type: 'image/jpeg' }],
  }, { supplier: '供应商', quoterUnionId: 'on-quoter', needLaborConfirmation: true }, 'on-follower')
  assert.equal(writtenFields(calls).fields.关联报价ID, 'rec-source')
  assert.deepEqual(calls.find(({ sql }) => sql.includes('FROM quotes'))?.params, ['source-quote'])
})

test('returned contract resubmission updates supplier and purchaser on the linked quote, labor and contract', async () => {
  const calls: Array<{ sql: string; params?: unknown[] }> = []
  const client = { query: async (sql: string, params?: unknown[]) => {
    calls.push({ sql, params })
    if (sql.includes('FROM reference_records r')) return { rows: [{
      payload: { fields: { [SUPPLIER_ROSTER_NAME_FIELD]: '新供应商' } },
      purchaser_union_id: 'new-purchaser', purchaser_name: '新采购员',
    }] }
    if (sql.includes('SELECT 1 FROM users')) return { rows: [{}] }
    return { rows: [] }
  } } as unknown as Parameters<typeof confirmProductionSupplier>[0]

  await confirmProductionSupplier(client, {
    id: 'production-order', quote_id: null, feishu_record_id: 'rec-production',
    order_type: '大货', handler_union_id: 'on-follower', salesperson_union_id: 'on-sales',
    workflow_status: '待确认供应商',
  } as Parameters<typeof confirmProductionSupplier>[1], {
    supplier: '原供应商', quoterUnionId: 'on-quoter', followerSku: 'FOLLOWER-SKU', followerRequirements: '跟单要求', contractReturnPending: true,
    finalConfirmationImages: [{ asset_id: 'final-image', name: '最终确认.jpg', content_type: 'image/jpeg' }],
  }, { supplier: '新供应商', quoterUnionId: 'on-quoter', needLaborConfirmation: true }, 'on-follower')

  const quote = calls.find(({ sql }) => sql.startsWith('UPDATE production_quotes') && sql.includes('SET labor_status'))!
  const labor = calls.find(({ sql }) => sql.startsWith('UPDATE labor_fee_confirmations'))!
  const contract = calls.find(({ sql }) => sql.startsWith('UPDATE supplier_contracts'))!
  assert.equal(quote.params?.[4], '新供应商')
  assert.equal(quote.params?.[5], 'new-purchaser')
  assert.equal(JSON.parse(String(labor.params?.[2])).供应商, '新供应商')
  assert.deepEqual(JSON.parse(String(labor.params?.[2])).采购员, [{ id: 'new-purchaser', id_type: 'union_id', name: '新采购员' }])
  assert.equal(contract.params?.[3], '新供应商')
  assert.equal(contract.params?.[4], 'new-purchaser')
  assert.equal(JSON.parse(String(contract.params?.[1])).供应商, '新供应商')
  assert.equal(JSON.parse(String(contract.params?.[1])).合同状态, '已撤回')
})

test('local contract return resubmission keeps saved prices and updates supplier, purchaser and contract data', async () => {
  const { client, calls } = fixture({
    existing: {
      id: 'production-quote', labor_id: 'labor', contract_id: 'contract', contract_status: '已下发',
      quote_payload: { fields: { 工费: 88, 报价备注: '原报价' } },
      labor_snapshot: { fields: { 工费: 99, 工费明细: [{ 费用: 3 }], 确认工费状态: '退回跟单' } },
      contract_payload: { fields: { 工费: 100, 合同备注: '原合同资料' } },
    },
  })
  const query = client.query.bind(client)
  client.query = (async (sql: string, params?: unknown[]) => {
    if (sql.includes('FROM reference_records r')) return { rows: [{
      payload: { fields: { [SUPPLIER_ROSTER_NAME_FIELD]: '新供应商' } },
      purchaser_union_id: 'on-purchaser', purchaser_name: '采购员',
    }] }
    if (sql.includes('SELECT 1 FROM users')) return { rows: [{}] }
    return query(sql, params)
  }) as typeof client.query

  await confirmProductionSupplier(client, {
    id: 'production-order', quote_id: 'source-quote', feishu_record_id: null,
    order_type: '样品', handler_union_id: 'on-follower', salesperson_union_id: 'on-sales',
    workflow_status: '待确认供应商',
  } as Parameters<typeof confirmProductionSupplier>[1], {
    ...input.order.payload, followerSku: 'FOLLOWER-RESUBMITTED',
    followerRequirements: '重新提交的生产要求',
    supplier: '原供应商', contractReturnPending: true, contractReturnPreviouslyIssued: true,
    finalConfirmationImages: [{ asset_id: 'supplier-final-image', name: '最终确认.jpg', content_type: 'image/jpeg' }],
  }, { supplier: '新供应商', quoterUnionId: 'on-quoter', needLaborConfirmation: true }, 'on-follower')

  const written = writtenFields(calls)
  assert.equal(written.fields.工费, 99)
  assert.deepEqual(written.fields.工费明细, [{ 费用: 3 }])
  assert.equal(written.fields.报价备注, '原报价')
  assert.equal(written.fields.SKU, 'FOLLOWER-RESUBMITTED')
  assert.equal(written.fields.生产要求, '重新提交的生产要求')
  assert.equal(written.fields.供应商, '新供应商')
  assert.deepEqual(written.fields.采购员, [{ id: 'on-purchaser', id_type: 'union_id', name: '采购员' }])
  assert.equal(written.contract.工费, 100)
  assert.equal(written.contract.合同备注, '原合同资料')
  assert.equal(written.contract.供应商, '新供应商')
  assert.equal(written.contract.合同状态, '已撤回')
})
