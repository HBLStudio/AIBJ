import assert from 'node:assert/strict'
import test from 'node:test'
import ExcelJS from 'exceljs'
import { toContractExportRecord, toPurchaseExportRecord } from './contract-export.js'
import { contractExportFollowerName, loadContractExportFollowerNames } from './contract-export-people.js'
import { createPurchaseWorkbook } from './purchase-export-workbook.js'
import type { LaborQueryRow } from './labor-workspace-access.js'

function row(overrides: Partial<LaborQueryRow> = {}): LaborQueryRow {
  return {
    id: 'contract-person', production_quote_id: 'quote-person',
    fields: {}, purchaser_name: '采购人员', ...overrides,
  } as LaborQueryRow
}

test('contract and purchase exports display the follower name from a person object', () => {
  const input = row({ fields: { 跟单员: [{ id: 'on_follower', name: '跟单甲' }] } })
  assert.equal(toContractExportRecord(input).handler, '跟单甲')
  assert.equal(toPurchaseExportRecord(input).handler, '跟单甲')
})

test('purchase export displays the production follower name instead of its union ID', () => {
  const input = row({
    fields: { 跟单员: '旧跟单' },
    production_order_payload: { fields: { 跟单员: [{ id: 'on_current', name: '当前跟单' }] } },
  })
  assert.equal(toPurchaseExportRecord(input).handler, '当前跟单')
})

test('exports never replace a missing follower with the purchaser', () => {
  const input = row()
  assert.equal(toContractExportRecord(input).handler, '')
  assert.equal(toPurchaseExportRecord(input).handler, '')
})

test('unresolved follower identifiers are not exported as names', () => {
  for (const value of [[{ id: 'on_missing' }], 'on_missing', [{ text: 'on_missing', type: 'text' }], 'ou_invalid']) {
    const input = row({ fields: { 跟单员: value } })
    assert.equal(toContractExportRecord(input).handler, '')
    assert.equal(toPurchaseExportRecord(input).handler, '')
  }
})

test('batch lookup resolves union IDs once and keeps names for inactive historical followers', async () => {
  const inputs = [
    row({ fields: { 跟单员: [{ id: 'on_follower', name: '旧姓名' }] } }),
    row({ fields: { 跟单员: JSON.stringify([{ union_id: 'on_follower' }]) } }),
    row({ fields: { 跟单员: [{ text: 'on_follower', type: 'text' }] } }),
  ]
  let calls = 0
  const pool = { query: async (sql: string, values: unknown[]) => {
    calls += 1
    assert.deepEqual(values, [['on_follower']])
    assert.match(sql, /feishu_union_id = ANY/)
    assert.doesNotMatch(sql, /is_active|open_id/)
    return { rows: [{ feishu_union_id: 'on_follower', name: '本地姓名' }] }
  } }
  const names = await loadContractExportFollowerNames(pool as never, inputs, 'supplier-contract')
  assert.equal(calls, 1)
  for (const input of inputs) {
    assert.equal(toContractExportRecord(input, null, '', [], names).handler, '本地姓名')
    assert.equal(toPurchaseExportRecord(input, null, '', [], names).handler, '本地姓名')
  }
})

test('purchase resolves the current local production handler without using an old follower', async () => {
  const input = row({
    fields: { 跟单员: [{ id: 'on_old', name: '旧跟单' }] },
    production_order_payload: { handlerId: 'on_current' },
  })
  const pool = { query: async (_sql: string, values: unknown[]) => {
    assert.deepEqual(values, [['on_current']])
    return { rows: [{ feishu_union_id: 'on_current', name: '当前跟单' }] }
  } }
  const names = await loadContractExportFollowerNames(pool as never, [input], 'purchase')
  assert.equal(toPurchaseExportRecord(input, null, '', [], names).handler, '当前跟单')
})

test('name-only snapshots remain readable without a lookup and roles are never names', async () => {
  const pool = { query: async () => { assert.fail('no union ID to resolve') } }
  for (const value of [' 跟单甲 ', [{ name: '跟单甲' }], { users: [{ name: '跟单甲' }] }]) {
    const input = row({ fields: { 跟单员: value } })
    const names = await loadContractExportFollowerNames(pool as never, [input], 'supplier-contract')
    assert.equal(contractExportFollowerName(input, 'supplier-contract', names), '跟单甲')
  }
  for (const value of ['跟单员', '未分配', [{ id: 'ou_invalid', id_type: 'open_id' }]]) {
    const input = row({ fields: { 跟单员: value } })
    await loadContractExportFollowerNames(pool as never, [input], 'supplier-contract')
    assert.equal(contractExportFollowerName(input, 'supplier-contract'), '')
  }
})

test('missing local names use a real snapshot name and never expose identifiers', async () => {
  const pool = { query: async () => ({ rows: [{ feishu_union_id: 'on_known', name: null }] }) }
  for (const [value, expected] of [
    [[{ id: 'on_known', name: '历史姓名' }], '历史姓名'],
    [[{ id: 'on_known' }], ''],
    ['on_missing', ''],
  ] as const) {
    const input = row({ fields: { 跟单员: value } })
    const names = await loadContractExportFollowerNames(pool as never, [input], 'supplier-contract')
    assert.equal(contractExportFollowerName(input, 'supplier-contract', names), expected)
  }
})

test('database lookup errors propagate before an export can be issued', async () => {
  const pool = { query: async () => { throw new Error('database unavailable') } }
  await assert.rejects(loadContractExportFollowerNames(
    pool as never, [row({ fields: { 跟单员: 'on_follower' } })], 'purchase',
  ), /database unavailable/)
})

test('generated purchase workbook writes the resolved follower name to the follower cell', async () => {
  const input = row({
    supplier_name: '易发配件',
    fields: { 材质: 'S925', SKU: 'ZC43-18K-18', 数量: 25, 跟单员: 'on_follower' },
  })
  const pool = { query: async () => ({ rows: [{ feishu_union_id: 'on_follower', name: '跟单甲' }] }) }
  const names = await loadContractExportFollowerNames(pool as never, [input], 'purchase')
  const output = await createPurchaseWorkbook([toPurchaseExportRecord(input, null, '', [], names)], { loadImage: async () => null })
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(output.buffer as never)
  assert.equal(workbook.getWorksheet('易发配件')!.getCell('I4').value, '跟单甲')
})
