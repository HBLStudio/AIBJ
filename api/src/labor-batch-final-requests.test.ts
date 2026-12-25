import assert from 'node:assert/strict'
import test from 'node:test'
import type { Pool } from 'pg'
import { applyLaborBatchFinalResult, parseLaborBatchFinalResultsBody } from './labor-batch-final-results.js'
import { ensureLaborBatchFinalRequest } from './labor-batch-final-requests.js'
import type { LaborQueryRow } from './labor-workspace-access.js'

// Only SQL persistence is simulated; amount calculation, transactions, audit and receipts run production code.
function database() {
  let state = {
    final_price: 10, final_plate_fee: 2, sample_fee: 40, labor_status: '老板审核',
    supplier_name: '旧供应商', supplier_writes: 0, outbox_writes: 0,
    requests: {} as Record<string, { actor_union_id: string; request_hash: string }>,
    receipts: {} as Record<string, unknown>, audits: 0, saves: 0,
  }
  let snapshot = structuredClone(state)
  let failSave = false
  const client = {
    async query(sql: string, params: unknown[] = []) {
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'boss', workspace: 'labor' }] }
      if (sql === 'BEGIN') snapshot = structuredClone(state)
      else if (sql === 'ROLLBACK') state = snapshot
      else if (sql === 'COMMIT' || sql.includes('pg_advisory_xact_lock')) { /* transaction boundary */ }
      else if (sql.includes('SELECT DISTINCT po.id::text AS id')) return { rows: [] }
      else if (sql.includes('SELECT po.id, po.payload->>\'workflowEntry\'')) return { rows: [] }
      else if (sql.includes('INSERT INTO labor_batch_final_requests')) {
        state.requests[String(params[0])] ??= { actor_union_id: String(params[1]), request_hash: String(params[2]) }
      } else if (sql.includes('FROM labor_batch_final_requests')) {
        return { rows: [state.requests[String(params[0])]].filter(Boolean) }
      } else if (sql.includes('INSERT INTO labor_batch_final_receipts')) {
        state.receipts[`${params[0]}:${params[1]}`] = JSON.parse(String(params[2]))
      } else if (sql.includes('FROM labor_batch_final_receipts')) {
        const result = state.receipts[`${params[0]}:${params[1]}`]
        return { rows: result ? [{ result }] : [] }
      } else if (sql.includes('FOR UPDATE OF pq, l')) {
        return {
          rows: [{
            ...state,
            production_quote_id: 'pq-1',
            contract_status: '未下发',
            labor_type: '原始工费',
            purchaser_union_id: 'old-purchaser',
            feishu_record_id: 'rec-labor-1',
          }],
        }
      } else if (sql.includes('FROM reference_records r')) {
        return {
          rows: [{
            payload: { fields: { 供应商名称: '供应商甲', 采购员: 'new-purchaser' } },
            purchaser_union_id: 'new-purchaser',
            purchaser_name: '新采购员',
          }],
        }
      } else if (sql.startsWith('UPDATE production_quotes')) {
        state.supplier_name = String(params[1])
        state.supplier_writes++
      } else if (sql.includes('UPDATE production_orders')) {
        // This fixture has no production order.
      } else if (sql.includes('UPDATE labor_fee_confirmations SET snapshot')) {
        state.supplier_writes++
      } else if (sql.includes('UPDATE supplier_contracts')) {
        state.supplier_writes++
      } else if (sql.includes('INSERT INTO outbox_messages')) {
        state.outbox_writes++
        return { rows: [{ id: 'outbox-1' }], rowCount: 1 }
      } else if (sql.includes('INSERT INTO jobs')) {
        return { rows: [], rowCount: 1 }
      } else if (sql.includes('UPDATE labor_fee_confirmations')) {
        if (params[1]) state.final_price = Number(params[2])
        if (params[3]) state.final_plate_fee = Number(params[4])
        if (params[5]) state.sample_fee = Number(params[6])
      } else if (sql.includes('INSERT INTO audit_logs')) state.audits++
      else if (sql.includes('INSERT INTO labor_save_records')) {
        if (failSave) throw new Error('save unavailable')
        state.saves++
      } else if (sql.includes('COALESCE(MAX(version)')) return { rows: [{ version: state.saves + 1 }] }
      else if (sql.includes('FOR UPDATE OF l')) return { rows: [{ feishu_record_id: null }] }
      else throw new Error(`Unexpected SQL: ${sql}`)
      return { rows: [], rowCount: 1 }
    },
    release() {},
  }
  return {
    pool: { connect: async () => client, query: client.query } as unknown as Pool,
    state: () => state,
    failSave: (value: boolean) => { failSave = value },
  }
}

