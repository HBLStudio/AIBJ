import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import type { Pool } from 'pg'
import {
  applyLaborBatchFinalResult,
  LABOR_BATCH_FINAL_RESULTS_MAX,
  parseLaborBatchFinalResultsBody,
  resolveLaborBatchFinalAmounts,
} from './labor-batch-final-results.js'
import { canBatchUpdateLaborFinalResults } from '../../shared/labor-actions.js'
import type { LaborQueryRow } from './labor-workspace-access.js'

test('batch final results body requires ids and at least one amount', () => {
  assert.deepEqual(parseLaborBatchFinalResultsBody(null), { ok: false, error: 'invalid_labor_fields' })
  assert.deepEqual(parseLaborBatchFinalResultsBody({ recordIds: [] }), { ok: false, error: 'record_ids_required' })
  assert.deepEqual(
    parseLaborBatchFinalResultsBody({ recordIds: ['labor-1'], finalPrice: '', finalPlateFee: '  ' }),
    { ok: false, error: 'labor_batch_final_results_empty' },
  )
  assert.deepEqual(
    parseLaborBatchFinalResultsBody({ recordIds: Array.from({ length: LABOR_BATCH_FINAL_RESULTS_MAX + 1 }, (_, index) => `id-${index}`) }),
    { ok: false, error: 'labor_batch_too_many' },
  )
  assert.deepEqual(parseLaborBatchFinalResultsBody({ recordIds: ['labor-1'], finalPrice: '-1' }), {
    ok: false,
    error: 'labor_final_price_invalid',
  })
  assert.deepEqual(parseLaborBatchFinalResultsBody({ recordIds: [' a ', 'a'], finalPrice: 0 }), {
    ok: true,
    recordIds: ['a'],
    amounts: { finalPrice: 0 },
    operation: 'set',
  })
  assert.deepEqual(parseLaborBatchFinalResultsBody({ recordIds: ['labor-1'], finalPlateFee: '12.50' }), {
    ok: true,
    recordIds: ['labor-1'],
    amounts: { finalPlateFee: 12.5 },
    operation: 'set',
  })
  assert.equal(
    parseLaborBatchFinalResultsBody({ recordIds: ['labor-1'], finalPrice: null, finalPlateFee: 8 }).ok,
    true,
  )
  assert.deepEqual(parseLaborBatchFinalResultsBody({ recordIds: ['labor-1'], finalPrice: '0.5', operation: 'add' }), {
    ok: true,
    recordIds: ['labor-1'],
    amounts: { finalPrice: 0.5 },
    operation: 'add',
  })
  assert.deepEqual(parseLaborBatchFinalResultsBody({ recordIds: ['labor-1'], finalPlateFee: 0.5, operation: 'sub' }), {
    ok: true,
    recordIds: ['labor-1'],
    amounts: { finalPlateFee: 0.5 },
    operation: 'sub',
  })
  assert.deepEqual(parseLaborBatchFinalResultsBody({ recordIds: ['labor-1'], finalPrice: 0, operation: 'add' }), {
    ok: false,
    error: 'labor_batch_delta_invalid',
  })
  assert.deepEqual(parseLaborBatchFinalResultsBody({ recordIds: ['labor-1'], finalPrice: 1, operation: 'mul' }), {
    ok: false,
    error: 'invalid_labor_fields',
  })
})

test('batch final results add/sub adjusts each current amount', () => {
  assert.deepEqual(
    resolveLaborBatchFinalAmounts({ final_price: '10', final_plate_fee: '2' }, { finalPrice: 0.5 }, 'add'),
    { ok: true, amounts: { finalPrice: 10.5 } },
  )
  assert.deepEqual(
    resolveLaborBatchFinalAmounts({ final_price: '10', final_plate_fee: '2' }, { finalPrice: 0.5 }, 'sub'),
    { ok: true, amounts: { finalPrice: 9.5 } },
  )
  assert.deepEqual(
    resolveLaborBatchFinalAmounts({ final_price: null, final_plate_fee: null }, { finalPrice: 0.5 }, 'add'),
    { ok: true, amounts: { finalPrice: 0.5 } },
  )
  assert.deepEqual(
    resolveLaborBatchFinalAmounts({ final_price: '0.3', final_plate_fee: '2' }, { finalPrice: 0.5 }, 'sub'),
    { ok: false, error: 'labor_final_price_invalid' },
  )
  assert.deepEqual(
    resolveLaborBatchFinalAmounts({ final_price: '10', final_plate_fee: '0.2' }, { finalPlateFee: 0.5 }, 'sub'),
    { ok: false, error: 'labor_final_plate_fee_invalid' },
  )
  assert.deepEqual(
    resolveLaborBatchFinalAmounts({ final_price: '10.1', final_plate_fee: '2' }, { finalPrice: 0.2 }, 'add'),
    { ok: true, amounts: { finalPrice: 10.3 } },
  )
  assert.deepEqual(
    resolveLaborBatchFinalAmounts({ final_price: '10', final_plate_fee: '2' }, { finalPrice: 88 }, 'set'),
    { ok: true, amounts: { finalPrice: 88 } },
  )
})

