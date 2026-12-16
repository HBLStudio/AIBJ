import assert from 'node:assert/strict'
import test from 'node:test'
import { allGridColumns, allGridAttachmentColumns } from './productionOrderGridModel'
import { productionSupplierDetailsMissingFields } from '../../shared/production-supplier-details'
import { productionAvailableFields, productionFields, defaultProductionVisibleFields, productionFieldValue, productionColumnStorageKey, isMissingSupplierDetail, type ProductionListRecord } from './productionWorkspaceTypes'

test('supplier confirmation distinguishes missing choices from explicit no and zero in the production list', () => {
  const deferred = { workflowChoicesDeferred: true, orderQuantity: 0 }
  const bulk = { supplierMissingDetails: productionSupplierDetailsMissingFields('大货', deferred) }
  assert.equal(isMissingSupplierDetail(bulk, 'needsProductImages'), true)
  assert.equal(isMissingSupplierDetail(bulk, 'needsMold'), true)
  assert.equal(isMissingSupplierDetail(bulk, 'needsCadConfirmation'), false)
  assert.equal(isMissingSupplierDetail(bulk, 'orderQuantity'), false)
  const sample = { supplierMissingDetails: productionSupplierDetailsMissingFields('样品', { ...deferred, needsProductImages: false, orderQuantity: '' }) }
  assert.equal(isMissingSupplierDetail(sample, 'needsProductImages'), false)
  assert.equal(isMissingSupplierDetail(sample, 'needsMold'), false)
  assert.equal(isMissingSupplierDetail(sample, 'orderQuantity'), true)
  const complete = { supplierMissingDetails: productionSupplierDetailsMissingFields('大货', { ...deferred, orderQuantity: '0', needsProductImages: false, needsMold: false }) }
  assert.deepEqual(complete.supplierMissingDetails, [])
  assert.equal(isMissingSupplierDetail(complete, 'needsMold'), false)
  assert.equal(isMissingSupplierDetail({}, 'needsProductImages'), false)
})

test('current sales creation fields and attachments have configurable list columns visible by default', () => {
  const ids = productionFields.map(({ id }) => id)
  for (const { key } of allGridColumns.filter(({ key }) => !['confirmedLaborFee', 'supplierNote'].includes(key))) assert.ok(ids.includes(key === 'handlerId' ? 'handler' : key), `missing creation field: ${key}`)
  for (const { slot } of allGridAttachmentColumns) assert.ok(ids.includes(slot === 'productImages' ? 'image' : slot), `missing attachment: ${slot}`)
  assert.equal(new Set(ids).size, ids.length)
  assert.deepEqual(defaultProductionVisibleFields, ids)
  assert.ok(ids.includes('finalConfirmationImages'))
})

test('all-columns display still excludes procurement-sensitive columns for sales', () => {
  const hidden = productionAvailableFields(false).map(({ id }) => id)
  const allowed = productionAvailableFields(true).map(({ id }) => id)
  for (const id of ['supplier', 'supplierUnitPrice', 'importedTotal']) {
    assert.equal(hidden.includes(id), false, `${id} must not be configurable by sales`)
    assert.equal(allowed.includes(id), true, `${id} must be configurable when authorized`)
  }
  assert.equal(allowed.includes('supplierNote'), false, 'supplier comments belong to the labor comment feed')
})

test('new list values preserve zero, false, long text and missing history without synthetic defaults', () => {
  const record = { orderQuantity: '0', customerVersionFee: '0', needsCadConfirmation: false, needsMold: true, remark: '第一行\n第二行', dxfFiles: [{ url: '/drawing.dxf', name: 'drawing.dxf', fileToken: '' }] } as ProductionListRecord
  assert.equal(productionFieldValue('orderQuantity', record), '0')
  assert.equal(productionFieldValue('customerVersionFee', record), '0')
  assert.equal(productionFieldValue('needsCadConfirmation', record), '否')
  assert.equal(productionFieldValue('needsMold', record), '是')
  assert.equal(productionFieldValue('remark', record), '第一行\n第二行')
  assert.equal(productionFieldValue('dxfFiles', record), '1')
  for (const field of ['style', 'material', 'supplierUnitPrice', 'packagingImages']) assert.equal(productionFieldValue(field, record), '')
  assert.equal(productionFieldValue('needsMold', { ...record, needsMold: null }), '')
  assert.equal(productionColumnStorageKey, 'aibj.production-table-columns.v2')
})