const row = { id: 'labor-1', production_quote_id: 'pq-1', fields: {}, labor_status: '老板审核' } as LaborQueryRow
const session = { userId: 'user-1', unionId: 'union-1' }
const request = { requestId: 'batch-operation-1', recordIds: ['labor-1'], unionId: 'union-1' }

test('lost response replay adds once and returns the original successful receipt even after approval', async () => {
  const db = database()
  const first = await applyLaborBatchFinalResult(db.pool, row, session, { finalPrice: 0.5 }, 'add', ['boss'], request)
  db.state().labor_status = '审核通过'
  const second = await applyLaborBatchFinalResult(db.pool, row, session, { finalPrice: 0.5 }, 'add', ['boss'], request)
  assert.equal(db.state().final_price, 10.5)
  assert.deepEqual(second, first)
  assert.equal(db.state().audits, 1)
  assert.equal(db.state().saves, 1)
  assert.equal(Object.keys(db.state().receipts).length, 1)
})

test('same operation key with changed content or union identity is rejected before a second write', async () => {
  const db = database()
  await applyLaborBatchFinalResult(db.pool, row, session, { finalPrice: 0.5 }, 'add', ['boss'], request)
  for (const [amount, identity] of [[1, 'union-1'], [0.5, 'union-2']] as const) {
    await assert.rejects(
      () => applyLaborBatchFinalResult(db.pool, row, session, { finalPrice: amount }, 'add', ['boss'], { ...request, unionId: identity }),
      /labor_batch_request_conflict/,
    )
  }
  assert.equal(db.state().final_price, 10.5)
  assert.equal(db.state().audits, 1)
})

test('rollback leaves no receipt or partial amount; retry commits exactly once', async () => {
  const db = database()
  db.failSave(true)
  await assert.rejects(() => applyLaborBatchFinalResult(db.pool, row, session, { finalPrice: 0.5 }, 'add', ['boss'], request), /save unavailable/)
  assert.equal(db.state().final_price, 10)
  assert.equal(Object.keys(db.state().receipts).length, 0)
  db.failSave(false)
  await applyLaborBatchFinalResult(db.pool, row, session, { finalPrice: 0.5 }, 'add', ['boss'], request)
  await applyLaborBatchFinalResult(db.pool, row, session, { finalPrice: 0.5 }, 'add', ['boss'], request)
  assert.equal(db.state().final_price, 10.5)
  assert.equal(db.state().audits, 1)
})

test('explicit new key repeats the intentional delta; original record set belongs to key content', async () => {
  const db = database()
  await applyLaborBatchFinalResult(db.pool, row, session, { finalPrice: 0.5 }, 'add', ['boss'], request)
  await assert.rejects(
    () => applyLaborBatchFinalResult(db.pool, row, session, { finalPrice: 0.5 }, 'add', ['boss'], { ...request, recordIds: ['labor-1', 'labor-2'] }),
    /labor_batch_request_conflict/,
  )
  await applyLaborBatchFinalResult(db.pool, row, session, { finalPrice: 0.5 }, 'add', ['boss'], { ...request, requestId: 'batch-operation-2' })
  assert.equal(db.state().final_price, 11)
  assert.equal(db.state().audits, 2)
})