test('batch final price set and deltas preserve the third decimal', () => {
  assert.deepEqual(parseLaborBatchFinalResultsBody({ recordIds: ['labor-1'], finalPrice: '3.547' }), {
    ok: true, recordIds: ['labor-1'], amounts: { finalPrice: 3.547 }, operation: 'set',
  })
  assert.deepEqual(resolveLaborBatchFinalAmounts(
    { final_price: '3.547', final_plate_fee: '2.00' }, { finalPrice: 0.001, finalPlateFee: 0.01 }, 'add',
  ), { ok: true, amounts: { finalPrice: 3.548, finalPlateFee: 2.01 } })
  assert.deepEqual(resolveLaborBatchFinalAmounts(
    { final_price: '3.547', final_plate_fee: null }, { finalPrice: 0.001 }, 'sub',
  ), { ok: true, amounts: { finalPrice: 3.546 } })
  assert.deepEqual(resolveLaborBatchFinalAmounts(
    { final_price: '0.001', final_plate_fee: null }, { finalPrice: 0.001 }, 'sub',
  ), { ok: true, amounts: { finalPrice: 0 } })
  assert.deepEqual(resolveLaborBatchFinalAmounts(
    { final_price: '0.001', final_plate_fee: null }, { finalPrice: 0.002 }, 'sub',
  ), { ok: false, error: 'labor_final_price_invalid' })
})

test('batch final price accepts the same long decimal text as a single save', () => {
  for (const operation of ['set', 'add', 'sub']) {
    assert.deepEqual(parseLaborBatchFinalResultsBody({ recordIds: ['labor-1'], finalPrice: '0.01667', operation }), {
      ok: true, recordIds: ['labor-1'], amounts: { finalPrice: 0.017 }, operation,
    })
  }
  assert.deepEqual(resolveLaborBatchFinalAmounts(
    { final_price: '1.234', final_plate_fee: '2.00' }, { finalPrice: 0.017 }, 'add',
  ), { ok: true, amounts: { finalPrice: 1.251 } })
  assert.deepEqual(resolveLaborBatchFinalAmounts(
    { final_price: '1.234', final_plate_fee: '2.00' }, { finalPrice: 0.017 }, 'sub',
  ), { ok: true, amounts: { finalPrice: 1.217 } })
})

test('batch final results follows role-specific statuses', () => {
  assert.equal(canBatchUpdateLaborFinalResults(['boss']), true)
  assert.equal(canBatchUpdateLaborFinalResults(['super_admin']), true)
  assert.equal(canBatchUpdateLaborFinalResults(['quoter']), true)
  assert.equal(canBatchUpdateLaborFinalResults(['boss'], '老板审核'), true)
  assert.equal(canBatchUpdateLaborFinalResults(['boss'], '报价处理'), false)
  assert.equal(canBatchUpdateLaborFinalResults(['quoter'], '报价处理'), true)
  assert.equal(canBatchUpdateLaborFinalResults(['quoter'], '老板审核'), false)
  assert.equal(canBatchUpdateLaborFinalResults(['design_dev']), false)
  assert.equal(canBatchUpdateLaborFinalResults(['labor_fee_reader']), false)
  assert.equal(canBatchUpdateLaborFinalResults(['purchaser']), false)
})

function laborRow(overrides: Partial<LaborQueryRow> = {}): LaborQueryRow {
  return {
    id: 'labor-1',
    production_quote_id: 'pq-1',
    feishu_record_id: 'rec-labor-1',
    production_record_id: 'prod-1',
    supplier_name: '测试供应商',
    labor_type: '原始工费',
    labor_status: '老板审核',
    contract_status: '未下发',
    quoter_union_id: 'on-quoter',
    quoter_name: '报价员',
    purchaser_union_id: null,
    purchaser_name: null,
    final_amount: null,
    final_price: '10',
    final_plate_fee: '2',
    sync_status: 'synced',
    updated_at: '2026-09-16T00:00:00.000Z',
    created_at: '2026-09-01T00:00:00.000Z',
    fields: {},
    ...overrides,
  }
}

