import assert from 'node:assert/strict'
import test from 'node:test'
import {
  arrangeProductionCustomExportFields,
  canUseProductionCustomExport,
  initialProductionCustomExportFields,
  moveProductionCustomExportField,
  normalizeProductionCustomExportFields,
  productionCustomExportFields,
} from './production-custom-export.js'

test('custom export is available to every production workspace role and keeps role-limited fields', () => {
  for (const role of ['super_admin', 'sales', 'order_follower', 'design_dev', 'quoter', 'production_closer', 'production_reader', 'workspace_reader', 'workspace_editor']) {
    assert.equal(canUseProductionCustomExport([role]), true)
  }
  assert.equal(canUseProductionCustomExport(['unrelated_role']), false)
  const fields = normalizeProductionCustomExportFields(['sku', 'supplier', 'sku', 'unknown', 'image'], false, false)
  assert.deepEqual(fields, ['sku', 'image'])
  assert.equal(productionCustomExportFields(true, true).some((field) => field.id === 'supplier'), true)
  for (const canSeeFee of [false, true]) {
    assert.equal(productionCustomExportFields(true, canSeeFee).some((field) => String(field.id) === 'confirmedLaborFee'), false)
    assert.deepEqual(normalizeProductionCustomExportFields(['sku', 'confirmedLaborFee', 'laborFlow'], true, canSeeFee), ['sku', 'laborFlow'])
  }
})

test('the first export snapshots the current view until the user changes it', () => {
  assert.equal(productionCustomExportFields(false).find((field) => field.id === 'remark')?.label, '业务备注')
  assert.deepEqual(initialProductionCustomExportFields(['remark', 'sku', 'supplier'], false), ['remark', 'sku'])
  const arranged = arrangeProductionCustomExportFields(['remark', 'sku'], false)
  assert.deepEqual(arranged.selected, ['remark', 'sku'])
  assert.equal(arranged.order[0], 'remark')
  assert.equal(arranged.order.at(-1) === 'recordId' || arranged.order.includes('image'), true)
  assert.deepEqual(moveProductionCustomExportField(arranged.order, 'sku', 'remark', false).slice(0, 2), ['sku', 'remark'])
})

test('retired production supplier note is removed from old export preferences', () => {
  assert.equal(productionCustomExportFields(true).some((field) => String(field.id) === 'supplierNote'), false)
  assert.deepEqual(normalizeProductionCustomExportFields(['supplierNote', 'sku', 'remark'], true), ['sku', 'remark'])
})
