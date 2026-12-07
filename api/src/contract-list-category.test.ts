import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import { loadConfig } from '../../shared/config.js'
import { registerLaborListRoutes } from './labor-list-routes.js'
import { contractClosedSql } from './contract-list-category.js'

test('contract closed category follows the related production order close result', () => {
  assert.match(contractClosedSql, /production_order_workflow_status/)
  assert.match(contractClosedSql, /已结单/)
})

async function requestContracts(query: string, role = 'super_admin') {
  const captured: Array<{ sql: string; params: unknown[] }> = []
  const pool = {
    query: async (sql: string, params: unknown[] = []) => {
      captured.push({ sql, params })
      const indexes = [...sql.matchAll(/\$(\d+)/g)].map((match) => Number(match[1]))
      assert.equal(params.length, indexes.length ? Math.max(...indexes) : 0, sql)
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on-buyer', name: '采购员', user_id: 'buyer-id', acting_as_role: null }] }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: role }] }
      if (sql.includes('SELECT COUNT(*)::int AS unassigned_total')) return { rows: [{ unassigned_total: 3 }] }
      if (sql.includes('WITH list_facets AS MATERIALIZED')) {
        const selected = sql.includes('SELECT status, changed_total AS in_category') ? 'changed' : sql.includes('SELECT status, unassigned_total AS in_category') ? 'unassigned' : ''
        return { rows: [
          { status: '未下发', in_category: selected !== 'changed', total: 2, changed_total: 0, unassigned_total: 2 },
          { status: '已变更已下发', in_category: true, total: selected === 'unassigned' ? 1 : 2, changed_total: 2, unassigned_total: 1 },
          { status: '已下发', in_category: !selected, total: selected === 'unassigned' ? 4 : 3, changed_total: 0, unassigned_total: 0 },
          { status: '已变更', in_category: selected !== 'unassigned', total: 1, changed_total: 1, unassigned_total: 0 },
          { status: '已撤回', in_category: !selected, total: 1, changed_total: 0, unassigned_total: 0 },
        ] }
      }
      if (sql.includes('SELECT COUNT(*)::text AS total')) return { rows: [{ total: '4' }] }
      if (sql.includes('SELECT c.id::text AS id')) return { rows: [{ id: 'changed-contract' }] }
      return { rows: [] }
    },
  } as never
  const app = Fastify()
  await app.register(cookie)
  const config = loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8793', AUTH_SESSION_COOKIE: 'test_session' })
  await registerLaborListRoutes(app, config, pool)
  try {
    const response = await app.inject({ method: 'GET', url: `/api/supplier-contracts${query}`, headers: { cookie: 'test_session=session-test' } })
    return { response, captured }
  } finally {
    await app.close()
  }
}

test('contract change category counts only the two current change statuses', async () => {
  for (const query of ['', '?category=changed', '?status=已变更']) {
    const { response, captured } = await requestContracts(query)
    assert.equal(response.statusCode, 200, response.body)
    const expectedByStatus = query.includes('category=changed')
      ? { 已变更已下发: 2, 已变更: 1 }
      : { 未下发: 2, 已下发: 3, 已变更已下发: 2, 已变更: 1, 已撤回: 1 }
    assert.deepEqual(response.json().summary, {
      total: 9, byStatus: expectedByStatus, byCategory: { changed: 3, unassignedPurchaser: 3, voided: 0, closed: 0 },
    })
    const counts = captured.find(({ sql }) => sql.includes('WITH list_facets AS MATERIALIZED'))
    assert.ok(counts)
    const predicate = counts.sql.slice(counts.sql.lastIndexOf('WHERE'), counts.sql.indexOf(')\n     SELECT status'))
    assert.doesNotMatch(predicate, /change_save|change_export|change_audit/)
    assert.equal(counts.sql.includes('SELECT status, changed_total AS in_category'), query.includes('category=changed'))
    assert.equal(counts.params.includes('已变更'), false)
  }
})

