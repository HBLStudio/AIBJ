import assert from 'node:assert/strict'
import test from 'node:test'
import type { Pool } from 'pg'
import { applyLaborAction } from './labor-actions.js'
import type { LaborQueryRow } from './labor-workspace-access.js'
import { TEST_RECORD_OWNER_UNION_ID } from '../../shared/test-records.js'

// Keep the real approval, role policy, requirement snapshot and save-record code.
// Only the unavailable database boundary is replaced; the PostgreSQL companion
// executes the same entry against migrated tables.
function fixture(options: {
  contractStatus?: string | null
  existing?: boolean
  deleted?: boolean
  deletion?: unknown
  finalAmount?: string | null
  testOwner?: boolean
  deny?: 'job' | 'policy'
  failInsert?: boolean
  supplier?: string | null
  sourceDeleted?: boolean
  sourceMissingAfterSave?: boolean
} = {}) {
  const sourcePayload = {
    source: { origin: 'legacy_labor_import', legacy_record_id: 'legacy-1' },
    fields: { SKU: '完整SKU-01', 数量: 2, 生产要求: '当前要求\n保留', 合同导出时间: null },
    ...(options.deletion !== undefined ? { contractWorkspaceDeletion: options.deletion } : {}),
    ...(options.testOwner ? { testRecordOwnerUnionId: TEST_RECORD_OWNER_UNION_ID } : {}),
  }
  const initial = {
    quote: {
      id: 'pq', production_quote_id: 'pq', labor_status: '老板审核', labor_type: '原始工费',
      contract_status: options.contractStatus === undefined ? '未下发' : options.contractStatus,
      supplier_name: options.supplier === undefined ? '当前供应商' : options.supplier, purchaser_union_id: 'current-buyer',
      effective_quoter_union_id: 'quoter', feishu_record_id: '', production_record_id: null,
      payload: sourcePayload, sync_status: 'synced',
    },
    labor: { id: 'labor', status: '老板审核', version: 7, urgent_at: null,
      final_price: '21.500', final_plate_fee: null,
      final_amount: options.finalAmount === undefined ? null : options.finalAmount },
    contracts: options.existing || options.deleted ? [{
      id: 'existing', production_quote_id: 'pq', status: '未下发', supplier_name: '原供应商',
      owner_id: 'original-owner', final_amount: '99.000',
      payload: { fields: { 备注: '合同编辑', 合同导出时间: 1790812800000 } },
      version: 12, deleted_at: options.deleted ? '2026-11-01' : null,
    }] : [] as Array<Record<string, unknown>>,
    audits: [] as unknown[][], saves: [] as unknown[][],
  }
  let state = structuredClone(initial)
  let snapshot = structuredClone(initial)
  const calls: string[] = []
  const query = async (sql: string, params: unknown[] = []) => {
    calls.push(sql)
    if (sql === 'BEGIN') { snapshot = structuredClone(state); return { rows: [] } }
    if (sql === 'ROLLBACK') { state = snapshot; return { rows: [] } }
    if (sql === 'COMMIT') return { rows: [] }
    if (sql.includes('SELECT DISTINCT po.id::text')) return { rows: [] }
    if (sql.includes('FOR UPDATE OF pq, l')) {
      return { rows: options.sourceDeleted && sql.includes('pq.deleted_at IS NULL') ? [] : [{ ...state.quote, ...state.labor }] }
    }
    if (sql.includes('FROM role_assignments')) {
      assert.ok(calls.some(value => value.includes('FROM supplier_contracts') && value.includes('FOR UPDATE')))
      return { rows: options.deny === 'job' || (options.deny === 'policy' && params[2] !== 'workspace.access')
        ? [] : [{ code: 'boss', workspace: 'labor' }] }
    }
    if (sql.includes('SELECT po.handler_union_id')) return { rows: [] }
    if (sql.includes('UPDATE production_quotes')) {
      state.quote.labor_status = String(params[1])
      if (params[3] !== null) state.quote.contract_status = String(params[3])
      Object.assign(state.quote.payload.fields, JSON.parse(String(params[4])))
      return { rows: [] }
    }
    if (sql.includes('UPDATE labor_fee_confirmations')) {
      state.labor.status = String(params[1]); state.labor.version++
      return { rows: [{ urgent_at: null }] }
    }
    if (sql.includes('UPDATE supplier_contracts')) {
      for (const contract of state.contracts) if (!contract.deleted_at) contract.status = params[1]
      return { rows: [] }
    }
    if (sql.includes('AS has_contract')) {
      if (options.sourceMissingAfterSave || options.sourceDeleted) return { rows: [] }
      return { rows: [{ ...state.quote, final_amount: state.labor.final_amount, has_contract: state.contracts.length > 0 }] }
    }
    if (sql.includes('INSERT INTO supplier_contracts')) {
      if (options.failInsert) throw new Error('contract_insert_failed')
      const [productionQuoteId, status, supplier, purchaser, amount, payload, syncStatus] = params
      if (state.contracts.some(contract => !contract.deleted_at)) return { rows: [] }
      state.contracts.push({ id: 'created', production_quote_id: productionQuoteId, status,
        supplier_name: supplier, owner_id: purchaser === 'current-buyer' ? 'current-buyer-id' : null,
        final_amount: amount, payload: JSON.parse(String(payload)), sync_status: syncStatus,
        version: 1, deleted_at: null })
      return { rows: [{ id: 'created' }] }
    }
    if (sql.includes('INSERT INTO audit_logs')) { state.audits.push(params); return { rows: [] } }
    if (sql.includes('INSERT INTO labor_save_records')) { state.saves.push(params); return { rows: [] } }
    if (sql.includes('FROM supplier_contracts') && sql.includes('FOR UPDATE')) return { rows: state.contracts }
    if (sql.includes('FROM labor_fee_confirmations') && sql.includes('FOR UPDATE OF l')) return { rows: [{ feishu_record_id: '' }] }
    if (sql.includes('MAX(version)')) return { rows: [{ version: 1 }] }
    if (sql.includes('FROM audit_logs')) return { rows: [{ contract_status: '未下发' }] }
    throw new Error(`Unexpected query: ${sql}`)
  }
  const pool = { connect: async () => ({ query, release() {} }) } as unknown as Pool
  // Deliberately stale input: creation must use the row read after locking.
  const row = { id: 'labor', production_quote_id: 'pq', fields: { 生产要求: '旧要求' },
    final_amount: '999', purchaser_union_id: 'stale-buyer' } as LaborQueryRow
  return {
    initial, calls, state: () => state,
    approve: (unionId = 'boss') => applyLaborAction(pool, row, { userId: 'boss-id', unionId, name: '审核人' }, 'approve', ''),
  }
}

