import assert from 'node:assert/strict'
import test from 'node:test'
import ExcelJS from 'exceljs'
import { buildSupplierRosterWorkbook, type SupplierRosterExportRow } from './supplier-roster-export.js'
import { resolveSupplierIdentity } from './supplier-roster-identity.js'
import { assertSupplierOverwriteNames, resolveSupplierOverwrite } from './supplier-roster-overwrite.js'

const users = [{ name: '甲', union_id: 'union-a', is_active: true }]
test('overwrite requires explicit code for existing identities and accepts a unique new-name row', () => {
  assert.equal(resolveSupplierOverwrite([{ rowNumber: 2, supplierName: '新供应商', purchaser: '甲' }], users)[0]?.unionId, 'union-a')
  assert.throws(() => resolveSupplierOverwrite([{ rowNumber: 2, supplierName: '旧名', purchaser: '无人' }], users), /person_not_unique/)
  assert.throws(() => resolveSupplierOverwrite([{ rowNumber: 2, supplierCode: 'bad', supplierName: '新供应商', purchaser: '甲' }], users), /invalid_row/)
})

test('export workbook contains requested identity/history, buyer, lead-time and status columns and exact row values', async () => {
  const rows: SupplierRosterExportRow[] = [{ supplier_code: 'SUP-00001', supplier_name: '甲厂', name_history: ['甲厂', '旧甲厂'], purchaser_union_id: 'union-a', purchaser_name: '甲', lead_time: '14天', is_active: false }]
  const bytes = await buildSupplierRosterWorkbook(rows)
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(bytes as never)
  const sheet = workbook.getWorksheet('供应商花名册')!
  assert.deepEqual([1,2,3,4,5,6,7,8].map(col => sheet.getCell(1,col).value), ['供应商唯一编号','供应商名称','历史曾用名','采购员','采购员飞书统一身份','货期','状态','名称核对状态'])
  assert.deepEqual([1,2,3,4,5,6,7,8].map(col => sheet.getCell(2,col).value), ['SUP-00001','甲厂','甲厂；旧甲厂','甲','union-a','14天','已删除','待核对'])
})

test('identity resolver rejects name collisions across deleted identities; explicit code matches only its identity', async () => {
  const calls: unknown[][] = []
  const db = { query: async (sql: string, params: unknown[]) => {
    calls.push([sql, ...params])
    if (sql.includes('COUNT(DISTINCT supplier_code)')) return { rows: [{ count: '2' }] }
    if (sql.includes('FROM reference_records')) return { rows: [{ supplierCode: 'SUP-00001', supplierName: '现名', purchaserUnionId: 'union-a', active: true }] }
    if (sql.includes('AS matches')) return { rows: [{ matches: true }] }
    return { rows: [] }
  } }
  await assert.rejects(resolveSupplierIdentity(db as never, { supplierName: '曾用名' }), /ambiguous/)
  const explicit = await resolveSupplierIdentity(db as never, { supplierCode: 'SUP-00001', supplierName: '旧名' })
  assert.equal(explicit.supplierCode, 'SUP-00001')
  assert.equal(calls.length, 4)
})


test('overwrite keeps explicitly coded duplicate names and refuses new collisions introduced by rename', () => {
  const current = [
    { supplier_code: 'SUP-00001', payload: { fields: { 供应商名称: '同名' } } },
    { supplier_code: 'SUP-00002', payload: { fields: { 供应商名称: '同名' } } },
    { supplier_code: 'SUP-00003', payload: { fields: { 供应商名称: '独立名' } } },
  ]
  const source = (supplierCode: string, supplierName: string, rowNumber: number) => ({ rowNumber, supplierCode, supplierName, purchaser: '甲' })
  assert.doesNotThrow(() => assertSupplierOverwriteNames([source('SUP-00001','同名',2),source('SUP-00002','同名',3)], current))
  assert.throws(() => assertSupplierOverwriteNames([source('SUP-00001','新同名',2),source('SUP-00003','新同名',3)], current), /new_duplicate_name/)
  assert.throws(() => assertSupplierOverwriteNames([source('SUP-00001','同名',2),{ rowNumber:3,supplierName:'同名',purchaser:'甲' }], current), /new_duplicate_name/)
})
