import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import { loadConfig } from '../../shared/config.js'
import { registerLaborListRoutes } from './labor-list-routes.js'
import { mapContractList } from './labor-workspace-map.js'
import { contractColumnFilterExpressions, contractSortExpressions, parseContractColumnFilters } from './labor-list-query.js'
import { loadVisibleContractRows } from './contract-access.js'
import { contractExportDenial } from '../../shared/contract-export-access.js'
import type { LaborQueryRow } from './labor-workspace-access.js'
import { sameContractExportSnapshot } from './contract-export-commit.js'

test('contract void status, view and select-all retain purchaser scope and use production confirmation', async () => {
  for (const query of ['?status=已作废', '?category=voided', '?category=voided&idsOnly=1']) {
    const captured: Array<{ sql: string; values: unknown[] }> = []
    const pool = { query: async (sql: string, values: unknown[] = []) => {
      captured.push({ sql, values })
      const indexes = [...sql.matchAll(/\$(\d+)/g)].map((match) => Number(match[1]))
      assert.equal(values.length, indexes.length ? Math.max(...indexes) : 0, sql)
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on-buyer', user_id: 'buyer', name: '采购员', acting_as_role: null }] }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'purchaser' }] }
      if (sql.includes('WITH list_facets AS MATERIALIZED')) return { rows: [
        { status: '已作废', in_category: true, total: 1, voided_total: 1 },
      ] }
      if (sql.includes('SELECT COUNT(*)::text AS total')) return { rows: [{ total: '1' }] }
      if (sql.includes('SELECT c.id::text AS id')) return { rows: [{ id: 'voided-contract' }] }
      return { rows: [] }
    } } as never
    const app = Fastify()
    await app.register(cookie)
    await registerLaborListRoutes(app, loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session' }), pool)
    try {
      const response = await app.inject({ method: 'GET', url: `/api/supplier-contracts${query}`, headers: { cookie: 'test_session=session-test' } })
      assert.equal(response.statusCode, 200, response.body)
      const lists = captured.filter(({ sql }) => sql.includes('LIMIT $') || sql.includes('SELECT c.id::text AS id'))
      assert.ok(lists.length)
      for (const { sql, values } of lists) {
        assert.match(sql, /production_order\.production_order_void_status/)
        assert.match(sql, /production_order\.production_order_workflow_status/)
        assert.match(sql, /production_order_remake_result/)
        assert.match(sql, /pq.deleted_at IS NULL/)
        assert.match(sql, /c.deleted_at IS NULL/)
        assert.match(sql, /NOT \(NULLIF\(BTRIM\(pq.purchaser_union_id/)
        assert.ok(values.includes('on-buyer'))
      }
      if (query.includes('idsOnly')) assert.deepEqual(response.json().ids, ['voided-contract'])
      else {
        assert.equal(response.json().summary.byCategory.voided, 1)
        assert.equal(response.json().summary.byStatus.已作废, 1)
      }
    } finally { await app.close() }
  }
})

test('void time supports date filtering and sorting without substituting modification time', () => {
  const filters = [{ field: 'voidedAt', values: [], empty: 'empty' }]
  assert.deepEqual(parseContractColumnFilters(JSON.stringify(filters)), filters)
  const expressions = contractColumnFilterExpressions as Record<string, { expression: string }>
  assert.match(expressions.voidedAt?.expression ?? '', /production_order_void_confirmed_at/)
  assert.match(expressions.voidedAt?.expression ?? '', /Asia\/Shanghai/)
  assert.doesNotMatch(expressions.voidedAt?.expression ?? '', /updated_at|created_at/)
  assert.match((contractSortExpressions as Record<string, string>).voidedAt ?? '', /production_order_void_confirmed_at/)
  const base = { id: 'c', fields: {}, contract_status: '已作废', voided_at: '2026-11-13T01:02:03.000Z' } as unknown as LaborQueryRow
  assert.equal((mapContractList(base) as Record<string, unknown>).voidedAt, '2026-11-13T01:02:03.000Z')
  assert.equal((mapContractList({ ...base, voided_at: null } as LaborQueryRow) as Record<string, unknown>).voidedAt, null)
})

test('export loader reads the same derived void status and void contracts remain blocked', async () => {
  let sql = ''
  const pool = { query: async (query: string) => { sql = query; return { rows: [] } } } as never
  await loadVisibleContractRows(pool, ['c'], new Set(['super_admin']), 'admin')
  assert.match(sql, /production_order\.production_order_void_status/)
  assert.match(sql, /THEN '已作废'/)
  assert.equal(contractExportDenial('审核通过', '已作废'), 'contract_export_record_forbidden')
  const before = { id: 'c', labor_status: '审核通过', contract_status: '已下发' } as LaborQueryRow
  assert.equal(sameContractExportSnapshot([before], [{ ...before, contract_status: '已作废' }]), false)
})
