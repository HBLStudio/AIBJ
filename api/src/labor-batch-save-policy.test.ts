import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { registerLaborBatchFinalResultsRoutes } from './labor-batch-final-results.js'

test('batch final price checks the save permission before reading records or creating receipts', async () => {
  const calls: string[] = []
  const query = async (sql: string, params: unknown[] = []) => {
    calls.push(sql)
    if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'test-quoter', user_id: 'test-user' }] }
    if (sql.includes('FROM role_assignments')) return { rows: params.includes('labor.save') ? [] : [{ code: 'quoter' }] }
    return { rows: [] }
  }
  const pool = { query } as unknown as Pool
  const app = Fastify()
  await app.register(cookie)
  await registerLaborBatchFinalResultsRoutes(app, loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  try {
    const response = await app.inject({
      method: 'POST', url: '/api/labor-fee-confirmations/batch/final-results',
      headers: { cookie: 'test_session=test' },
      payload: { recordIds: ['labor-1'], finalPrice: 3.547, requestId: 'disabled-save' },
    })
    assert.equal(response.statusCode, 403, response.body)
    assert.equal(response.json().error, 'labor_edit_forbidden')
    assert.equal(calls.some(sql => sql.includes('labor_batch_final_requests')), false)
    assert.equal(calls.some(sql => sql.includes('FROM labor_fee_confirmations')), false)
  } finally { await app.close() }
})
