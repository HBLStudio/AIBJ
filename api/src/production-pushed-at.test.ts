import assert from 'node:assert/strict'
import test from 'node:test'
import { buildApp } from './app.js'
import { loadConfig } from '../../shared/config.js'
import { productionPushedAtSql, productionDefaultOrderSql } from './production-pushed-at.js'
import { productionColumnFilterExpressions, productionListFromSqlFor } from './production-order-list-query.js'
import { productionCustomExportCells, productionCustomExportSource } from './production-custom-export-values.js'
import { createProductionCustomExportWorkbook } from './production-custom-export-workbook.js'
import ExcelJS from 'exceljs'

test('push time sort/filter load authoritative quote joins and preserve timestamp type', () => {
  assert.equal(productionColumnFilterExpressions.pushedAt.type, 'date')
  assert.equal(productionColumnFilterExpressions.pushedAt.expression, productionPushedAtSql)
  assert.match(productionListFromSqlFor(productionPushedAtSql), /current_pq ON true/)
  assert.doesNotMatch(productionPushedAtSql, /updated_at|notification|outbox|source_production_order_id/)
})

test('production endpoint orders before pagination; manual sorting overrides and clearing restores default', async () => {
  const captured: string[] = []
  const pool = { query: async (sql: string) => {
    captured.push(sql)
    if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_admin', name: '管理员', user_id: 'admin-id', acting_as_role: null }] }
    if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'super_admin' }] }
    if (sql.startsWith('SELECT po.id, po.feishu_record_id')) return { rows: [{ id: 'order', create_method: 'manual', pushed_at: new Date('2026-11-12T02:03:04Z') }] }
    if (sql.includes('SELECT COUNT(*)')) return { rows: [{ count: '0' }] }
    return { rows: [] }
  } } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  try {
    for (const [suffix, expected] of [
      ['', productionDefaultOrderSql], ['&sortField=createdAt&sortDirection=asc', 'po.created_at ASC NULLS LAST, po.id ASC'],
      ['&sortField=pushedAt&sortDirection=asc', `${productionPushedAtSql} ASC NULLS LAST, po.id ASC`], ['', productionDefaultOrderSql],
    ]) {
      captured.length = 0
      const response = await app.inject({ method: 'GET', url: `/api/production-workspace?view=all&page=2&pageSize=10${suffix}`, headers: { cookie: 'test_session=test' } })
      assert.equal(response.statusCode, 200, response.body)
      assert.equal(response.json().records[0].pushedAt, '2026-11-12T02:03:04.000Z')
      const sql = captured.find(value => value.startsWith('SELECT po.id, po.feishu_record_id'))!
      assert.ok(sql.includes(`ORDER BY ${expected}\n        LIMIT`), sql)
      assert.ok(sql.includes('AS pushed_at'))
    }
    captured.length = 0
    const filters = encodeURIComponent(JSON.stringify([{ field: 'pushedAt', operator: 'between', values: ['2026-11-12', '2026-11-13'] }]))
    const filtered = await app.inject({ method: 'GET', url: `/api/production-workspace?columnFilters=${filters}`, headers: { cookie: 'test_session=test' } })
    assert.equal(filtered.statusCode, 200, filtered.body)
    const totalSql = captured.find(sql => sql.startsWith('SELECT COUNT(*)::text AS count'))!
    assert.ok(totalSql.includes('production_push_quote ON'))
    assert.ok(totalSql.includes(`${productionPushedAtSql}::date BETWEEN`))
  } finally { await app.close() }
})

test('custom export writes push time to seconds in Beijing and leaves missing history blank', async () => {
  const rows: string[][] = []
  for (const [value, expected] of [['2026-11-12T02:03:04Z', '2026-11-12 10:03:04'], [null, '']] as const) {
    const source = productionCustomExportSource({ id: 'order', pushed_at: value })
    assert.deepEqual(productionCustomExportCells(source, ['pushedAt'], { canSeeSupplier: true, canSeeConfirmedLaborFee: true }), [expected])
    rows.push([expected])
  }
  const output = await createProductionCustomExportWorkbook({ fields: ['pushedAt'], headers: ['流程更新时间'], rows, loadAttachment: async () => null })
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(output.buffer)
  const sheet = workbook.getWorksheet('生产单')!
  assert.equal(sheet.getCell('A1').value, '流程更新时间')
  assert.equal(sheet.getCell('A2').value, '2026-11-12 10:03:04')
  assert.ok(sheet.getCell('A3').value == null || sheet.getCell('A3').value === '')
})
