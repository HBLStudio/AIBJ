import assert from 'node:assert/strict'
import test from 'node:test'
import { productionCreationInputSchema } from './production-creation-input.js'
import { productionDetailPayloadForRole } from '../api/src/production-order-detail.js'

const common = { sku: '', material: 'S925', style: '戒指', orderType: '样品', urgency: '正常交期', orderQuantity: '0', productionRequirements: '按图制作' }
test('labor identities skip the CAD choice and retain independent zero amounts', () => {
  const design = productionCreationInputSchema.parse({ ...common, creationRole: 'design_dev', supplierUnitPrice: '0', gramWeight: '1', importedTotal: '参考金额' })
  assert.equal(design.needsCadConfirmation, false)
  assert.equal(design.needsProductImages, true)
  assert.equal(design.supplierUnitPrice, '0')
  assert.equal(design.confirmedLaborFee, '')
  assert.equal(design.salePrice, '')
  assert.equal(design.importedTotal, '参考金额')
  const quoter = productionCreationInputSchema.parse({ ...common, creationRole: 'quoter', confirmedLaborFee: '0', castingWeight: '2' })
  assert.equal(quoter.confirmedLaborFee, '0')
  assert.equal(quoter.supplierUnitPrice, '')
})
test('business CAD and product-image choices and common required data remain mandatory', () => {
  assert.equal(productionCreationInputSchema.safeParse({ ...common, creationRole: 'sales' }).success, false)
  assert.equal(productionCreationInputSchema.safeParse({ ...common, creationRole: 'sales', needsCadConfirmation: true }).success, false)
  assert.equal(productionCreationInputSchema.safeParse({ ...common, creationRole: 'quoter', material: '' }).success, false)
  assert.equal(productionCreationInputSchema.safeParse({ ...common, creationRole: 'design_dev', supplierUnitPrice: '-1' }).success, false)
})

test('validation lists every applicable missing choice alongside unrelated invalid fields', () => {
  for (const orderType of ['样品', '大货', '串珠款']) {
    const result = productionCreationInputSchema.safeParse({ ...common, orderType, creationRole: 'sales', material: '' })
    assert.equal(result.success, false)
    if (!result.success) assert.deepEqual(result.error.issues.map(({ path }) => path[0]), [
      'material', ...(orderType === '串珠款' ? [] : ['needsCadConfirmation', 'needsProductImages']), ...(orderType === '大货' ? ['needsMold'] : []),
    ])
  }
  const complete = productionCreationInputSchema.parse({ ...common, orderType: '大货', creationRole: 'sales', needsCadConfirmation: false, needsProductImages: false, needsMold: false })
  assert.equal(complete.needsCadConfirmation, false)
  assert.equal(complete.needsProductImages, false)
  assert.equal(complete.needsMold, false)
  assert.equal(complete.orderQuantity, '0')
})

test('串珠款 creation skips CAD and mold choices', () => {
  const bead = productionCreationInputSchema.parse({ ...common, orderType: '串珠款', creationRole: 'sales' })
  assert.equal(bead.orderType, '串珠款')
  assert.equal(bead.needsCadConfirmation, false)
  assert.equal(bead.needsProductImages, false)
  assert.equal(bead.needsMold, false)
})
test('hidden fields cannot cross identities or disclose procurement information', () => {
  assert.equal(productionCreationInputSchema.safeParse({ ...common, creationRole: 'sales', needsCadConfirmation: true, supplierUnitPrice: '1' }).success, false)
  assert.equal(productionCreationInputSchema.safeParse({ ...common, creationRole: 'design_dev', confirmedLaborFee: '1' }).success, false)
  assert.equal(productionCreationInputSchema.safeParse({ ...common, creationRole: 'quoter', salePrice: '1' }).success, false)
  const payload = { supplier: '供应商', supplierUnitPrice: 1, confirmedLaborFee: 2, supplierNote: '供应商备注', importedTotal: '4', gramWeight: '1' }
  assert.deepEqual(productionDetailPayloadForRole(payload, false), { gramWeight: '1' })
  assert.deepEqual(productionDetailPayloadForRole(payload, true), payload)
})
