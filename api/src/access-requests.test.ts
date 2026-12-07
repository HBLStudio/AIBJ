import assert from 'node:assert/strict'
import test from 'node:test'
import { loadConfig } from '../../shared/config.js'
import { buildApp } from './app.js'
import { handleAccessRequestCardAction } from './access-requests.js'
import { assignLocalRole, grantRequestedRole, type AccessRequestRow } from './access-request-store.js'

const REQUEST_ID = '11111111-1111-4111-8111-111111111111'
const pendingRow: AccessRequestRow = {
  id: REQUEST_ID,
  applicant_union_id: 'on_applicant',
  applicant_name: '测试申请人',
  role_code: 'sales',
  role_name: '业务员',
  status: 'pending',
  reviewer_union_id: null,
  reviewer_name: null,
  reviewed_at: null,
  grant_status: null,
  feishu_message_id: null,
  created_at: new Date('2026-09-11T02:00:00.000Z'),
  updated_at: new Date('2026-09-11T02:00:00.000Z'),
}

function mockPool(queryImpl: (sql: string, params?: unknown[]) => Promise<{ rows: unknown[]; rowCount?: number }>) {
  const query = async (sql: string, params?: unknown[]) => queryImpl(sql, params)
  return {
    query,
    connect: async () => ({
      query,
      release() {},
    }),
  }
}

test('access request routes require an authenticated session', async () => {
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791' }), null)
  const meta = await app.inject({ method: 'GET', url: '/api/access-requests/meta' })
  assert.equal(meta.statusCode, 401)
  const created = await app.inject({ method: 'POST', url: '/api/access-requests', payload: { roleCode: 'sales' } })
  assert.equal(created.statusCode, 401)
  await app.close()
})

test('meta returns contacts, requestable roles and pending state', async () => {
  const pool = mockPool(async (sql) => {
    if (sql.includes('FROM auth_sessions')) {
      return { rows: [{ union_id: 'on_applicant', name: '测试申请人', avatar_url: null, user_id: 'user-id', acting_as_role: null }] }
    }
    if (sql.includes('JOIN roles r ON r.id = ra.role_id') && sql.includes('u.feishu_union_id = $1')) {
      return { rows: [{ code: 'order_follower' }] }
    }
    if (sql.includes('DISTINCT ON (u.name)')) {
      return { rows: [{ name: '黄彬琳', union_id: 'on_admin' }, { name: '王沈翔', union_id: 'on_wang' }] }
    }
    if (sql.includes('FROM access_requests') && sql.includes('ORDER BY created_at DESC')) {
      return { rows: [pendingRow] }
    }
    throw new Error(`Unexpected query: ${sql}`)
  })
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool as never)
  const response = await app.inject({ method: 'GET', url: '/api/access-requests/meta', headers: { cookie: 'test_session=session-test' } })
  assert.equal(response.statusCode, 200)
  const body = response.json() as { canApply: boolean; contacts: Array<{ name: string }>; latest: { status: string }; roles: Array<{ code: string }> }
  assert.equal(body.canApply, false)
  assert.deepEqual(body.contacts.map((item) => item.name), ['黄彬琳', '王沈翔'])
  assert.equal(body.latest.status, 'pending')
  assert.equal(body.roles.some((role) => role.code === 'sales'), true)
  assert.equal(body.roles.some((role) => role.code === 'order_follower'), true)
  assert.equal(body.roles.some((role) => role.code === 'super_admin'), false)
  await app.close()
})

test('rejects applications from users who already have a web workspace role', async () => {
  const pool = mockPool(async (sql) => {
    if (sql.includes('FROM auth_sessions')) {
      return { rows: [{ union_id: 'on_sales', name: '业务员', avatar_url: null, user_id: 'user-id', acting_as_role: null }] }
    }
    if (sql.includes('JOIN roles r ON r.id = ra.role_id')) return { rows: [{ code: 'sales' }] }
    throw new Error(`Unexpected query: ${sql}`)
  })
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool as never)
  const response = await app.inject({
    method: 'POST',
    url: '/api/access-requests',
    headers: { cookie: 'test_session=session-test' },
    payload: { roleCode: 'quoter' },
  })
  assert.equal(response.statusCode, 409)
  assert.equal(response.json().error, 'access_request_already_has_role')
  await app.close()
})