function mockPool(row: { labor_status: string | null; contract_status?: string | null; feishu_record_id?: string | null; production_quote_id?: string; final_price: string | number | null; final_plate_fee: string | number | null; missing?: boolean }) {
  const queries: Array<{ sql: string; params?: unknown[] }> = []
  const client = {
    async query(sql: string, params?: unknown[]) {
      queries.push({ sql, params })
      if (sql.includes('FOR UPDATE OF pq, l')) {
        return row.missing ? { rows: [], rowCount: 0 } : { rows: [row], rowCount: 1 }
      }
      if (sql.includes('FOR UPDATE OF l')) return { rows: [{ feishu_record_id: 'rec-labor-1' }], rowCount: 1 }
      if (sql.includes('COALESCE(MAX(version)')) return { rows: [{ version: 2 }], rowCount: 1 }
      if (sql.includes('INSERT INTO outbox_messages')) return { rows: [{ id: 'outbox-1' }], rowCount: 1 }
      return { rows: [], rowCount: 1 }
    },
    release() {},
  }
  return { pool: { connect: async () => client } as unknown as Pool, queries }
}

test('batch final results updates only provided local confirmation amounts', async () => {
  const { pool, queries } = mockPool({ labor_status: '老板审核', final_price: '10', final_plate_fee: '2' })
  await applyLaborBatchFinalResult(pool, laborRow(), { userId: 'user-boss' }, { finalPrice: 88 })
  const update = queries.find(({ sql }) => sql.includes('UPDATE labor_fee_confirmations'))
  assert.deepEqual(update?.params, ['labor-1', true, 88, false, null])
  assert.equal(queries.some(({ sql }) => sql.includes('UPDATE production_quotes')), false)
  assert.equal(queries.some(({ sql }) => sql.includes('INSERT INTO outbox_messages') && sql.includes('feishu.new_quote')), false)
  const audit = queries.find(({ sql }) => sql.includes('INSERT INTO audit_logs'))
  assert.equal(audit?.params?.[2], 'labor-1')
  assert.deepEqual(audit?.params?.[3], { confirmation: { 最终价格: '10', 最终版费: '2' } })
  assert.deepEqual(audit?.params?.[4], { confirmation: { 最终价格: '88', 最终版费: '2' } })
  const save = queries.find(({ sql }) => sql.includes('INSERT INTO labor_save_records'))
  assert.equal(save?.params?.[3], 'labor.fields.save')
  assert.equal(JSON.stringify(queries).includes('最终价格'), true)
  assert.equal(queries.some(({ sql }) => sql.includes('INSERT INTO outbox_messages')), false)
})

test('boss changing an issued contract amount marks it 已变更 and syncs only the status to Feishu', async () => {
  const { pool, queries } = mockPool({
    labor_status: '老板审核',
    contract_status: '已下发',
    feishu_record_id: 'rec-labor-1',
    production_quote_id: 'pq-1',
    final_price: '10',
    final_plate_fee: '2',
  })
  await applyLaborBatchFinalResult(pool, laborRow({ contract_status: '已下发' }), { userId: 'user-boss' }, { finalPrice: 11 })
  const contractStatusUpdate = queries.find(({ sql }) => sql.includes("SET contract_status = '已变更'"))
  assert.deepEqual(contractStatusUpdate?.params, ['pq-1', JSON.stringify({ 合同状态: '已变更' })])
  assert.equal(queries.some(({ sql }) => sql.includes("UPDATE supplier_contracts SET status = '已变更'")), true)
  const outbox = queries.find(({ sql, params }) => sql.includes('INSERT INTO outbox_messages') && params?.[0] === 'labor_fee_confirmation')
  assert.deepEqual(outbox?.params?.[2], { productionQuoteId: 'pq-1', recordId: 'rec-labor-1', fields: { 合同状态: '已变更' }, laborId: 'labor-1' })
  assert.equal(JSON.stringify(outbox?.params?.[2]).includes('最终价格'), false)
})

