import assert from 'node:assert/strict'
import test from 'node:test'
import { toContractExportRecord } from './contract-export.js'
import type { LaborQueryRow } from './labor-workspace-access.js'

function row(fields: Record<string, unknown>) {
  return { id: 'contract', production_quote_id: 'quote', supplier_name: '供应商', fields } as unknown as LaborQueryRow
}
test('new designer identity exports product and packaging images independently of material', () => {
  const record = toContractExportRecord(row({ 建单身份: 'design_dev', 材质: 'S925', 设计开发上传: true,
    产品图: [{ asset_id: 'product-local', name: 'product.png' }], 包装图: [{ asset_id: 'packaging-local', name: 'packaging.png' }],
  }))
  assert.deepEqual(record.cadImages.map(({ fileToken, kind }) => ({ fileToken, kind })), [
    { fileToken: 'product-local', kind: 'product' }, { fileToken: 'packaging-local', kind: 'packaging' },
  ])
})
test('new quoter identity uses its product image when no CAD attachment was supplied', () => {
  const record = toContractExportRecord(row({ 建单身份: 'quoter', 材质: 'S925', 产品图: [{ asset_id: 'product-local' }], CAD图: [] }))
  assert.deepEqual(record.cadImages.map(({ fileToken }) => fileToken), ['product-local'])
  const withCad = toContractExportRecord(row({ 建单身份: 'quoter', 材质: 'S925', 产品图: [{ asset_id: 'product-local' }], CAD图: [{ asset_id: 'cad-local' }] }))
  assert.deepEqual(withCad.cadImages.map(({ fileToken }) => fileToken), ['cad-local'])
})