test('request key is validated while old unkeyed requests remain accepted', () => {
  for (const requestId of ['', ' ', 123, 'x'.repeat(129)]) {
    assert.deepEqual(parseLaborBatchFinalResultsBody({ recordIds: ['labor-1'], finalPrice: 1, requestId }), {
      ok: false, error: 'labor_batch_request_id_invalid',
    })
  }
  assert.equal(parseLaborBatchFinalResultsBody({ recordIds: ['labor-1'], finalPrice: 1 }).ok, true)
})

test('supplier participates in the request hash and changed supplier is rejected before a second write', async () => {
  const stored = new Map<string, { actor_union_id: string; request_hash: string }>()
  const inserts: unknown[][] = []
  const client = {
    async query(sql: string, params: unknown[] = []) {
      if (sql.includes('INSERT INTO labor_batch_final_requests')) {
        inserts.push(params)
        const requestId = String(params[0])
        if (!stored.has(requestId)) stored.set(requestId, { actor_union_id: String(params[1]), request_hash: String(params[2]) })
      }
      if (sql.includes('FROM labor_batch_final_requests')) {
        const value = stored.get(String(params[0]))
        return { rows: value ? [value] : [] }
      }
      return { rows: [] }
    },
  }
  const request = { requestId: 'supplier-hash-1', recordIds: ['labor-1'], unionId: 'union-1' }
  await ensureLaborBatchFinalRequest(client, request, {}, 'set', '供应商甲')
  await assert.rejects(
    () => ensureLaborBatchFinalRequest(client, request, {}, 'set', '供应商乙'),
    /labor_batch_request_conflict/,
  )
  assert.equal(inserts.length, 2)
  assert.notEqual(inserts[0]?.[2], inserts[1]?.[2])
})

test('replaying the same supplier body returns the original receipt without repeating linked writes', async () => {
  const db = database()
  const supplierRequest = { ...request, requestId: 'supplier-replay-1' }
  const change = { amounts: {}, supplier: '供应商甲' } as never
  const first = await applyLaborBatchFinalResult(db.pool, row, session, change, 'set', ['boss'], supplierRequest)
  db.state().labor_status = '审核通过'
  const second = await applyLaborBatchFinalResult(db.pool, row, session, change, 'set', ['boss'], supplierRequest)
  assert.deepEqual(second, first)
  assert.equal(db.state().supplier_name, '供应商甲')
  assert.equal(db.state().supplier_writes, 3)
  assert.equal(db.state().outbox_writes, 1)
  assert.equal(db.state().audits, 1)
  assert.equal(db.state().saves, 1)
})

test('a keyed alias preserves the caller record ID while deduplicating on the canonical labor row', async () => {
  const db = database()
  const aliasRequest = { ...request, recordIds: ['rec-alias'], recordId: 'rec-alias' }
  const first = await applyLaborBatchFinalResult(db.pool, row, session, { finalPrice: 0.5 }, 'add', ['boss'], aliasRequest)
  assert.equal(first.recordId, 'rec-alias')
  const replay = await applyLaborBatchFinalResult(db.pool, row, session, { finalPrice: 0.5 }, 'add', ['boss'], aliasRequest)
  assert.deepEqual(replay, first)
  assert.equal(db.state().final_price, 10.5)
  assert.equal(Object.keys(db.state().receipts)[0], 'batch-operation-1:labor-1')
})

test('sampleFee participates in request hash and replays add once', async () => {
  const db = database()
  const sampleRequest = { ...request, requestId: 'sample-fee-replay-1' }
  const first = await applyLaborBatchFinalResult(db.pool, row, session, { sampleFee: 5 }, 'add', ['boss'], sampleRequest)
  const second = await applyLaborBatchFinalResult(db.pool, row, session, { sampleFee: 5 }, 'add', ['boss'], sampleRequest)
  assert.deepEqual(second, first)
  assert.equal(db.state().sample_fee, 45)
  assert.equal(db.state().audits, 1)
  await assert.rejects(
    () => applyLaborBatchFinalResult(db.pool, row, session, { sampleFee: 6 }, 'add', ['boss'], sampleRequest),
    /labor_batch_request_conflict/,
  )
})