test('creates a pending request and enqueues a review card job', async () => {
  const queries: Array<{ sql: string; params?: unknown[] }> = []
  const pool = mockPool(async (sql, params) => {
    queries.push({ sql, params })
    if (sql.includes('FROM auth_sessions')) {
      return { rows: [{ union_id: 'on_applicant', name: '测试申请人', avatar_url: null, user_id: 'user-id', acting_as_role: null }] }
    }
    if (sql.includes('JOIN roles r ON r.id = ra.role_id') && sql.includes('u.feishu_union_id = $1')) return { rows: [] }
    if (sql.includes('FROM access_requests') && sql.includes('ORDER BY created_at DESC')) return { rows: [] }
    if (sql.includes('u.name = $1 OR r.code = \'super_admin\'')) return { rows: [{ union_id: 'on_admin', name: '黄彬琳' }] }
    if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] }
    if (sql.includes('INSERT INTO access_requests')) {
      return { rows: [{ ...pendingRow, role_code: 'order_follower', role_name: '跟单员' }] }
    }
    if (sql.includes('INSERT INTO jobs')) return { rows: [] }
    throw new Error(`Unexpected query: ${sql}`)
  })
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool as never)
  const response = await app.inject({
    method: 'POST',
    url: '/api/access-requests',
    headers: { cookie: 'test_session=session-test' },
    payload: { roleCode: 'order_follower' },
  })
  assert.equal(response.statusCode, 201)
  assert.equal(response.json().request.status, 'pending')
  assert.equal(response.json().request.roleCode, 'order_follower')
  assert.equal(queries.some((item) => item.sql.includes('INSERT INTO jobs') && item.params?.[1] === 'feishu.access_request.review_card'), true)
  await app.close()
})

test('card action approve updates the request and enqueues grant', async () => {
  const queries: Array<{ sql: string; params?: unknown[] }> = []
  const pool = mockPool(async (sql, params) => {
    queries.push({ sql, params })
    if (sql.includes('FROM access_requests WHERE id')) return { rows: [pendingRow] }
    if (sql.includes('AS is_super_admin')) return { rows: [{ name: '黄彬琳', is_super_admin: true }] }
    if (sql.includes('u.name = $1 OR r.code = \'super_admin\'')) return { rows: [{ union_id: 'on_admin', name: '黄彬琳' }] }
    if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] }
    if (sql.includes('UPDATE access_requests')) {
      return { rows: [{ ...pendingRow, status: 'approved', reviewer_union_id: 'on_admin', reviewer_name: '黄彬琳', grant_status: 'pending' }] }
    }
    if (sql.includes('INSERT INTO jobs')) return { rows: [] }
    throw new Error(`Unexpected query: ${sql}`)
  })
  const response = await handleAccessRequestCardAction(pool as never, {
    header: { event_id: 'evt-1', event_type: 'card.action.trigger' },
    event: {
      operator: { union_id: 'on_admin' },
      action: { value: { action: 'approve', requestId: REQUEST_ID } },
    },
  })
  assert.equal(response.toast.type, 'success')
  assert.match(response.toast.content, /已同意/)
  assert.equal(queries.some((item) => item.sql.includes('INSERT INTO jobs') && item.params?.[1] === 'feishu.access_request.grant'), true)
})

test('card action reject notifies the applicant and ignores unauthorized operators', async () => {
  const unauthorized = mockPool(async (sql) => {
    if (sql.includes('FROM access_requests WHERE id')) return { rows: [pendingRow] }
    if (sql.includes('AS is_super_admin')) return { rows: [{ name: '路人', is_super_admin: false }] }
    if (sql.includes('u.name = $1 OR r.code = \'super_admin\'')) return { rows: [{ union_id: 'on_admin', name: '黄彬琳' }] }
    throw new Error(`Unexpected query: ${sql}`)
  })
  const denied = await handleAccessRequestCardAction(unauthorized as never, {
    header: { event_id: 'evt-denied', event_type: 'card.action.trigger' },
    event: { operator: { union_id: 'on_stranger' }, action: { value: { action: 'approve', requestId: REQUEST_ID } } },
  })
  assert.equal(denied.toast.type, 'error')

  const queries: Array<{ sql: string; params?: unknown[] }> = []
  const pool = mockPool(async (sql, params) => {
    queries.push({ sql, params })
    if (sql.includes('FROM access_requests WHERE id')) return { rows: [pendingRow] }
    if (sql.includes('AS is_super_admin')) return { rows: [{ name: '黄彬琳', is_super_admin: true }] }
    if (sql.includes('u.name = $1 OR r.code = \'super_admin\'')) return { rows: [{ union_id: 'on_admin', name: '黄彬琳' }] }
    if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] }
    if (sql.includes('UPDATE access_requests')) {
      return { rows: [{ ...pendingRow, status: 'rejected', reviewer_union_id: 'on_admin', reviewer_name: '黄彬琳' }] }
    }
    if (sql.includes('INSERT INTO jobs')) return { rows: [] }
    throw new Error(`Unexpected query: ${sql}`)
  })
  const rejected = await handleAccessRequestCardAction(pool as never, {
    header: { event_id: 'evt-2', event_type: 'card.action.trigger' },
    event: { operator: { union_id: 'on_admin' }, action: { value: { action: 'reject', requestId: REQUEST_ID } } },
  })
  assert.equal(rejected.toast.type, 'success')
  assert.match(rejected.toast.content, /已拒绝/)
  assert.equal(queries.some((item) => item.sql.includes('INSERT INTO jobs') && item.params?.[1] === 'feishu.access_request.notify_decision'), true)
})

