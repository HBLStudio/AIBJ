import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import { buildApp } from './app.js'
import { loadConfig } from '../../shared/config.js'
import { registerSystemMonitoringRoutes } from './system-monitoring-routes.js'
import { heartbeatCheck } from './system-monitoring-files.js'

const config = loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'monitor_session', API_HOST: '127.0.0.1' })

function monitoringPool(authorized = true, role = 'super_admin') {
  const queries: string[] = []
  const client = {
    query: async (sql: string) => {
      queries.push(sql)
      if (sql.includes('pg_stat_activity')) return { rows: [{ total_connections: 15, max_connections: 100, lock_waiters: 0, size_bytes: '2500000000' }] }
      if (sql.includes('FROM jobs')) return { rows: [
        { job_type: 'feishu.quote.sync', active: 2, retrying: 1, running: 1, paused: 7, scheduled: 0, oldest_age_seconds: 45, completed_5m: 12, dead_letter: 0, dead_letter_24h: 0 },
        { job_type: 'feishu.new_quote.sync', active: 0, retrying: 0, running: 0, paused: 8, scheduled: 0, oldest_age_seconds: null, completed_5m: 20, dead_letter: 0, dead_letter_24h: 0 },
      ] }
      return { rows: [] }
    },
    release() {},
  }
  const pool = {
    totalCount: 2, idleCount: 1, waitingCount: 0, options: { max: 9 },
    query: async (sql: string) => {
      if (sql.includes('FROM auth_sessions')) return { rows: authorized ? [{ union_id: 'monitor-admin', name: '管理员', user_id: 'admin' }] : [] }
      if (sql.includes('SELECT DISTINCT r.code')) return { rows: role === 'super_admin' ? [{ code: role }] : [] }
      throw new Error('Unexpected authorization query')
    },
    connect: async () => client,
  }
  return { pool: pool as never, queries }
}

test('system monitoring requires an authenticated operational administrator', async () => {
  for (const [authorized, role, status] of [[false, 'super_admin', 401], [true, 'sales', 403]] as const) {
    const { pool, queries } = monitoringPool(authorized, role)
    const app = await buildApp(config, pool)
    try {
      const response = await app.inject({ url: '/api/admin/system-monitoring', headers: { cookie: 'monitor_session=sample' } })
      assert.equal(response.statusCode, status)
      assert.deepEqual(queries, [], 'rejected requests must not run diagnostic SQL')
    } finally { await app.close() }
  }
})

test('system monitoring uses read-only bounded queries and separates paused tasks and both inbound lanes', async () => {
  const { pool, queries } = monitoringPool()
  const app = await buildApp(config, pool)
  try {
    const response = await app.inject({ url: '/api/admin/system-monitoring', headers: { cookie: 'monitor_session=sample' } })
    assert.equal(response.statusCode, 200)
    const snapshot = response.json()
    assert.equal(snapshot.refreshIntervalSeconds, 10)
    assert.equal(snapshot.retentionMinutes, 15)
    assert.equal(snapshot.database.totalConnections, 15)
    assert.equal(snapshot.tasks.active, 2)
    assert.equal(snapshot.tasks.paused, 15)
    assert.equal(snapshot.tasks.completedLast5m, 32)
    assert.equal(snapshot.tasks.lanes.find((lane: { label: string }) => lane.label === '珠宝报价读取').active, 2)
    assert.equal(snapshot.tasks.lanes.find((lane: { label: string }) => lane.label === '工费报价单读取').completedLast5m, 20)
    assert.ok(queries.some(sql => sql === 'BEGIN READ ONLY'))
    assert.ok(queries.some(sql => sql.includes("statement_timeout = '2000ms'")))
    assert.ok(queries.some(sql => sql.includes("available_at <> 'infinity'")))
    assert.equal(queries.at(-1), 'ROLLBACK')
    assert.doesNotMatch(response.body, /DATABASE_URL|union_id|payload|workerReadyFile|C:\\\\|SELECT |last_error/)
    const queryCount = queries.length
    await app.inject({ url: '/api/admin/system-monitoring', headers: { cookie: 'monitor_session=sample' } })
    assert.equal(queries.length, queryCount, 'authorized polling shares a five-second diagnostic cache')
  } finally { await app.close() }
})

test('failed diagnostic reads do not fabricate zero tasks or a healthy database', async () => {
  const { pool } = monitoringPool()
  Object.assign(pool as object, { connect: async () => { throw new Error('sensitive database address') } })
  const app = await buildApp(config, pool)
  try {
    const response = await app.inject({ url: '/api/admin/system-monitoring', headers: { cookie: 'monitor_session=sample' } })
    assert.equal(response.statusCode, 200)
    const snapshot = response.json()
    assert.equal(snapshot.tasks, null)
    assert.equal(snapshot.database.state, 'problem')
    assert.equal(snapshot.database.totalConnections, null)
    assert.notEqual(snapshot.status.level, 'ok')
    assert.doesNotMatch(response.body, /sensitive database address/)
  } finally { await app.close() }
})

