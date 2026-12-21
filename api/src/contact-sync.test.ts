import assert from 'node:assert/strict'
import test from 'node:test'
import { loadConfig } from '../../shared/config.js'
import {
  applyContactDirectorySync,
  enqueueContactSyncNow,
  ensureContactSyncSchedule,
  loadContactSyncStatus,
  parseContactSyncResult,
  persistContactSyncResult,
  scheduleNextContactSync,
} from './contact-sync.js'

const contactConfig = loadConfig({
  FEISHU_APP_ID: 'app-id',
  FEISHU_APP_SECRET: 'app-secret',
  FEISHU_ROLE_BASE_TOKEN: 'role-base',
  FEISHU_ROLE_TABLE_ID: 'role-table',
})

type QueryHandler = (sql: string, params?: unknown[]) => Promise<{ rows: unknown[]; rowCount?: number }>

function mockPool(queryImpl: QueryHandler) {
  const queries: Array<{ sql: string; params?: unknown[] }> = []
  const query: QueryHandler = async (sql, params) => {
    queries.push({ sql, params })
    if (/FROM reference_records\s+WHERE category = \$1 AND deleted_at IS NULL/.test(sql)) return { rows: [] }
    if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] }
    return queryImpl(sql, params)
  }
  return {
    queries,
    query,
    connect: async () => ({
      query,
      release: () => undefined,
    }),
  }
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status })
}

function employedUser(unionId: string, name: string) {
  return {
    union_id: unionId,
    name,
    status: { is_activated: true, is_resigned: false, is_exited: false, is_unjoin: false },
  }
}

function mockFeishu(handler: (url: string, method: string) => Response) {
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async (input, init) => {
    const url = String(input)
    const method = typeof init?.method === 'string' ? init.method : 'GET'
    if (url.includes('/auth/v3/tenant_access_token/internal')) {
      return jsonResponse({ tenant_access_token: 'tenant-token' })
    }
    return handler(url, method)
  }) as typeof fetch
  return {
    restore() {
      globalThis.fetch = originalFetch
    },
  }
}

function directoryFeishu(users: Array<ReturnType<typeof employedUser> | Record<string, unknown>>) {
  return mockFeishu((url, method) => {
    if (url.includes('/contact/v3/scopes')) {
      return jsonResponse({ code: 0, data: { department_ids: ['od-root'], user_ids: [], has_more: false } })
    }
    if (url.includes('/contact/v3/departments/')) {
      return jsonResponse({ code: 0, data: { items: [], has_more: false } })
    }
    if (url.includes('/contact/v3/users/find_by_department')) {
      return jsonResponse({ code: 0, data: { items: users, has_more: false } })
    }
    if (url.includes('/records')) {
      throw new Error(`Personnel table must not be read or written: ${method} ${url}`)
    }
    if (url.includes('/contact/v3/users/on_gone') || url.includes('/contact/v3/users/on_admin')) {
      return jsonResponse({ code: 41004, msg: 'user not exist' }, 400)
    }
    if (url.includes('/contact/v3/users/on_hidden')) {
      return jsonResponse({ code: 41050, msg: 'no permission' }, 400)
    }
    if (url.includes('/contact/v3/users/on_still')) {
      return jsonResponse({ code: 0, data: { user: employedUser('on_still', '仍在职') } })
    }
    throw new Error(`Unexpected fetch: ${url}`)
  })
}

test('parseContactSyncResult ignores invalid payloads', () => {
  assert.equal(parseContactSyncResult(null), null)
  assert.deepEqual(parseContactSyncResult({ hired: 2, departed: 1 }), {
    employed: 0, hired: 2, restored: 0, departed: 1, skipped: 0, updated: 0, supplierPurchasersCleared: 0,
  })
})

