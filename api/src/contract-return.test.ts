import assert from 'node:assert/strict'
import test from 'node:test'
import { ContractReturnError, returnContractsForModification } from './contract-return.js'

type Query = { sql: string; params?: unknown[] }

function returnRow(overrides?: Record<string, unknown>) {
  return {
    contract_id: 'c1',
    business_id: 'HT202612070001',
    contract_status: '未下发',
    quote_contract_status: '未下发',
    contract_feishu_record_id: null,
    production_quote_id: 'pq1',
    labor_status: '审核通过',
    labor_id: 'l1',
    labor_business_id: 'GF202612070001',
    labor_feishu_record_id: null,
    production_order_id: 'po1',
    production_order_payload: { handlerId: 'on-follower' },
    production_order_workflow_status: '待合同下单',
    production_order_void_status: null,
    production_order_close_status: null,
    production_order_handler_union_id: 'on-follower',
    production_order_feishu_record_id: null,
    purchaser_union_id: 'on-buyer',
    effective_quoter_union_id: 'on-quoter',
    supplier_name: '测试供应商',
    quote_feishu_record_id: null,
    quote_payload: { fields: { 报价专属: 'quote' } },
    contract_payload: { fields: { 合同专属: 'contract' } },
    ...overrides,
  }
}

function fakePool(rows: Array<Record<string, unknown>>) {
  const queries: Query[] = []
  let auditSequence = 0
  const client = {
    async query(sql: string, params?: unknown[]) {
      queries.push({ sql, params })
      if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] }
      if (sql.includes('SELECT c.id AS contract_id')) return { rows }
      if (sql.startsWith('SELECT id FROM supplier_contracts')) return { rows: rows.map((row) => ({ id: row.contract_id })) }
      if (sql.startsWith('SELECT id FROM production_quotes')) return { rows: rows.map((row) => ({ id: row.production_quote_id })) }
      if (sql.startsWith('SELECT id FROM production_orders')) return { rows: rows.map((row) => ({ id: row.production_order_id })) }
      if (sql.startsWith('SELECT id FROM labor_fee_confirmations')) return { rows: rows.map((row) => ({ id: row.labor_id })) }
      if (sql.includes('INSERT INTO audit_logs')) {
        auditSequence += 1
        return { rows: [{ id: `audit-${auditSequence}` }] }
      }
      if (sql.includes('SELECT pq.feishu_record_id')) return { rows: [{ feishu_record_id: null }] }
      if (sql.includes('SELECT COALESCE(MAX(version), 0) + 1')) return { rows: [{ version: 1 }] }
      if (sql.includes('INSERT INTO notifications')) return { rows: [{ id: `notification-${queries.length}` }] }
      return { rows: [] }
    },
    release() {},
  }
  return { pool: { connect: async () => client } as never, queries }
}

const config = { PUBLIC_BASE_URL: 'https://pcm.example', WEB_BASE_URL: 'http://127.0.0.1:5174' }