test('a cached monitoring snapshot never bypasses current authorization', async () => {
  const { pool, queries } = monitoringPool()
  const app = await buildApp(config, pool)
  try {
    const options = { url: '/api/admin/system-monitoring', headers: { cookie: 'monitor_session=sample' } }
    assert.equal((await app.inject(options)).statusCode, 200)
    const queryCount = queries.length
    const previousQuery = (pool as { query: (sql: string) => Promise<unknown> }).query
    Object.assign(pool as object, { query: async (sql: string) => sql.includes('SELECT DISTINCT r.code') ? { rows: [] } : previousQuery(sql) })
    const response = await app.inject(options)
    assert.equal(response.statusCode, 403)
    assert.doesNotMatch(response.body, /memoryRssBytes|totalConnections|history/)
    assert.equal(queries.length, queryCount)
  } finally { await app.close() }
})

test('overlapping monitoring reads share one bounded diagnostic transaction', async () => {
  const { pool } = monitoringPool()
  let connections = 0
  const connect = (pool as { connect: () => Promise<unknown> }).connect
  Object.assign(pool as object, { connect: async () => { connections++; return connect() } })
  const app = await buildApp(config, pool)
  try {
    const responses = await Promise.all(Array.from({ length: 8 }, () => app.inject({
      url: '/api/admin/system-monitoring', headers: { cookie: 'monitor_session=sample' },
    })))
    assert.ok(responses.every(response => response.statusCode === 200))
    assert.equal(connections, 1)
  } finally { await app.close() }
})

test('monitoring denies an old simulated administrator after the real administrator role is revoked', async () => {
  const { pool, queries } = monitoringPool()
  const query = (pool as { query: (sql: string) => Promise<unknown> }).query
  Object.assign(pool as object, { query: async (sql: string) => {
    if (sql.includes('FROM auth_sessions')) return { rows: [{
      union_id: 'former-admin', name: '已撤权人员', user_id: 'former-admin-id', acting_as_role: 'super_admin',
    }] }
    if (sql.includes('SELECT p.role_code, p.workspace')) return { rows: [{ role_code: 'super_admin', workspace: 'operations' }] }
    if (sql.includes('AS monitoring_admin')) return { rows: [] }
    return query(sql)
  } })
  const app = await buildApp(config, pool)
  try {
    const response = await app.inject({ url: '/api/admin/system-monitoring', headers: { cookie: 'monitor_session=old-session' } })
    assert.equal(response.statusCode, 403)
    assert.deepEqual(queries, [])
    assert.doesNotMatch(response.body, /memoryRssBytes|history/)
  } finally { await app.close() }
})

test('monitoring checks permission again after a slow diagnostic collection', async () => {
  const { pool } = monitoringPool()
  let revoked = false
  const query = (pool as { query: (sql: string) => Promise<unknown> }).query
  const connect = (pool as { connect: () => Promise<unknown> }).connect
  Object.assign(pool as object, {
    query: async (sql: string) => revoked && sql.includes('SELECT DISTINCT r.code') ? { rows: [] } : query(sql),
    connect: async () => { revoked = true; return connect() },
  })
  const app = await buildApp(config, pool)
  try {
    const response = await app.inject({ url: '/api/admin/system-monitoring', headers: { cookie: 'monitor_session=sample' } })
    assert.equal(response.statusCode, 403)
    assert.doesNotMatch(response.body, /memoryRssBytes|totalConnections|history/)
  } finally { await app.close() }
})

test('heartbeats are checked after diagnostic waits and checked freshly on cached database reads', async () => {
  const { pool } = monitoringPool()
  let age = 44
  const client = await (pool as { connect: () => Promise<{ query: (sql: string) => Promise<unknown> }> }).connect()
  const query = client.query
  client.query = async sql => {
    const value = await query(sql)
    if (sql.includes('FROM jobs')) age = 48
    return value
  }
  const app = Fastify({ logger: false })
  await app.register(cookie)
  registerSystemMonitoringRoutes(app, config, pool, () => ({ active: 0, sseConnections: 0 }), {
    deployment: async () => [heartbeatCheck(123, '123', age)],
    disk: async () => null,
  })
  try {
    const options = { url: '/api/admin/system-monitoring', headers: { cookie: 'monitor_session=sample' } }
    const first = (await app.inject(options)).json()
    assert.equal(first.checks.find((check: { key: string }) => check.key === 'worker').state, 'problem')
    age = 60
    const second = (await app.inject(options)).json()
    assert.match(second.checks.find((check: { key: string }) => check.key === 'worker').detail, /60/)
  } finally { await app.close() }
})
