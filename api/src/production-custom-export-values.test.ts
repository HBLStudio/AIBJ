import assert from 'node:assert/strict'
import test from 'node:test'
import { productionCustomExportCells, type ProductionCustomExportSource } from './production-custom-export-values.js'

function source(overrides: Partial<ProductionCustomExportSource> = {}): ProductionCustomExportSource {
  return {
    id: 'order-1', businessId: 'SC202611020001', feishuRecordId: null, mabangOrder: 'MB001', sku: 'ORDER-SKU',
    payloadSku: null, quoteSku: null, businessSku: 'BIZ-SKU', followerSku: 'FOLLOW-SKU',
    businessRequirements: '做亮面', followerRequirements: '跟单备注', createMethod: 'manual', orderType: '大货',
    payloadOrderType: null, workflowStatus: '待指派跟单员', handlerUnionId: null, handlerName: '跟单甲',
    salespersonName: '业务甲', quoterName: '报价甲', purchaserName: '采购甲', supplier: '供应商甲',
    createdAt: '2026-11-02T02:03:04.000Z', updatedAt: null, contractStatus: null, laborStatus: null, cadResult: null,
    sampleResult: null, remakeResult: null, shipped: null, voidStatus: null, needsCadConfirmation: 'true',
    salePrice: '12.5', saleCurrency: 'USD', saleExchangeRate: '7.1', salePriceRmb: '88.75',
    productImages: [{ name: 'front.png', file_token: 'img-1' }, { name: 'side.png', file_token: 'img-2' }],
    listPayload: { urgency: '紧急', needsCadConfirmation: true, customerLogos: [{ name: 'logo.ai', file_token: 'logo-1' }], laborFlow: '是' },
    ...overrides,
  }
}

const sales = { canSeeSupplier: false, canSeeConfirmedLaborFee: false }

test('custom export cells follow the list labels and hide follower data before contract issue', () => {
  const cells = productionCustomExportCells(source(), ['recordId', 'sku', 'followerSku', 'status', 'image', 'customerLogos', 'createdAt', 'salePrice', 'needsCadConfirmation', 'createMethod'], sales)
  assert.deepEqual(cells.slice(0, 4), ['SC202611020001', 'BIZ-SKU', '', '业务指派跟单'])
  assert.deepEqual(cells[4], { attachments: [{ fileToken: 'img-1', name: 'front.png', contentType: undefined }, { fileToken: 'img-2', name: 'side.png', contentType: undefined }] })
  assert.deepEqual(cells[5], { attachments: [{ fileToken: 'logo-1', name: 'logo.ai', contentType: undefined }] })
  assert.deepEqual(cells.slice(6), ['2026-11-02 10:03:04', '12.5', '是', '手动新建'])
})

test('issued contracts reveal the follower SKU and supplier stays out of a sales export', () => {
  const issued = productionCustomExportCells(source({ contractStatus: '已下发' }), ['sku', 'followerSku', 'supplier'], sales)
  assert.deepEqual(issued, ['FOLLOW-SKU', 'FOLLOW-SKU', ''])
  const admin = productionCustomExportCells(source(), ['sku', 'followerSku', 'supplier'], { canSeeSupplier: true, canSeeConfirmedLaborFee: true })
  assert.deepEqual(admin, ['FOLLOW-SKU', 'FOLLOW-SKU', '供应商甲'])
})

test('production comparison display never turns the exported SKU into two values or owner labels', () => {
  for (const [contractStatus, expected] of [[null, 'BIZ-SKU'], ['已下发', 'FOLLOW-SKU'], ['已变更', 'FOLLOW-SKU']] as const) {
    assert.deepEqual(productionCustomExportCells(source({ contractStatus }), ['sku'], sales), [expected])
  }
  assert.deepEqual(productionCustomExportCells(source({ businessSku: 'BUSINESS', followerSku: '0', contractStatus: '已下发' }), ['sku'], sales), ['0'])
})
