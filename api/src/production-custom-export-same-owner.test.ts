import assert from 'node:assert/strict'
import test from 'node:test'
import ExcelJS from 'exceljs'
import { initialProductionCustomExportFields } from '../../shared/production-custom-export.js'

import { customExportSameOwnerFixture } from '../test-support/production-custom-export-fixture.js'

const endpoint = '/api/production-workspace/custom-export'
const preference = endpoint + '/preference'
const columns = ['recordId', 'supplier', 'supplierUnitPrice', 'importedTotal', 'followerSku']

test('the actual list field snapshot exports 86 rows with same-owner supplier data protected per row', async t => {
  const f = await customExportSameOwnerFixture({ count: 86 })
  t.after(() => f.app.close())
  const list = await f.request('GET', '/api/production-workspace')
  assert.equal(list.statusCode, 200, list.body)
  assert.equal(list.json().permissions.canSeeSupplier, true)
  const fields = initialProductionCustomExportFields(columns, list.json().permissions.canSeeSupplier, false)
  const save = await f.request('PUT', preference, { fields })
  assert.equal(save.statusCode, 200, save.body)
  const response = await f.request('POST', endpoint, { recordIds: f.rows.map(row => row.id), fields, listOrder: { sorts: [], personalView: false } })
  assert.equal(response.statusCode, 200, response.body)
  const book = new ExcelJS.Workbook()
  await book.xlsx.load(response.rawPayload as never)
  const sheet = book.worksheets[0]!
  assert.deepEqual((sheet.getRow(1).values as unknown[]).slice(1), ['记录编号', '供应商', '供应商单价（参考）', '原表合计（参考）', '跟单 SKU'])
  assert.equal(sheet.rowCount, 87)
  assert.deepEqual([1, 2, 3, 4, 5].map(col => sheet.getCell(2, col).value), ['SC-EXPORT-1', '供应商1', '0', '0', 'FOLLOWER-1'])
  for (const index of [3, 4, 6, 7, 87]) {
    for (const col of [2, 3, 4, 5]) assert.equal(sheet.getCell(index, col).value, null, `row ${index}, col ${col}`)
  }
  assert.equal(sheet.getCell('B5').value, '供应商4')
})

test('existing supplier column preferences survive reopening for an allowed same-owner account', async t => {
  const f = await customExportSameOwnerFixture({ saved: ['supplier', 'sku', 'confirmedLaborFee', 'supplier', 'retired'] })
  t.after(() => f.app.close())
  const response = await f.request('GET', preference)
  assert.equal(response.statusCode, 200)
  assert.deepEqual(response.json().fields, ['supplier', 'sku'])
  assert.ok(response.json().available.some((field: { id: string }) => field.id === 'supplier'))
  assert.equal(f.counts().writes, 0)
})

for (const change of ['bridge', 'denySource', 'denyTarget'] as const) {
  test(`revoking ${change} rejects old selected columns and filters the read preference without overwriting it`, async t => {
    const f = await customExportSameOwnerFixture({ saved: columns })
    t.after(() => f.app.close())
    assert.equal((await f.request('PUT', preference, { fields: columns })).statusCode, 200)
    const before = f.counts()
    f.policy[change] = change !== 'bridge'
    const response = await f.request('POST', endpoint, { recordIds: ['export-1'], fields: columns })
    assert.equal(response.statusCode, 400, response.body)
    assert.equal(response.json().error, 'production_custom_export_fields_invalid')
    assert.equal((await f.request('PUT', preference, { fields: columns })).statusCode, 400)
    assert.deepEqual((await f.request('GET', preference)).json().fields, ['recordId', 'followerSku'])
    assert.deepEqual(f.saved.fields, columns)
    assert.deepEqual(f.counts(), before)
  })
}

for (const role of ['workspace_reader', 'workspace_editor']) {
  test(`${role} retains full supplier export according to the configured production scope`, async t => {
    const f = await customExportSameOwnerFixture({ roles: [role], bridge: false })
    t.after(() => f.app.close())
    const response = await f.request('POST', endpoint, { recordIds: ['export-2'], fields: ['supplier', 'supplierUnitPrice'] })
    assert.equal(response.statusCode, 200, response.body)
    const book = new ExcelJS.Workbook()
    await book.xlsx.load(response.rawPayload as never)
    assert.equal(book.worksheets[0]!.getCell('A2').value, '供应商2')
    assert.equal(book.worksheets[0]!.getCell('B2').value, '11')
  })
}

test('dual-role accounts need both edit grants and never expose other owners supplier cells', async t => {
  const f = await customExportSameOwnerFixture({ roles: ['sales', 'order_follower'] })
  t.after(() => f.app.close())
  const response = await f.request('POST', endpoint, { recordIds: ['export-1', 'export-2'], fields: ['supplier'] })
  assert.equal(response.statusCode, 200, response.body)
  const book = new ExcelJS.Workbook()
  await book.xlsx.load(response.rawPayload as never)
  assert.equal(book.worksheets[0]!.getCell('A2').value, '供应商1')
  assert.equal(book.worksheets[0]!.getCell('A3').value, null)
  f.policy.denyTarget = true
  assert.equal((await f.request('POST', endpoint, { recordIds: ['export-1'], fields: ['supplier'] })).statusCode, 400)
})

test('unknown and duplicate columns remain invalid and missing selected records reject the whole file', async t => {
  const f = await customExportSameOwnerFixture()
  t.after(() => f.app.close())
  for (const fields of [['supplier', 'retired'], ['supplier', 'supplier']]) {
    assert.equal((await f.request('POST', endpoint, { recordIds: ['export-1'], fields })).statusCode, 400)
  }
  const response = await f.request('POST', endpoint, { recordIds: ['export-1', 'missing'], fields: ['supplier'] })
  assert.equal(response.statusCode, 403, response.body)
  assert.equal(response.json().error, 'production_custom_export_record_forbidden')
})

test('another persons joint ownership stays hidden while issued records retain their original follower SKU visibility', async t => {
  const f = await customExportSameOwnerFixture({ count: 4 })
  t.after(() => f.app.close())
  f.rows[2]!.salesperson_union_id = 'other-person'
  f.rows[2]!.handler_union_id = 'other-person'
  Object.assign(f.rows[1]!, { contract_status: '已下发' })
  const response = await f.request('POST', endpoint, { recordIds: ['export-2', 'export-3'], fields: ['supplier', 'followerSku'] })
  assert.equal(response.statusCode, 200, response.body)
  const book = new ExcelJS.Workbook()
  await book.xlsx.load(response.rawPayload as never)
  const sheet = book.worksheets[0]!
  assert.deepEqual([sheet.getCell('A2').value, sheet.getCell('B2').value], [null, 'FOLLOWER-2'])
  assert.deepEqual([sheet.getCell('A3').value, sheet.getCell('B3').value], [null, null])
})
