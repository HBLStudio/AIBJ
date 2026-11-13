import assert from 'node:assert/strict'
import test from 'node:test'
import { loadConfig } from '../../shared/config.js'
import { buildApp } from './app.js'

for (const afterAction of ['submit_review', 'approve']) {
  test(`quote next ${afterAction} recognizes the current business ID and returns a business ID`, async () => {
    const pool = {
      query: async (sql: string, values?: unknown[]) => {
        if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_admin', user_id: 'admin-id', name: '测试管理员', avatar_url: null, acting_as_role: null }] }
        if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'super_admin' }] }
        if (sql.includes('FROM quotes q') && sql.includes('LIMIT 1')) {
          assert.match(sql, /business_record_ids/)
          assert.match(sql, /module = 'quotation'/)
          assert.match(sql, /q\.id = \(SELECT bri\.record_id FROM business_record_ids bri/)
          assert.match(sql, /bri\.business_id = \$\d+/)
          assert.match(sql, /SELECT COALESCE\(\(SELECT bri\.business_id/)
          assert.ok(values?.includes('BJ202610290001'))
          return { rows: [{ record_id: 'BJ202610290002' }] }
        }
        throw new Error(`Unexpected query: ${sql}`)
      },
    } as never
    const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
    try {
      const response = await app.inject({ method: 'GET', url: `/api/workflow/next?recordType=quote&currentRecordId=BJ202610290001&afterAction=${afterAction}`, headers: { cookie: 'test_session=session-test' } })
      assert.equal(response.statusCode, 200)
      assert.deepEqual(response.json(), { recordId: 'BJ202610290002' })
    } finally {
      await app.close()
    }
  })

  test(`labor next ${afterAction} excludes the current business ID and returns a business ID`, async () => {
    const pool = {
      query: async (sql: string, values?: unknown[]) => {
        if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_admin', user_id: 'admin-id', name: '测试管理员', avatar_url: null, acting_as_role: null }] }
        if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'super_admin' }] }
        if (sql.includes('FROM labor_fee_confirmations l') && sql.includes('LIMIT 1')) {
          assert.match(sql, /module = 'labor'/)
          assert.match(sql, /OR \(SELECT bri\.business_id[^\n]+bri\.record_id = l\.id\) = \$\d+/)
          assert.match(sql, /l\.id <> current_labor\.id/)
          assert.match(sql, /SELECT COALESCE\(\(SELECT bri\.business_id/)
          assert.ok(values?.includes('GF202610290001'))
          return { rows: [{ record_id: 'GF202610290002' }] }
        }
        throw new Error(`Unexpected query: ${sql}`)
      },
    } as never
    const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
    try {
      const response = await app.inject({ method: 'GET', url: `/api/workflow/next?recordType=laborFee&currentRecordId=GF202610290001&afterAction=${afterAction}`, headers: { cookie: 'test_session=session-test' } })
      assert.equal(response.statusCode, 200)
      assert.deepEqual(response.json(), { recordId: 'GF202610290002' })
    } finally {
      await app.close()
    }
  })
}