test('batch final results add writes the adjusted local amount', async () => {
  const { pool, queries } = mockPool({ labor_status: '老板审核', final_price: '10', final_plate_fee: '2' })
  await applyLaborBatchFinalResult(pool, laborRow(), { userId: 'user-boss' }, { finalPrice: 0.5 }, 'add')
  const update = queries.find(({ sql }) => sql.includes('UPDATE labor_fee_confirmations'))
  assert.deepEqual(update?.params, ['labor-1', true, 10.5, false, null])
  const audit = queries.find(({ sql }) => sql.includes('INSERT INTO audit_logs'))
  assert.deepEqual(audit?.params?.[4], { confirmation: { 最终价格: '10.5', 最终版费: '2' } })
})

test('batch final results sub rejects a negative result without writing', async () => {
  const { pool, queries } = mockPool({ labor_status: '老板审核', final_price: '0.3', final_plate_fee: '2' })
  await assert.rejects(
    () => applyLaborBatchFinalResult(pool, laborRow(), { userId: 'user-boss' }, { finalPrice: 0.5 }, 'sub'),
    /labor_final_price_invalid/,
  )
  assert.equal(queries.some(({ sql }) => sql.includes('UPDATE labor_fee_confirmations')), false)
  assert.equal(queries.some(({ sql }) => sql.includes('INSERT INTO audit_logs')), false)
})

test('batch final results can set an amount to zero without clearing the other field', async () => {
  const { pool, queries } = mockPool({ labor_status: '老板审核', final_price: '10', final_plate_fee: '2' })
  await applyLaborBatchFinalResult(pool, laborRow(), { userId: 'user-boss' }, { finalPlateFee: 0 })
  const update = queries.find(({ sql }) => sql.includes('UPDATE labor_fee_confirmations'))
  assert.deepEqual(update?.params, ['labor-1', false, null, true, 0])
})

test('batch final results rejects records that are not 老板审核', async () => {
  const { pool, queries } = mockPool({ labor_status: '审核通过', final_price: null, final_plate_fee: null })
  await assert.rejects(
    () => applyLaborBatchFinalResult(pool, laborRow({ labor_status: '审核通过' }), { userId: 'user-boss' }, { finalPrice: 1 }),
    /labor_edit_forbidden/,
  )
  assert.equal(queries.some(({ sql }) => sql.includes('UPDATE labor_fee_confirmations')), false)
  assert.equal(queries.some(({ sql }) => sql.includes('INSERT INTO audit_logs')), false)
})

test('quoter batch final results updates 报价处理 records', async () => {
  const { pool, queries } = mockPool({ labor_status: '报价处理', final_price: '10', final_plate_fee: '2' })
  await applyLaborBatchFinalResult(pool, laborRow({ labor_status: '报价处理' }), { userId: 'user-quoter' }, { finalPrice: 88 }, 'set', ['quoter'])
  const update = queries.find(({ sql }) => sql.includes('UPDATE labor_fee_confirmations'))
  assert.deepEqual(update?.params, ['labor-1', true, 88, false, null])
})

test('quoter batch final results cannot update 老板审核 records', async () => {
  const { pool, queries } = mockPool({ labor_status: '老板审核', final_price: '10', final_plate_fee: '2' })
  await assert.rejects(
    () => applyLaborBatchFinalResult(pool, laborRow(), { userId: 'user-quoter' }, { finalPrice: 88 }, 'set', ['quoter']),
    /labor_edit_forbidden/,
  )
  assert.equal(queries.some(({ sql }) => sql.includes('UPDATE labor_fee_confirmations')), false)
})

test('batch final results does not write Feishu confirmation amounts', () => {
  const source = fs.readFileSync(new URL('./labor-batch-final-results.ts', import.meta.url), 'utf8')
  const appSource = fs.readFileSync(new URL('./app.ts', import.meta.url), 'utf8')
  const workspaceSource = fs.readFileSync(new URL('./new-quote-workspaces.ts', import.meta.url), 'utf8')
  assert.match(source, /\/api\/labor-fee-confirmations\/batch\/final-results/)
  assert.match(source, /labor\.fields\.batch_save/)
  assert.match(source, /FOR UPDATE OF pq, l/)
  assert.match(appSource, /registerLaborBatchFinalResultsRoutes/)
  assert.doesNotMatch(workspaceSource, /batch\/final-results/)
  assert.match(source, /labor_edit_forbidden/)
  assert.match(source, /labor_status_mismatch/)
  assert.match(source, /insertLaborFeishuUpdate/)
  assert.match(source, /UPDATE production_quotes/)
  assert.match(source, /const fields = \{ 合同状态: '已变更' \}/)
  assert.doesNotMatch(source, /fields: \{[^}]*最终价格/)
})
