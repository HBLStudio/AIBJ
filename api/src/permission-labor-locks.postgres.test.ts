import assert from 'node:assert/strict'
import test from 'node:test'
import { transferFixture, other, postgresOnly, uuid } from '../test-helpers/labor-transfer-scope.js'
import { loadVisibleLaborRow } from './labor-workspace-access.js'
import { saveLaborDetailRows } from './labor-detail-save.js'
import { applyLaborBatchFinalResult } from './labor-batch-final-results.js'
import { ensureLaborBatchFinalRequest, insertLaborBatchFinalReceipt } from './labor-batch-final-requests.js'

test('labor related quote linking rechecks revoked authority after the target row lock', postgresOnly, async t => {
  const f = await transferFixture(t)
  const blocker = await f.pool.connect()
  try {
    await blocker.query('BEGIN')
    await blocker.query('SELECT id FROM labor_fee_confirmations WHERE id=$1 FOR UPDATE', [uuid(200)])
    const pending = Promise.resolve(f.request(`${uuid(200)}/related-quote`, other, { quoteRecordId: 'rec-transfer-0' }))
    await f.waitForLock()
    await blocker.query('UPDATE role_assignments SET is_active=false WHERE user_id=$1', [uuid(2)])
    await blocker.query('COMMIT')
    const response = await pending
    assert.notEqual(response.statusCode, 200, response.body)
    assert.equal((await f.pool.query('SELECT count(*) FROM labor_save_records')).rows[0].count, '0')
    assert.equal((await f.pool.query('SELECT payload FROM production_quotes WHERE id=$1', [uuid(100)])).rows[0].payload.fields.关联报价ID, undefined)
  } finally { await blocker.query('ROLLBACK'); blocker.release() }
})

test('labor detail save rechecks revoked authority after the final detail row lock', postgresOnly, async t => {
  const f = await transferFixture(t)
  const roles = new Set(['super_admin'] as const)
  const row = await loadVisibleLaborRow(f.pool, uuid(200), roles, other)
  assert.ok(row)
  const blocker = await f.pool.connect()
  try {
    await blocker.query('BEGIN')
    await blocker.query('SELECT labor_fee_confirmation_id FROM labor_detail_sets WHERE labor_fee_confirmation_id=$1 FOR UPDATE', [row.id])
    const pending = saveLaborDetailRows(f.pool, {
      session: { userId: uuid(2), unionId: other }, roles, row, body: { rows: [] },
    }).then(value => ({ value, error: null }), (error: Error) => ({ value: null, error: error.message }))
    await f.waitForLock()
    await blocker.query('UPDATE role_assignments SET is_active=false WHERE user_id=$1', [uuid(2)])
    await blocker.query('COMMIT')
    const result = await pending
    assert.equal(result.error, 'labor_status_changed', JSON.stringify(result))
    assert.equal((await f.pool.query('SELECT version FROM labor_detail_sets WHERE labor_fee_confirmation_id=$1', [row.id])).rows[0].version, 1)
    assert.equal((await f.pool.query('SELECT count(*) FROM labor_save_records')).rows[0].count, '0')
  } finally { await blocker.query('ROLLBACK'); blocker.release() }
})

test('a labor batch receipt cannot return an old successful result after lock-wait revocation', postgresOnly, async t => {
  const f = await transferFixture(t)
  await f.pool.query("UPDATE production_quotes SET labor_status='老板审核' WHERE id=$1", [uuid(100)])
  await f.pool.query("UPDATE labor_fee_confirmations SET status='老板审核' WHERE id=$1", [uuid(200)])
  await f.pool.query('CREATE TABLE labor_batch_final_requests (LIKE public.labor_batch_final_requests INCLUDING ALL)')
  await f.pool.query('CREATE TABLE labor_batch_final_receipts (LIKE public.labor_batch_final_receipts INCLUDING ALL)')
  const row = await loadVisibleLaborRow(f.pool, uuid(200), new Set(['super_admin']), other)
  assert.ok(row)
  const request = { requestId: uuid(900), recordIds: [row.id], unionId: other }
  const before = await f.pool.connect()
  try {
    await ensureLaborBatchFinalRequest(before, request, { finalPrice: 12 }, 'set')
    await insertLaborBatchFinalReceipt(before, request.requestId, row.id, { recordId: row.id, ok: true })
  } finally { before.release() }
  const blocker = await f.pool.connect()
  try {
    await blocker.query('BEGIN')
    await blocker.query('SELECT id FROM labor_fee_confirmations WHERE id=$1 FOR UPDATE', [row.id])
    const pending = applyLaborBatchFinalResult(f.pool, row, { userId: uuid(2), unionId: other }, { finalPrice: 12 }, 'set', ['super_admin'], request)
      .then(value => ({ value, error: null }), (error: Error) => ({ value: null, error: error.message }))
    await f.waitForLock()
    await blocker.query('UPDATE role_assignments SET is_active=false WHERE user_id=$1', [uuid(2)])
    await blocker.query('COMMIT')
    const result = await pending
    assert.equal(result.error, 'labor_edit_forbidden', JSON.stringify(result))
  } finally { await blocker.query('ROLLBACK'); blocker.release() }
})