test('contract change category filters list, count and select-all with the same projected status', async () => {
  for (const suffix of ['', '&idsOnly=1']) {
    const { response, captured } = await requestContracts(`?category=changed${suffix}`)
    assert.equal(response.statusCode, 200, response.body)
    const queries = captured.filter(({ sql }) => sql.includes('LIMIT $') || sql.includes('SELECT c.id::text AS id'))
    assert.ok(queries.length > 0)
    for (const { sql } of queries) {
      assert.match(sql, /labor_save_records change_save/)
      assert.match(sql, /contract_export_items change_export/)
      assert.match(sql, /audit_logs change_audit/)
      assert.match(sql, /change_save.labor_fee_confirmation_id = l.id/)
      assert.match(sql, /change_export.contract_id = c.id/)
      assert.match(sql, /END\) IN \('已变更', '已变更已下发'\)/)
      assert.match(sql, /pq.deleted_at IS NULL/)
      assert.match(sql, /c.deleted_at IS NULL/)
    }
    if (suffix) assert.deepEqual(response.json().ids, ['changed-contract'])
  }
})

test('contract category retains purchaser scope, search and column filters in summaries and selection', async () => {
  const filters = encodeURIComponent(JSON.stringify([{ field: 'sku', values: ['ABC'] }]))
  const { response, captured } = await requestContracts(`?category=changed&query=ring&columnFilters=${filters}`, 'purchaser')
  assert.equal(response.statusCode, 200, response.body)
  for (const { sql, params } of captured.filter(({ sql }) => sql.includes('FROM supplier_contracts c') && !(sql.includes('AS unassigned_total') && !sql.includes('GROUP BY')))) {
    assert.match(sql, /purchaser_union_id/)
    assert.equal(params.includes('on-buyer'), true)
    assert.equal(params.includes('%ring%'), true)
    assert.equal(params.includes('%ABC%'), true)
  }
})

test('contract list rejects unknown categories', async () => {
  const { response } = await requestContracts('?category=unknown')
  assert.equal(response.statusCode, 400)
  assert.equal(response.json().error, 'invalid_contract_category')
})

test('admin can filter and select all unassigned purchaser contracts', async () => {
  for (const query of ['?category=unassigned-purchaser', '?category=unassigned-purchaser&idsOnly=1']) {
    const { response, captured } = await requestContracts(query)
    assert.equal(response.statusCode, 200, response.body)
    const lists = captured.filter(({ sql }) => sql.includes('LIMIT $') || sql.includes('SELECT c.id::text AS id'))
    assert.ok(lists.length > 0)
    for (const { sql } of lists) assert.match(sql, /NULLIF\(BTRIM\(pq.purchaser_union_id\), ''\) IS NULL/)
    if (!query.includes('idsOnly')) assert.equal(response.json().summary.byCategory.unassignedPurchaser, 3)
  }
})

test('purchaser cannot request unassigned lists or selection ids directly', async () => {
  for (const suffix of ['', '&idsOnly=1']) {
    const { response, captured } = await requestContracts(`?category=unassigned-purchaser${suffix}`, 'purchaser')
    assert.equal(response.statusCode, 403, response.body)
    assert.equal(response.json().error, 'contract_unassigned_purchaser_forbidden')
    assert.equal(captured.some(({ sql }) => sql.includes('FROM supplier_contracts c')), false)
  }
})

test('purchaser only receives a global unassigned count without searchable record metadata', async () => {
  const { response, captured } = await requestContracts('?query=secret&status=已下发', 'purchaser')
  assert.equal(response.statusCode, 200, response.body)
  assert.equal(response.json().summary.byCategory.unassignedPurchaser, 3)
  const count = captured.find(({ sql }) => sql.includes('SELECT COUNT(*)::int AS unassigned_total'))
  assert.ok(count)
  assert.deepEqual(count.params, [])
  assert.match(count.sql, /pq.deleted_at IS NULL/)
  assert.match(count.sql, /c.deleted_at IS NULL/)
  assert.doesNotMatch(count.sql, /LIKE|GROUP BY|supplier_name/)
  for (const { sql } of captured.filter(({ sql }) => sql.includes('FROM supplier_contracts c') && sql !== count.sql)) {
    assert.match(sql, /NOT \(NULLIF\(BTRIM\(pq.purchaser_union_id\), ''\) IS NULL\)/)
  }
})
