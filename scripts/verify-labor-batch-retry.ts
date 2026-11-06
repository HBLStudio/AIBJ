import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Pool } from 'pg'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import type { AppConfig } from '../shared/config.js'
import type { LaborQueryRow } from '../api/src/labor-workspace-access.js'

// Deliberately no load-env import or DATABASE_URL fallback. Use an already migrated disposable database.
if (process.env.AIBJ_TEST_MODE !== '1' || process.env.NODE_ENV !== 'test') {
  throw new Error('Requires AIBJ_TEST_MODE=1 and NODE_ENV=test')
}
const connectionString = process.env.TEST_DATABASE_URL
if (!connectionString) throw new Error('TEST_DATABASE_URL is required')
const target = new URL(connectionString)
if (!['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname) || !/test/i.test(target.pathname)) {
  throw new Error('TEST_DATABASE_URL must identify a local disposable test database')
}
const { applyLaborBatchFinalResult, registerLaborBatchFinalResultsRoutes } = await import('../api/src/labor-batch-final-results.js')
const pool = new Pool({ connectionString, max: 12 })
const app = Fastify()
const actorId = randomUUID()
const unionId = `batch-probe-${randomUUID()}`
const otherActorId = randomUUID()
const otherUnionId = `batch-probe-${randomUUID()}`
const sessionId = randomUUID()
const otherSessionId = randomUUID()
const productionIds = [randomUUID(), randomUUID(), randomUUID()]
const laborIds = [randomUUID(), randomUUID(), randomUUID()]
const requestIds: string[] = []
const nextKey = () => { const key = randomUUID(); requestIds.push(key); return key }
const post = (body: object, session = sessionId) => app.inject({
  method: 'POST', url: '/api/labor-fee-confirmations/batch/final-results',
  headers: { cookie: `batch_probe=${session}` }, payload: body,
})
const amount = async (id: string) => Number((await pool.query('SELECT final_price FROM labor_fee_confirmations WHERE id = $1', [id])).rows[0].final_price)
const count = async (table: 'audit_logs' | 'labor_save_records' | 'labor_batch_final_receipts', id: string) => {
  const column = table === 'audit_logs' ? 'entity_id' : table === 'labor_save_records' ? 'labor_fee_confirmation_id' : 'labor_id'
  return Number((await pool.query(`SELECT count(*) FROM ${table} WHERE ${column} = $1`, [id])).rows[0].count)
}

try {
  for (const [id, identity, session] of [[actorId, unionId, sessionId], [otherActorId, otherUnionId, otherSessionId]]) {
    await pool.query("INSERT INTO users (id, feishu_union_id, name) VALUES ($1, $2, 'batch retry probe')", [id, identity])
    await pool.query("INSERT INTO role_assignments (user_id, role_id) SELECT $1, id FROM roles WHERE code = 'boss'", [id])
    await pool.query("INSERT INTO auth_sessions (id, union_id, name, expires_at) VALUES ($1, $2, 'batch retry probe', now() + interval '10 minutes')", [session, identity])
  }
  for (let index = 0; index < laborIds.length; index++) {
    await pool.query(
      `INSERT INTO production_quotes (id, source_base_token, source_table_id, feishu_record_id, labor_status, contract_status, payload)
       VALUES ($1, 'test-batch-retry', 'test-batch-retry', $2, '老板审核', '未下发', '{"fields":{"SKU":"TEST-BATCH-RETRY"}}')`,
      [productionIds[index], `rec-probe-${randomUUID()}`],
    )
    await pool.query('INSERT INTO labor_fee_confirmations (id, production_quote_id, final_price, final_plate_fee) VALUES ($1, $2, 10, 2)', [laborIds[index], productionIds[index]])
  }
  await app.register(cookie)
  await registerLaborBatchFinalResultsRoutes(app, { AUTH_SESSION_COOKIE: 'batch_probe' } as AppConfig, pool)
  const body = { requestId: nextKey(), recordIds: [laborIds[0]], finalPrice: 0.5, operation: 'add' }
  // Eight real clients race; then discard the response and replay after a workflow status change.
  const concurrent = await Promise.all(Array.from({ length: 8 }, () => post(body)))
  for (const response of concurrent) {
    assert.equal(response.statusCode, 200, response.body)
    assert.equal(response.json().ok, true, response.body)
  }
  assert.equal(await amount(laborIds[0]), 10.5)
  assert.equal(await count('audit_logs', laborIds[0]), 1)
  assert.equal(await count('labor_save_records', laborIds[0]), 1)
  assert.equal(await count('labor_batch_final_receipts', laborIds[0]), 1)
  await pool.query("UPDATE production_quotes SET labor_status = '审核通过' WHERE id = $1", [productionIds[0]])
  assert.deepEqual((await post(body)).json(), concurrent[0].json())
  assert.equal((await post({ ...body, finalPrice: 1 })).statusCode, 409)
  assert.equal((await post(body, otherSessionId)).statusCode, 409)
  assert.equal(await amount(laborIds[0]), 10.5)
  console.log('PASS concurrent duplicate / lost response replay / changed state / HTTP 409 content and identity')

  // One row succeeds and one is refused. The retry is a replay for the first row and a new write for the second.
  const partial = { requestId: nextKey(), recordIds: [laborIds[1], laborIds[0]], finalPrice: 0.5, operation: 'add' }
  const first = await post(partial)
  assert.deepEqual(first.json().results.map((item: { ok: boolean }) => item.ok), [true, false])
  assert.equal(await amount(laborIds[1]), 10.5)
  await pool.query("UPDATE production_quotes SET labor_status = '老板审核' WHERE id = $1", [productionIds[0]])
  assert.equal((await post(partial)).json().ok, true)
  assert.equal(await amount(laborIds[1]), 10.5)
  assert.equal(await amount(laborIds[0]), 11)
  assert.equal(await count('audit_logs', laborIds[1]), 1)
  console.log('PASS per-record partial success / original-body retry without repeating successful delta')

  // Inject a local persistence failure AFTER amount + audit writes; the actual PostgreSQL transaction must roll back.
  const rollbackKey = nextKey()
  const failingPool = {
    connect: async () => {
      const client = await pool.connect()
      return {
        query: (sql: string, values?: unknown[]) => {
          if (sql.includes('INSERT INTO labor_save_records')) throw new Error('probe save failure')
          return client.query(sql, values)
        },
        release: () => client.release(),
      }
    },
  } as unknown as Pool
  const request = { requestId: rollbackKey, recordIds: [laborIds[2]], unionId }
  const row = { id: laborIds[2], labor_status: '老板审核', fields: {} } as LaborQueryRow
  await assert.rejects(() => applyLaborBatchFinalResult(failingPool, row, { userId: actorId }, { finalPrice: 0.5 }, 'add', ['boss'], request), /probe save failure/)
  assert.equal(await amount(laborIds[2]), 10)
  assert.equal(await count('audit_logs', laborIds[2]), 0)
  assert.equal(await count('labor_batch_final_receipts', laborIds[2]), 0)
  await applyLaborBatchFinalResult(pool, row, { userId: actorId }, { finalPrice: 0.5 }, 'add', ['boss'], request)
  await applyLaborBatchFinalResult(pool, row, { userId: actorId }, { finalPrice: 0.5 }, 'add', ['boss'], request)
  assert.equal(await amount(laborIds[2]), 10.5)
  assert.equal(await count('audit_logs', laborIds[2]), 1)
  console.log('PASS rollback removes amount/audit/receipt; retry commits once')

  const alias = (await pool.query('SELECT feishu_record_id FROM production_quotes WHERE id = $1', [productionIds[2]])).rows[0].feishu_record_id
  const legacyAlias = await post({ recordIds: [alias], finalPlateFee: 8 })
  assert.equal(legacyAlias.json().results[0].recordId, alias, 'legacy result must preserve the requested record ID')
  const keyedAlias = { requestId: nextKey(), recordIds: [alias], finalPrice: 0.5, operation: 'add' }
  const aliasFirst = await post(keyedAlias)
  assert.equal(aliasFirst.json().ok, true, aliasFirst.body)
  await pool.query("UPDATE production_quotes SET labor_status = '报价处理' WHERE id = $1", [productionIds[2]])
  assert.deepEqual((await post(keyedAlias)).json(), aliasFirst.json(), 'alias replay remains available after status changes')
  assert.equal(await amount(laborIds[2]), 11)
  console.log('PASS legacy alias response identity and keyed alias replay')
  console.log(JSON.stringify({ laborIds, requestIds, note: 'Fixtures remain only in the disposable test database.' }))
} finally {
  await app.close()
  await pool.end()
}
