import assert from 'node:assert/strict'
import test from 'node:test'
import {
  contractExportFileName,
  contractExportSheetKind,
  isContractSilverMaterial,
  supplierDueDate,
  templateSheetNameForMaterial,
} from './contract-export-dates.js'

test('contract silver grouping uses 银 or S925 without changing shared silver detection', () => {
  assert.equal(isContractSilverMaterial('S925'), true)
  assert.equal(isContractSilverMaterial('s925白银'), true)
  assert.equal(isContractSilverMaterial('纯银'), true)
  assert.equal(isContractSilverMaterial('不锈钢'), false)
  assert.equal(isContractSilverMaterial('9K'), false)
  assert.equal(isContractSilverMaterial(''), false)
  assert.equal(templateSheetNameForMaterial('S925'), '银')
  assert.equal(templateSheetNameForMaterial('不锈钢'), '不锈钢和铜')
  assert.equal(contractExportSheetKind('S925'), '银')
  assert.equal(contractExportSheetKind('纯银'), '银')
  assert.equal(contractExportSheetKind('不锈钢'), '非银')
  assert.equal(contractExportSheetKind(''), '非银')
})

test('due date uses roster values, preserving 佳思不锈钢 and 军盛白银 defaults', () => {
  const exportedAt = new Date('2026-09-10T02:00:00.000Z')
  assert.equal(supplierDueDate(exportedAt, '佳思不锈钢'), '2026-9-20')
  assert.equal(supplierDueDate(exportedAt, '军盛黄铜'), '2026-9-30')
  assert.equal(supplierDueDate(exportedAt, '军盛纯银'), '2026-9-30')
  assert.equal(supplierDueDate(exportedAt, '军盛白银'), '2026-10-5')
  assert.equal(supplierDueDate(exportedAt, ' 军盛黄铜 '), '2026-9-30')
  assert.equal(supplierDueDate(exportedAt, '其他供应商'), '2026-9-30')
  assert.equal(supplierDueDate(exportedAt, '其他供应商', 12), '2026-9-22')
})

test('export file name uses China timestamp', () => {
  assert.match(contractExportFileName(new Date('2026-09-10T02:00:00.000Z')), /^供应商合同_\d{14}\.xlsx$/)
})
