import assert from 'node:assert/strict'
import test from 'node:test'
import {
  firstProductionImageTab,
  nextProductionImageTab,
  productionImageTabEnabled,
  productionImageTabLabel,
  productionImagesFor,
  productionPreferredImageTab,
} from './productionImageTabs'
import type { ProductionDetail } from './productionWorkspaceTypes'

function detail(overrides: Partial<ProductionDetail> = {}): ProductionDetail {
  return {
    id: 'po-1',
    feishuRecordId: 'rec-1',
    sku: 'SKU-1',
    image: null,
    productionRequirements: '',
    createMethod: 'quote_system',
    createMethodLabel: '系统创建',
    orderType: '大货',
    status: '待确认CAD',
    cadResult: null,
    sampleResult: null,
    shipped: null,
    voided: false,
    complete: false,
    handler: null,
    salesperson: null,
    createdAt: '2026-10-10T00:00:00.000Z',
    cadConfirmedAt: null,
    sampleConfirmedAt: null,
    sampleReturnedAt: null,
    remakeResult: null,
    voidStatus: null,
    urgency: null,
    remark: null,
    quoteDetails: null,
    syncStatus: 'synced',
    payload: {},
    productImages: [],
    cadImages: [],
    sampleImages: [],
    ...overrides,
  }
}

test('uses productImages and falls back to the list thumbnail', () => {
  const fromList = productionImagesFor(detail({ image: '/thumb.png' }), 'product')
  assert.equal(fromList[0]?.url, '/thumb.png')
  const fromPayload = productionImagesFor(detail({
    image: '/thumb.png',
    productImages: [{ url: '/p1.png', name: '产品图', fileToken: 'a' }, { url: '/p2.png', name: '产品图', fileToken: 'b' }],
  }), 'product')
  assert.equal(fromPayload.length, 2)
  assert.equal(fromPayload[0]?.url, '/p1.png')
})

test('picks the first tab that has images', () => {
  assert.equal(firstProductionImageTab(detail()), 'product')
  assert.equal(firstProductionImageTab(detail({ cadImages: [{ url: '/cad.png', name: 'CAD', fileToken: 'c' }] })), 'cad')
  assert.equal(productionImageTabLabel('CAD图', []), 'CAD图（无）')
  assert.equal(productionImageTabLabel('CAD图', [{ url: '/a.png', name: 'CAD', fileToken: 'c' }, { url: '/b.png', name: 'CAD', fileToken: 'd' }]), 'CAD图 2')
})

test('prefers the CAD or sample tab for the current production task', () => {
  assert.equal(productionPreferredImageTab({ needsFiles: 'cad' }), 'cad')
  assert.equal(productionPreferredImageTab({ primaryAction: 'confirm_sample' }), 'sample')
  assert.equal(productionPreferredImageTab({}), 'product')
  assert.equal(productionImageTabEnabled('cad', [], true), true)
  assert.equal(productionImageTabEnabled('cad', []), false)
  assert.equal(productionImageTabEnabled('product', []), true)
})

test('a manually picked image tab is kept until the workflow step changes it', () => {
  assert.equal(nextProductionImageTab(null, 'cad'), 'cad')
  assert.equal(nextProductionImageTab('cad', 'cad'), null)
  assert.equal(nextProductionImageTab('cad', 'sample'), 'sample')
  assert.equal(nextProductionImageTab('sample', 'product'), 'product')
})
