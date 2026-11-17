import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import { loadConfig } from '../../shared/config.js'
import { registerProductionListRoutes } from './production-order-list-routes.js'
import { TEST_RECORD_OWNER_UNION_ID } from '../../shared/test-records.js'
import { createProductionCandidateLoader } from './production-list-candidates.js'

test('production paging reuses unchanged candidates but rechecks authorization and data versions', async () => {
  let version = '20:20:'
  let user = 'on_admin'
  let allowed = true
  let candidates = 0
  let auth = 0
  let loggedIn = true
  let queries = 0
  const pool = {
    query: async (sql: string) => {
      queries++
      if (sql.includes('pg_current_snapshot')) return { rows: [{ version, recovery: false }] }
      if (sql.includes('FROM auth_sessions')) {
        auth++
        return { rows: loggedIn ? [{ union_id: user, name: '测试人员', user_id: user, acting_as_role: null }] : [] }
      }
      if (sql.includes('SELECT DISTINCT p.action_key')) return { rows: [] }
      if (sql.includes('ARRAY_AGG(DISTINCT r.code)')) { candidates++; return { rows: [] } }
      if (sql.trimStart().startsWith('SELECT DISTINCT') && !sql.includes('SELECT DISTINCT r.code')) { candidates++; return { rows: [{ value: `候选${version}` }] } }
      if (sql.includes('FROM role_assignments')) return { rows: allowed ? [{ code: 'super_admin' }] : [] }
      return { rows: [] }
    },
  } as never
  const app = Fastify()
  await app.register(import('@fastify/cookie'))
  await registerProductionListRoutes(app, loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const get = (suffix = '') => app.inject({ url: `/api/production-workspace?pageSize=10${suffix.includes('&view=') ? '' : '&view=all'}${suffix}`, headers: { cookie: 'test_session=test' } })
  try {
    assert.equal((await get()).statusCode, 200)
    const first = candidates
    const coldQueries = queries
    assert.equal(first, 2)
    assert.equal((await get('&page=2')).statusCode, 200)
    assert.equal(candidates, first, 'same scope paging must not repeat candidate queries')
    const warmQueries = queries - coldQueries
    assert.equal(warmQueries, coldQueries - 2, 'cold adds a final fence; warm removes both original candidate queries')
    assert.equal(auth, 2, 'cache hits must still authenticate')
    version = '21:21:'
    const changed = await get('&page=3')
    assert.equal(changed.statusCode, 200)
    assert.ok(candidates > first, 'committed data changes invalidate candidates')
    let previous = candidates
    user = 'on_other'
    await get()
    assert.ok(candidates > previous, 'another identity cannot reuse candidates')
    previous = candidates
    await get('&query=abc')
    assert.ok(candidates > previous, 'search is part of the candidate scope')
    previous = candidates
    await get('&view=todo')
    assert.ok(candidates > previous, 'view is part of the candidate scope')
    previous = candidates
    await get('&category=sample_order')
    assert.ok(candidates > previous, 'category is part of the candidate scope')
    previous = candidates
    await get(`&columnFilters=${encodeURIComponent(JSON.stringify([{ field: 'supplier', values: ['供应商'] }]))}`)
    assert.ok(candidates > previous, 'ordered filters are part of the candidate scope')
    user = TEST_RECORD_OWNER_UNION_ID
    assert.equal((await get()).statusCode, 200)
    previous = candidates
    assert.equal((await get('&scope=test')).statusCode, 200)
    assert.ok(candidates > previous, 'the real owner cannot reuse regular candidates in test scope')
    allowed = false
    assert.equal((await get()).statusCode, 403)
    assert.equal((await get('&scope=test')).statusCode, 403)
    loggedIn = false
    assert.equal((await get()).statusCode, 401)
  } finally { await app.close() }
})

test('candidate cache separates pools, complete authorization and visible fields; has bounded size and expiration', async () => {
  let reads = 0
  let clock = 0
  const pool = () => ({
    query: async (sql: string) => sql.includes('pg_current_snapshot')
      ? { rows: [{ version: '1:1:', recovery: false }] }
      : (reads++, { rows: [{ value: '供应商' }] }),
  }) as never
  const first = pool()
  const second = pool()
  const load = createProductionCandidateLoader({ maxEntries: 2, now: () => clock })
  const input = { fromSql: 'example', expressions: { supplier: { expression: 'name', type: 'select' as const } }, columnFilters: [], baseConditions: ['true'], baseValues: [] }
  const auth = { unionId: 'person', roles: ['super_admin'], actions: ['read'], actingAsRole: null, visible: ['supplier'] }
  await load(first, auth, input)
  await load(first, auth, input)
  assert.equal(reads, 1)
  await load(second, auth, input)
  assert.equal(reads, 2, 'same snapshot in another database is not interchangeable')
  await load(first, { ...auth, actingAsRole: 'sales' }, input)
  assert.equal(reads, 3)
  await load(first, auth, input)
  assert.equal(reads, 4, 'least recently used entry must be evicted')
  for (const changed of [{ ...auth, roles: ['sales'] }, { ...auth, actions: [] }, { ...auth, visible: [] }]) {
    const before = reads
    await load(first, changed, input)
    assert.equal(reads, before + 1)
  }
  const last = { ...auth, visible: [] }
  await load(first, last, input)
  const before = reads
  clock = 30_001
  await load(first, last, input)
  assert.equal(reads, before + 1, 'expiration only bounds retention; data validity is still snapshot based')
  const tiny = createProductionCandidateLoader({ maxBytes: 1 })
  await tiny(first, auth, input)
  await tiny(first, auth, input)
  assert.equal(reads, before + 3, 'oversized candidate sets are returned but not retained')
})

test('missing snapshot and recovery nodes preserve fresh candidates without caching', async () => {
  for (const versionRow of [undefined, { version: '1:1:', recovery: true }]) {
    let reads = 0
    const pool = { query: async (sql: string) => sql.includes('pg_current_snapshot')
      ? { rows: versionRow ? [versionRow] : [] }
      : (reads++, { rows: [{ value: '供应商' }] }) } as never
    const load = createProductionCandidateLoader()
    const input = { fromSql: 'example', expressions: { supplier: { expression: 'name', type: 'select' as const } }, columnFilters: [], baseConditions: ['true'], baseValues: [] }
    assert.deepEqual((await load(pool, {}, input))[0].options, ['供应商'])
    assert.deepEqual((await load(pool, {}, input))[0].options, ['供应商'])
    assert.equal(reads, 2)
  }
})

test('a commit after the first version snapshot cannot return an old cache hit', async () => {
  let version = '1:1:'
  let commitAfterSnapshot = false
  let name = '旧供应商'
  const pool = { query: async (sql: string) => {
    if (sql.includes('pg_current_snapshot')) {
      const row = { version, recovery: false }
      if (commitAfterSnapshot) { version = '2:2:'; name = '已改派'; commitAfterSnapshot = false }
      return { rows: [row] }
    }
    return { rows: [{ value: name }] }
  } } as never
  const load = createProductionCandidateLoader()
  const input = { fromSql: 'example', expressions: { supplier: { expression: 'name', type: 'select' as const } }, columnFilters: [], baseConditions: ['true'], baseValues: [] }
  assert.deepEqual((await load(pool, {}, input))[0].options, ['旧供应商'])
  commitAfterSnapshot = true
  assert.deepEqual((await load(pool, {}, input))[0].options, ['已改派'])
})