test('contract return keeps contract fields, updates workflow and notifies purchaser and quoter', async () => {
  const row = returnRow()
  const { pool, queries } = fakePool([row])
  const result = await returnContractsForModification(pool, config, {
    recordIds: ['c1'],
    reason: '客户要求修改价格',
    actorUnionId: 'on-follower',
    actorName: '跟单员',
    actorUserId: 'user-follower',
  })
  assert.deepEqual(result.returned, [{ recordId: 'c1', contractId: 'c1', productionOrderId: 'po1' }])

  const loadQuery = queries.find(({ sql }) => sql.includes('SELECT c.id AS contract_id'))
  assert.match(loadQuery?.sql ?? '', /testRecordOwnerUnionId/)
  assert.match(loadQuery?.sql ?? '', /production_order_handler_union_id/)

  const orderUpdate = queries.find(({ sql }) => sql.startsWith('UPDATE production_orders'))
  assert.match(orderUpdate?.sql ?? '', /workflow_status = '待确认供应商'/)
  assert.equal((JSON.parse(String(orderUpdate?.params?.[1] ?? '{}')) as Record<string, unknown>).contractReturnPending, true)

  const contractUpdate = queries.find(({ sql }) => sql.startsWith('UPDATE supplier_contracts'))
  const contractFields = JSON.parse(String(contractUpdate?.params?.[1] ?? '{}')) as Record<string, unknown>
  assert.equal(contractFields.合同专属, 'contract')
  assert.equal(contractFields.合同状态, '已撤回')
  assert.equal('报价专属' in contractFields, false)
  assert.match(contractUpdate?.sql ?? '', /SET status = '已撤回'/)

  const quoteUpdate = queries.find(({ sql }) => sql.startsWith('UPDATE production_quotes'))
  assert.match(quoteUpdate?.sql ?? '', /labor_status = '退回跟单'/)
  assert.match(quoteUpdate?.sql ?? '', /contract_status = '已撤回'/)

  const laborUpdate = queries.find(({ sql }) => sql.startsWith('UPDATE labor_fee_confirmations'))
  assert.match(laborUpdate?.sql ?? '', /status = '退回跟单'/)

  const notifications = queries.filter(({ sql }) => sql.includes('INSERT INTO notifications'))
  assert.equal(notifications.length, 2)
  assert.deepEqual(notifications.map(({ params }) => params?.[0]).sort(), ['on-buyer', 'on-quoter'])
  const byType = new Map(notifications.map(({ params }) => [params?.[1], params]))
  assert.equal(byType.get('contract.return_modification')?.[6], 'https://pcm.example/supplier-contracts/HT202612070001')
  assert.equal(byType.get('labor.return_modification')?.[6], 'https://pcm.example/labor-fee/GF202612070001')
  const jobs = queries.filter(({ sql }) => sql.includes('INSERT INTO jobs'))
  assert.equal(jobs.length, 2)
  assert.deepEqual(queries.map(({ sql }) => sql).filter((sql) => sql === 'COMMIT'), ['COMMIT'])
})

test('contract return rejects another follower in a batch before writing anything', async () => {
  const first = returnRow()
  const second = returnRow({
    contract_id: 'c2',
    business_id: 'HT202612070002',
    production_quote_id: 'pq2',
    labor_id: 'l2',
    production_order_id: 'po2',
    production_order_handler_union_id: 'on-other',
  })
  const { pool, queries } = fakePool([first, second])
  await assert.rejects(
    () => returnContractsForModification(pool, config, {
      recordIds: ['c1', 'c2'],
      actorUnionId: 'on-follower',
      actorName: '跟单员',
      actorUserId: 'user-follower',
    }),
    (error: unknown) => error instanceof ContractReturnError && error.code === 'contract_not_found',
  )
  assert.equal(queries.some(({ sql }) => sql === 'ROLLBACK'), true)
  assert.equal(queries.some(({ sql }) => sql.startsWith('UPDATE ')), false)
  assert.equal(queries.some(({ sql }) => sql.includes('INSERT INTO notifications')), false)
})

test('closed, voided and close-pending orders cannot be returned', async () => {
  for (const [field, value, code] of [
    ['production_order_workflow_status', '已结单', 'contract_return_not_allowed'],
    ['production_order_void_status', '作废', 'contract_return_not_allowed'],
    ['production_order_close_status', '待审核', 'contract_return_close_pending'],
  ] as const) {
    const { pool } = fakePool([returnRow({ [field]: value })])
    await assert.rejects(
      () => returnContractsForModification(pool, config, {
        recordIds: ['c1'],
        actorUnionId: 'on-follower',
        actorName: '跟单员',
        actorUserId: 'user-follower',
      }),
      (error: unknown) => error instanceof ContractReturnError && error.code === code,
    )
  }
})