for (const contractStatus of ['未下发', null]) {
  test(`approval creates a missing contract even when prior contract status is ${contractStatus}`, async () => {
    const f = fixture({ contractStatus })
    const result = await f.approve()
    assert.equal(result.status, '审核通过')
    assert.equal(f.state().contracts.length, 1, '审核成功后必须存在合同')
    const contract = f.state().contracts[0]
    assert.equal(contract.status, '未下发')
    assert.equal(contract.final_amount, null, '总额为空不能用最终价格或旧页面资料补值')
    assert.equal(contract.owner_id, 'current-buyer-id')
    assert.equal((contract.payload as typeof f.initial.quote.payload).fields.合同导出时间, null)
    assert.deepEqual(contract.payload, f.state().quote.payload)
    assert.equal(f.state().labor.final_price, '21.500')
    assert.equal(f.state().audits.length, 1)
    assert.equal(f.state().saves.length, 1)
    await assert.rejects(f.approve(), /invalid_labor_action/)
    assert.equal(f.state().contracts.length, 1)
  })
}

test('approval preserves an explicit zero amount', async () => {
  const f = fixture({ finalAmount: '0.000' })
  await f.approve()
  assert.equal(f.state().contracts[0]?.final_amount, '0.000')
})

test('a missing historical supplier stays blank rather than blocking contract creation', async () => {
  const f = fixture({ supplier: null })
  await f.approve()
  assert.equal(f.state().contracts[0]?.supplier_name, '')
})

for (const contractStatus of ['未下发', '已下发']) {
  test(`existing contract keeps saved business data during ${contractStatus} approval`, async () => {
    const f = fixture({ existing: true, contractStatus })
    await f.approve()
    assert.deepEqual(f.state().contracts, [{ ...f.initial.contracts[0],
      status: contractStatus === '已下发' ? '已变更' : '未下发' }])
  })
}

for (const options of [{ deleted: true }, { deletion: { batchId: 'reviewed-cleanup' } }]) {
  test(`approval never recreates a removed contract: ${JSON.stringify(options)}`, async () => {
    const f = fixture(options)
    await f.approve()
    assert.deepEqual(f.state().contracts, f.initial.contracts)
  })
}

for (const deny of ['job', 'policy'] as const) {
  test(`locked approval denies revoked ${deny} without creating a contract`, async () => {
    const f = fixture({ deny })
    await assert.rejects(f.approve(), /labor_action_forbidden/)
    assert.deepEqual(f.state(), f.initial)
    assert.equal(f.calls.at(-1), 'ROLLBACK')
    assert.equal(f.calls.some(sql => /^(UPDATE|INSERT)/.test(sql.trim())), false)
  })
}

test('test-source approval is hidden from another boss and allowed for its actual owner', async () => {
  const f = fixture({ testOwner: true })
  await assert.rejects(f.approve(), /labor_not_found/)
  assert.deepEqual(f.state(), f.initial)
  await f.approve(TEST_RECORD_OWNER_UNION_ID)
  assert.equal(f.state().contracts.length, 1)
  assert.equal((f.state().contracts[0].payload as typeof f.initial.quote.payload).testRecordOwnerUnionId, TEST_RECORD_OWNER_UNION_ID)
})

test('contract insert failure rolls back approval status, version and saved history', async () => {
  const f = fixture({ failInsert: true })
  await assert.rejects(f.approve(), /contract_insert_failed/)
  assert.deepEqual(f.state(), f.initial)
  assert.equal(f.calls.at(-1), 'ROLLBACK')
  assert.equal(f.calls.includes('COMMIT'), false)
})

test('approval refuses a deleted source after obtaining business locks without changing saved data', async () => {
  const f = fixture({ sourceDeleted: true })
  await assert.rejects(f.approve(), /invalid_labor_action/)
  assert.deepEqual(f.state(), f.initial)
  assert.equal(f.calls.some(sql => /^(UPDATE|INSERT)/.test(sql.trim())), false)
  assert.equal(f.calls.at(-1), 'ROLLBACK')
})

test('approval rolls back when its newly approved source cannot be loaded for contract creation', async () => {
  const f = fixture({ sourceMissingAfterSave: true })
  await assert.rejects(f.approve(), /invalid_labor_action/)
  assert.deepEqual(f.state(), f.initial)
  assert.equal(f.calls.at(-1), 'ROLLBACK')
  assert.equal(f.calls.includes('COMMIT'), false)
})