test('webhook accepts card.action.trigger after token verification', async () => {
  const pool = mockPool(async (sql) => {
    if (sql.includes('FROM access_requests WHERE id')) return { rows: [pendingRow] }
    if (sql.includes('AS is_super_admin')) return { rows: [{ name: '黄彬琳', is_super_admin: true }] }
    if (sql.includes('u.name = $1 OR r.code = \'super_admin\'')) return { rows: [{ union_id: 'on_admin', name: '黄彬琳' }] }
    if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] }
    if (sql.includes('UPDATE access_requests')) {
      return { rows: [{ ...pendingRow, status: 'approved', reviewer_union_id: 'on_admin', reviewer_name: '黄彬琳', grant_status: 'pending' }] }
    }
    if (sql.includes('INSERT INTO jobs')) return { rows: [] }
    throw new Error(`Unexpected query: ${sql}`)
  })
  const app = await buildApp(loadConfig({
    NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791',
    FEISHU_EVENT_VERIFICATION_TOKEN: 'verify-token',
  }), pool as never)
  const forbidden = await app.inject({
    method: 'POST',
    url: '/api/webhooks/feishu/events',
    payload: {
      header: { event_id: 'evt-old', event_type: 'im.message.receive_v1', token: 'verify-token' },
      event: {},
    },
  })
  assert.equal(forbidden.statusCode, 403)
  const response = await app.inject({
    method: 'POST',
    url: '/api/webhooks/feishu/events',
    payload: {
      header: { event_id: 'evt-card', event_type: 'card.action.trigger', token: 'verify-token' },
      event: {
        operator: { union_id: 'on_admin' },
        action: { value: { action: 'approve', requestId: REQUEST_ID } },
      },
    },
  })
  assert.equal(response.statusCode, 200)
  assert.equal(response.json().toast.type, 'success')
  await app.close()
})

test('assignLocalRole inserts a missing assignment and reactivates an existing one', async () => {
  const queries: string[] = []
  const missing = mockPool(async (sql) => {
    queries.push(sql)
    if (sql.includes('SELECT ra.id')) return { rows: [] }
    if (sql.includes('INSERT INTO role_assignments')) return { rows: [{ id: 'ra-1' }] }
    throw new Error(`Unexpected query: ${sql}`)
  })
  await assignLocalRole(missing as never, 'on_applicant', 'sales')
  assert.equal(queries.some((sql) => sql.includes('INSERT INTO role_assignments')), true)

  const existing = mockPool(async (sql) => {
    if (sql.includes('SELECT ra.id')) return { rows: [{ id: 'ra-1' }] }
    if (sql.includes('UPDATE role_assignments SET is_active = true')) return { rows: [] }
    throw new Error(`Unexpected query: ${sql}`)
  })
  await assignLocalRole(existing as never, 'on_applicant', 'sales')
})

test('grant assigns the requested role locally without writing Feishu', async () => {
  const originalFetch = globalThis.fetch
  let fetchCalls = 0
  globalThis.fetch = (async () => {
    fetchCalls += 1
    throw new Error('Feishu must not be called')
  }) as typeof fetch
  const queries: string[] = []
  const pool = mockPool(async (sql) => {
    queries.push(sql)
    if (sql.includes('SELECT ra.id')) return { rows: [] }
    if (sql.includes('INSERT INTO role_assignments')) return { rows: [{ id: 'ra-1' }] }
    throw new Error(`Unexpected query: ${sql}`)
  })
  try {
    await grantRequestedRole(pool as never, pendingRow)
  } finally {
    globalThis.fetch = originalFetch
  }
  assert.equal(fetchCalls, 0)
  assert.equal(queries.some((sql) => sql.includes('INSERT INTO role_assignments')), true)
})

test('grant assigns the follower role without assigning any order', async () => {
  const queries: Array<{ sql: string; params?: unknown[] }> = []
  const pool = mockPool(async (sql, params) => {
    queries.push({ sql, params })
    if (sql.includes('SELECT ra.id')) return { rows: [] }
    if (sql.includes('INSERT INTO role_assignments')) return { rows: [{ id: 'ra-follower' }] }
    throw new Error(`Unexpected query: ${sql}`)
  })
  await grantRequestedRole(pool as never, { ...pendingRow, role_code: 'order_follower', role_name: '跟单员' })
  const assignment = queries.find((item) => item.sql.includes('INSERT INTO role_assignments'))
  assert.deepEqual(assignment?.params, ['on_applicant', 'order_follower'])
  assert.equal(queries.some((item) => /production_orders|handler_union_id/.test(item.sql)), false)
})

test('grant keeps existing local roles when adding the requested role', async () => {
  const queries: string[] = []
  const pool = mockPool(async (sql) => {
    queries.push(sql)
    if (sql.includes('SELECT ra.id')) return { rows: [{ id: 'ra-existing' }] }
    if (sql.includes('UPDATE role_assignments SET is_active')) return { rows: [] }
    throw new Error(`Unexpected query: ${sql}`)
  })
  await grantRequestedRole(pool as never, pendingRow)
  assert.equal(queries.some((sql) => sql.includes('DELETE FROM role_assignments')), false)
  assert.equal(queries.some((sql) => sql.includes('UPDATE role_assignments SET is_active')), true)
})