test('production selection resolves and locks only the linked contract before return', async () => {
  const { pool, queries } = fakePool([returnRow(), returnRow({ contract_id: 'c2', production_order_id: 'po2', production_quote_id: 'pq2' })])
  const result = await returnContractsForModification(pool, config, {
    recordIds: ['po2', 'po1', 'po2'], fromProduction: true, reason: '调整工费',
    actorUnionId: 'on-follower', actorName: '跟单员', actorUserId: 'user-follower',
  })
  assert.deepEqual(result.returned.map(row => row.contractId), ['c2', 'c1'])
  const lookups = queries.filter(({ sql }) => sql.includes('SELECT c.id AS contract_id'))
  assert.match(lookups[0].sql, /production_order\.production_order_id::text = ANY/)
  assert.deepEqual(lookups[0].params, [['po2', 'po1']])
  assert.deepEqual(lookups[1].params, [['c2', 'c1']])
  assert.equal(queries.filter(({ sql }) => sql.includes('INSERT INTO notifications')).length, 4)
})

test('a missing or ambiguous production contract rejects the entire batch without writes', async () => {
  for (const ambiguous of [false, true]) {
    const rows = [returnRow()]
    if (ambiguous) rows.push(returnRow({ contract_id: 'c2', production_order_id: 'po2' }), returnRow({ contract_id: 'c3', production_order_id: 'po2' }))
    const { pool, queries } = fakePool(rows)
    await assert.rejects(() => returnContractsForModification(pool, config, {
      recordIds: ['po1', 'po2'], fromProduction: true, reason: '调整工费',
      actorUnionId: 'on-follower', actorName: '跟单员', actorUserId: 'user-follower',
    }), (error: unknown) => error instanceof ContractReturnError && error.code === (ambiguous ? 'contract_return_not_allowed' : 'contract_not_found'))
    assert.equal(queries.at(-1)?.sql, 'ROLLBACK')
    assert.equal(queries.some(({ sql }) => /^\s*(UPDATE|INSERT)/.test(sql)), false)
  }
})

test('repeating a completed return does not duplicate notifications', async () => {
  const { pool, queries } = fakePool([returnRow({
    contract_status: '已撤回',
    quote_contract_status: '已撤回',
    labor_status: '退回跟单',
    production_order_workflow_status: '待确认供应商',
  })])
  const result = await returnContractsForModification(pool, config, {
    recordIds: ['c1'],
    actorUnionId: 'on-follower',
    actorName: '跟单员',
    actorUserId: 'user-follower',
  })
  assert.deepEqual(result.returned, [{ recordId: 'c1', contractId: 'c1', productionOrderId: 'po1' }])
  assert.equal(queries.some(({ sql }) => sql.startsWith('UPDATE ')), false)
  assert.equal(queries.some(({ sql }) => sql.includes('INSERT INTO notifications')), false)
  assert.equal(queries.some(({ sql }) => sql === 'COMMIT'), true)
})

test('contract return falls back to saved quote people when owner columns are empty', async () => {
  const { pool, queries } = fakePool([returnRow({
    purchaser_union_id: null,
    effective_quoter_union_id: null,
    production_order_payload: {},
    quote_payload: {
      fields: {
        采购员: [{ union_id: 'on-saved-purchaser', name: '采购员甲' }],
        报价员: [{ union_id: 'on-saved-quoter', name: '报价员甲' }],
      },
    },
  })])
  await returnContractsForModification(pool, config, {
    recordIds: ['c1'],
    actorUnionId: 'on-follower',
    actorName: '跟单员',
    actorUserId: 'user-follower',
  })
  const notifications = queries.filter(({ sql }) => sql.includes('INSERT INTO notifications'))
  assert.deepEqual(notifications.map(({ params }) => params?.[0]).sort(), ['on-saved-purchaser', 'on-saved-quoter'])
  assert.deepEqual(notifications.map(({ params }) => params?.[1]).sort(), ['contract.return_modification', 'labor.return_modification'])
})