test('applyContactDirectorySync hires new people, restores, departs confirmed leavers and skips visibility holes', async () => {
  const feishu = directoryFeishu([employedUser('on_new', '新人丁'), employedUser('on_back', '回来的')])
  const pool = mockPool(async (sql, params) => {
    if (sql.includes('FROM users') && sql.includes('feishu_union_id IS NOT NULL')) {
      return { rows: [
        { id: 'u-back', union_id: 'on_back', name: '回来的', avatar_url: null, is_active: false },
        { id: 'u-gone', union_id: 'on_gone', name: '已离职', avatar_url: null, is_active: true },
        { id: 'u-hidden', union_id: 'on_hidden', name: '不可见', avatar_url: null, is_active: true },
        { id: 'u-still', union_id: 'on_still', name: '仍在职', avatar_url: null, is_active: true },
        { id: 'u-admin', union_id: 'on_admin', name: '管理员', avatar_url: null, is_active: true },
      ] }
    }
    if (sql.includes('FROM users WHERE feishu_union_id')) {
      const unionId = params?.[0]
      if (unionId === 'on_back') return { rows: [{ id: 'u-back', name: '回来的', is_active: false }] }
      if (unionId === 'on_gone') return { rows: [{ id: 'u-gone', name: '已离职', is_active: true }] }
      if (unionId === 'on_admin') return { rows: [{ id: 'u-admin', name: '管理员', is_active: true }] }
      return { rows: [{ id: 'u-x', name: 'x', is_active: true }] }
    }
    if (sql.includes('ra.user_id = $1')) {
      const userId = params?.[0]
      if (userId === 'u-admin') return { rows: [{ code: 'super_admin', name: '超级管理员' }] }
      return { rows: [{ code: 'sales', name: '业务员' }] }
    }
    if (sql.includes('count(*)::text AS total')) return { rows: [{ total: '1' }] }
    if (sql.includes('INSERT INTO users')) return { rows: [], rowCount: 1 }
    if (sql.includes('UPDATE users') && sql.includes('name = $2')) return { rows: [], rowCount: 0 }
    if (sql.includes('UPDATE users SET is_active')) return { rows: [] }
    if (sql.includes('UPDATE role_assignments SET is_active')) return { rows: [] }
    if (sql.includes('DELETE FROM auth_sessions')) return { rows: [] }
    if (sql.includes('INSERT INTO audit_logs')) return { rows: [] }
    if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] }
    throw new Error(`Unexpected query: ${sql}`)
  })
  try {
    const result = await applyContactDirectorySync(pool as never, contactConfig)
    assert.equal(result.employed, 2)
    assert.equal(result.hired, 1)
    assert.equal(result.restored, 1)
    assert.equal(result.departed, 1)
    assert.equal(result.skipped >= 2, true)
    const inserted = pool.queries.find((item) => item.sql.includes('INSERT INTO users'))
    assert.match(inserted?.sql ?? '', /VALUES \(\$1, \$2, \$3::text, \$4\)/)
    assert.equal(inserted?.params?.[2], null)
    const profile = pool.queries.find((item) => item.sql.includes('UPDATE users') && item.sql.includes('name = $2'))
    assert.match(profile?.sql ?? '', /COALESCE\(\$3::text, avatar_url\)/)
    assert.match(profile?.sql ?? '', /\$3::text IS NOT NULL/)
    assert.match(profile?.sql ?? '', /avatar_url IS DISTINCT FROM \$3::text/)
    assert.equal(profile?.params?.[2], null)
  } finally {
    feishu.restore()
  }
})

test('applyContactDirectorySync types a missing avatar as text null when updating an existing person', async () => {
  const feishu = directoryFeishu([employedUser('on_local', '本地人')])
  const pool = mockPool(async (sql) => {
    if (sql.includes('FROM users') && sql.includes('feishu_union_id IS NOT NULL')) {
      return { rows: [{ id: 'u-local', union_id: 'on_local', name: '本地人', avatar_url: null, is_active: true }] }
    }
    if (sql.includes('UPDATE users') && sql.includes('name = $2')) return { rows: [], rowCount: 0 }
    throw new Error(`Unexpected query: ${sql}`)
  })
  try {
    const result = await applyContactDirectorySync(pool as never, contactConfig)
    assert.equal(result.employed, 1)
    assert.equal(result.hired, 0)
    assert.equal(result.updated, 0)
  } finally {
    feishu.restore()
  }
  const profile = pool.queries.find((item) => item.sql.includes('UPDATE users') && item.sql.includes('name = $2'))
  assert.match(profile?.sql ?? '', /COALESCE\(\$3::text, avatar_url\)/)
  assert.match(profile?.sql ?? '', /\$3::text IS NOT NULL AND avatar_url IS DISTINCT FROM \$3::text/)
  assert.equal(profile?.params?.[2], null)
})

test('applyContactDirectorySync refuses to mark everyone departed when the directory is empty', async () => {
  const feishu = directoryFeishu([])
  const pool = mockPool(async () => ({ rows: [] }))
  try {
    await assert.rejects(
      () => applyContactDirectorySync(pool as never, contactConfig),
      /contact_directory_empty/,
    )
  } finally {
    feishu.restore()
  }
  assert.equal(pool.queries.some((item) => item.sql.includes('UPDATE users SET is_active')), false)
})

