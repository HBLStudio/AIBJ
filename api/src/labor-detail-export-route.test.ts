import assert from 'node:assert/strict'
import test from 'node:test'
import cookie from '@fastify/cookie'
import ExcelJS from 'exceljs'
import Fastify from 'fastify'
import { loadConfig } from '../../shared/config.js'
import { registerLaborDetailExportRoute } from './labor-detail-export.js'
import type { LaborQueryRow } from './labor-workspace-access.js'

function record(overrides: Partial<LaborQueryRow> = {}): LaborQueryRow {
  return {
    id: 'labor-1', production_quote_id: 'pq-1', feishu_record_id: 'rec-1', production_record_id: 'order-1',
    supplier_name: '原供应商', labor_type: '原始工费', labor_status: '报价处理', contract_status: '未下发',
    quoter_union_id: 'union-quoter', quoter_name: '测试报价员', purchaser_union_id: null, purchaser_name: null,
    final_amount: 999, final_price: '12.50', final_plate_fee: '30', sync_status: 'synced',
    created_at: '2026-10-28', updated_at: '2026-10-28',
    fields: { SKU: 'SKU-1', 生产要求: '抛光', 下单数量: '8', 修改供应商: '当前供应商', 工费: '90', 给供应商的版费: '80' },
    ...overrides,
  }
}

async function fixture(rows: LaborQueryRow[], role = 'quoter') {
  const statements: string[] = []
  const pool = {
    async query(sql: string) {
      statements.push(sql)
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'union-quoter', name: '测试报价员', user_id: 'user-1', acting_as_role: null }] }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: role }] }
      if (sql.includes('FROM labor_fee_confirmations')) return { rows }
      return { rows: [] }
    },
  }
  const app = Fastify()
  await app.register(cookie)
  await registerLaborDetailExportRoute(app, loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session' }), pool as never)
  return { app, statements }
}

test('labor detail export API maps the current supplier and final amounts in selection order', async () => {
  const { app, statements } = await fixture([
    record(),
    record({ id: 'labor-2', production_quote_id: 'pq-2', feishu_record_id: 'rec-2', final_price: 0, final_plate_fee: 0,
      fields: { SKU: 'SKU-2', 生产要求: '保留原文', 下单数量: '2', 工费: '90', 给供应商的版费: '80' } }),
    record({ id: 'labor-3', production_quote_id: 'pq-3', feishu_record_id: 'rec-3', supplier_name: null, final_price: null, final_plate_fee: null, fields: { SKU: 'SKU-3' } }),
  ])
  try {
    const response = await app.inject({ method: 'POST', url: '/api/labor-fee-confirmations/detail-export',
      headers: { cookie: 'test_session=test' }, payload: { recordIds: ['labor-2', 'labor-1', 'labor-3'] } })
    assert.equal(response.statusCode, 200, response.body)
    assert.match(response.headers['content-type']!, /spreadsheetml/)
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.load(response.rawPayload)
    const sheet = workbook.getWorksheet('工费明细')!
    assert.equal(sheet.rowCount, 4)
    assert.equal(sheet.columnCount, 24)
    for (const [offset, sku, supplier, price, fee] of [
      [2, 'SKU-2', '原供应商', 0, 0],
      [3, 'SKU-1', '当前供应商', 12.5, 30],
      [4, 'SKU-3', null, null, null],
    ] as const) {
      assert.equal(sheet.getCell(offset, 2).value, sku)
      assert.equal(sheet.getCell(offset, 6).value, supplier)
      assert.equal(sheet.getCell(offset, 23).value, price)
      assert.equal(sheet.getCell(offset, 24).value, fee)
    }
    assert.equal(sheet.getCell('G2').value, '保留原文')
    assert.equal(sheet.getCell('H2').value, 2)
    assert.equal(statements.some((sql) => /^\s*(UPDATE|INSERT|DELETE)/i.test(sql)), false)
    const query = statements.find((sql) => sql.includes('FROM labor_fee_confirmations'))!
    assert.match(query, /pq.deleted_at IS NULL/)
    assert.match(query, /l.deleted_at IS NULL/)
    assert.match(query, /pq.effective_quoter_union_id =/)
  } finally { await app.close() }
})

test('labor detail export API follows detail fallbacks and preserves missing legacy plate fees', async () => {
  const { app } = await fixture([
    record({ final_price: null, final_plate_fee: null }),
    record({ id: 'labor-2', production_quote_id: 'pq-2', feishu_record_id: 'rec-2', legacy_labor_id: 'legacy-2', final_price: null, final_plate_fee: null }),
  ])
  try {
    const response = await app.inject({ method: 'POST', url: '/api/labor-fee-confirmations/detail-export',
      headers: { cookie: 'test_session=test' }, payload: { recordIds: ['labor-1', 'labor-2'] } })
    assert.equal(response.statusCode, 200, response.body)
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.load(response.rawPayload)
    const sheet = workbook.getWorksheet('工费明细')!
    assert.equal(sheet.getCell('W2').value, 90)
    assert.equal(sheet.getCell('X2').value, 80)
    assert.equal(sheet.getCell('W3').value, 90)
    assert.equal(sheet.getCell('X3').value, null)
  } finally { await app.close() }
})

test('labor detail export API retains login, role, selection and visibility checks', async () => {
  const { app } = await fixture([])
  try {
    const inject = (recordIds: string[], authenticated = true) => app.inject({
      method: 'POST', url: '/api/labor-fee-confirmations/detail-export',
      headers: authenticated ? { cookie: 'test_session=test' } : {}, payload: { recordIds },
    })
    assert.equal((await inject(['labor-1'], false)).statusCode, 401)
    assert.equal((await inject([])).statusCode, 400)
    assert.equal((await inject(Array.from({ length: 101 }, (_, index) => `labor-${index}`))).statusCode, 400)
    assert.equal((await inject(['missing'])).statusCode, 403)
  } finally { await app.close() }
  const reader = await fixture([record()], 'labor_fee_reader')
  try {
    const response = await reader.app.inject({ method: 'POST', url: '/api/labor-fee-confirmations/detail-export',
      headers: { cookie: 'test_session=test' }, payload: { recordIds: ['labor-1'] } })
    assert.equal(response.statusCode, 403)
  } finally { await reader.app.close() }
})