test('ensureContactSyncSchedule inserts now when overdue and leaves a live job alone', async () => {
  const existing = mockPool(async (sql) => {
    if (sql.includes('FROM jobs') && sql.includes("status IN ('pending', 'retrying')")) {
      return { rows: [{ id: 'job-live', status: 'pending', available_at: new Date(), completed_at: null, last_error: null, payload: {}, created_at: new Date() }] }
    }
    throw new Error(`Unexpected query: ${sql}`)
  })
  const live = await ensureContactSyncSchedule(existing as never)
  assert.equal(live?.id, 'job-live')
  assert.equal(existing.queries.some((item) => item.sql.includes('INSERT INTO jobs')), false)

  const overdue = mockPool(async (sql) => {
    if ((sql.includes('FROM jobs') && sql.includes("status IN ('pending', 'retrying')")) || sql.includes("status = 'running'")) return { rows: [] }
    if (sql.includes("status = 'completed'")) {
      return { rows: [{ completed_at: new Date(Date.now() - 26 * 60 * 60 * 1000) }] }
    }
    if (sql.includes('INSERT INTO jobs')) {
      return { rows: [{ id: 'job-new', status: 'pending', available_at: new Date() }], rowCount: 1 }
    }
    throw new Error(`Unexpected query: ${sql}`)
  })
  const created = await ensureContactSyncSchedule(overdue as never)
  assert.equal(created?.id, 'job-new')
})

test('enqueueContactSyncNow pulls a future job to now and reports a running job', async () => {
  const pulled = mockPool(async (sql) => {
    if (sql.includes("status = 'running'")) return { rows: [] }
    if (sql.includes('SET available_at = now()')) {
      return { rows: [{ id: 'job-1', status: 'pending', available_at: new Date(), completed_at: null, last_error: null, payload: {}, created_at: new Date() }] }
    }
    throw new Error(`Unexpected query: ${sql}`)
  })
  const now = await enqueueContactSyncNow(pulled as never)
  assert.equal(now.alreadyRunning, false)
  assert.equal(now.job.id, 'job-1')

  const running = mockPool(async (sql) => {
    if (sql.includes("status = 'running'")) {
      return { rows: [{ id: 'job-run', status: 'running', available_at: new Date(), completed_at: null, last_error: null, payload: {}, created_at: new Date() }] }
    }
    throw new Error(`Unexpected query: ${sql}`)
  })
  const busy = await enqueueContactSyncNow(running as never)
  assert.equal(busy.alreadyRunning, true)
  assert.equal(busy.job.id, 'job-run')
})

test('loadContactSyncStatus reads last result and next run from jobs', async () => {
  const pool = mockPool(async () => ({
    rows: [
      {
        id: 'job-next',
        status: 'pending',
        available_at: '2026-09-15T02:00:00.000Z',
        completed_at: null,
        last_error: null,
        payload: { trigger: 'schedule' },
        created_at: '2026-09-14T02:00:00.000Z',
      },
      {
        id: 'job-done',
        status: 'completed',
        available_at: '2026-09-14T02:00:00.000Z',
        completed_at: '2026-09-14T02:01:00.000Z',
        last_error: null,
        payload: { lastResult: { employed: 8, hired: 1, restored: 0, departed: 0, skipped: 0, updated: 2, supplierPurchasersCleared: 0 } },
        created_at: '2026-09-14T01:00:00.000Z',
      },
    ],
  }))
  const status = await loadContactSyncStatus(pool as never)
  assert.equal(status.status, 'pending')
  assert.equal(status.running, false)
  assert.equal(status.nextRunAt, '2026-09-15T02:00:00.000Z')
  assert.equal(status.lastRunAt, '2026-09-14T02:01:00.000Z')
  assert.deepEqual(status.lastResult, { employed: 8, hired: 1, restored: 0, departed: 0, skipped: 0, updated: 2, supplierPurchasersCleared: 0 })
})

test('persistContactSyncResult and scheduleNextContactSync write follow-up state', async () => {
  const pool = mockPool(async (sql) => {
    if (sql.includes('COALESCE(payload') || sql.includes("SET status = 'archived'")) return { rows: [], rowCount: 1 }
    if (sql.includes('FROM jobs') && sql.includes("status IN ('pending', 'retrying')")) return { rows: [] }
    if (sql.includes('INSERT INTO jobs')) {
      return { rows: [{ id: 'job-next', status: 'pending', available_at: new Date() }], rowCount: 1 }
    }
    throw new Error(`Unexpected query: ${sql}`)
  })
  await persistContactSyncResult(pool as never, 'job-1', {
    employed: 3, hired: 1, restored: 0, departed: 0, skipped: 0, updated: 0, supplierPurchasersCleared: 0,
  })
  assert.match(pool.queries.find((item) => item.sql.includes("SET status = 'archived'"))?.sql ?? '', /old\.created_at < \(SELECT current\.created_at/)
  assert.deepEqual(pool.queries.find((item) => item.sql.includes("SET status = 'archived'"))?.params?.[1], 'feishu.contact.sync')
  const next = await scheduleNextContactSync(pool as never, new Date('2026-09-14T00:00:00.000Z'))
  assert.equal(next?.id, 'job-next')
  const insert = pool.queries.find((item) => item.sql.includes('INSERT INTO jobs'))
  assert.equal(insert?.params?.[0], 'feishu.contact.sync')
  assert.match(insert?.sql ?? '', /ON CONFLICT \(\(1\)\) WHERE job_type = 'feishu\.contact\.sync'/)
})
