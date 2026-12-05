import assert from 'node:assert/strict'
import test, { after } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { register } from 'tsx/esm/api'
import { productionSupplierDetailsMissingFields } from '../../shared/production-supplier-details'

const ssr = register({ namespace: 'production-supplier-required-details', tsconfig: fileURLToPath(new URL('../tsconfig.app.json', import.meta.url)) })
after(() => ssr.unregister())
const { ProductionConfirmSupplierDialog } = await ssr.import('./ProductionConfirmSupplierDialog.tsx', import.meta.url) as typeof import('./ProductionConfirmSupplierDialog')
const { ImagePreviewProvider } = await ssr.import('./ImagePreview.tsx', import.meta.url) as typeof import('./ImagePreview')
const { ProductionSupplierStep } = await ssr.import('./ProductionSupplierStep.tsx', import.meta.url) as typeof import('./ProductionSupplierStep')
const { ProductionListActionFields } = await ssr.import('./ProductionListActionFields.tsx', import.meta.url) as typeof import('./ProductionListActionFields')
import type { ProductionDetail } from './productionWorkspaceTypes'

test('supplier continuation honors the missing-details gate and renders its completion area', () => {
  const html = renderToStaticMarkup(h(ImagePreviewProvider, { children: h(ProductionConfirmSupplierDialog, {
    busy: false, continueDisabled: true, children: h('p', null, '订单资料待补齐'),
    finalImages: { images: [], files: [], onFiles() {} }, onConfirm() {},
  }) }))
  assert.match(html, /订单资料待补齐/)
  assert.match(html, /<button[^>]*disabled=""[^>]*>确认并继续<\/button>/)
})

function renderStep(orderType: string | null, payload: Record<string, unknown>, canEditSalesFields = true) {
  const detail = { id: 'same-owner', orderType, payload, salesperson: { unionId: 'person' }, handler: { unionId: 'person' } } as ProductionDetail
  return renderToStaticMarkup(h(ImagePreviewProvider, { children: h(ProductionSupplierStep, {
    detail, canEditSalesFields, busy: false,
    beforeSave: async () => true, onRefresh: async () => {}, onDirtyChange() {},
    finalImages: { images: [], files: [], onFiles() {} }, onConfirm() {},
  }) }))
}

test('missing same-owner details without record business capability explain how to complete them without assignment', () => {
  const html = renderStep(null, {}, false)
  assert.match(html, /订单类型<\/dt><dd[^>]*>未选择/)
  assert.match(html, /下单数量<\/dt><dd[^>]*>未填写/)
  assert.match(html, /请由有权维护本单业务资料的人员补齐标红项并保存。/)
  assert.doesNotMatch(html, />保存订单资料</)
  assert.match(html, /<button[^>]*disabled=""[^>]*>确认并继续<\/button>/)
})

test('a follower identity can complete supplier details when the server grants this orders business capability', () => {
  const html = renderStep(null, {}, true)
  assert.match(html, />保存订单资料</)
  assert.doesNotMatch(html, /请切换至有权限维护本单业务资料/)
})

test('list supplier confirmation exposes the missing-details gate and names the responsible owner', () => {
  const detail = {
    id: 'same-owner', orderType: '样品', status: '待确认供应商', canEditSalesFields: false,
    salesperson: { unionId: 'owner', name: '陈玉秋' }, handler: { unionId: 'owner', name: '陈玉秋' },
    payload: { orderQuantity: 1, workflowChoicesDeferred: true },
    finalConfirmationImages: [],
  } as unknown as ProductionDetail
  const html = renderToStaticMarkup(h(ImagePreviewProvider, { children: h(ProductionListActionFields, {
    detail, action: 'confirm_supplier', busy: false, files: [], onFiles() {}, onPrepare() {}, onCancel() {},
  }) }))
  assert.match(html, /是否需要提供产品影像<\/dt><dd[^>]*>未选择/)
  assert.match(html, /请由本单业务员／跟单员「陈玉秋」补齐标红项并保存。/)
  assert.match(html, /<button[^>]*disabled=""[^>]*>确认并继续<\/button>/)
  assert.match(html, /是否需要提供产品影像/)
})

test('list supplier confirmation lets an authorized same-owner complete the missing choice', () => {
  const detail = {
    id: 'same-owner', orderType: '样品', status: '待确认供应商', canEditSalesFields: true,
    salesperson: { unionId: 'owner', name: '陈玉秋' }, handler: { unionId: 'owner', name: '陈玉秋' },
    payload: { orderQuantity: 1, workflowChoicesDeferred: true },
    finalConfirmationImages: [],
  } as unknown as ProductionDetail
  const html = renderToStaticMarkup(h(ImagePreviewProvider, { children: h(ProductionListActionFields, {
    detail, action: 'confirm_supplier', busy: false, files: [], onFiles() {}, onPrepare() {}, onCancel() {},
  }) }))
  assert.match(html, /是否需要提供产品影像/)
  assert.match(html, />保存订单资料</)
  assert.match(html, /<button[^>]*disabled=""[^>]*>确认并继续<\/button>/)
})

test('supplier detail gate identifies missing saved fields, not inapplicable sample mold choices', () => {
  assert.deepEqual(productionSupplierDetailsMissingFields('样品', { orderQuantity: 1, workflowChoicesDeferred: true }), ['是否需要提供产品影像'])
  assert.deepEqual(productionSupplierDetailsMissingFields('大货', { orderQuantity: 1, workflowChoicesDeferred: true, needsProductImages: false }), ['需要确认版种'])
})

test('saved zero quantity clears the supplement gate while deferred bulk still needs a boolean mold choice', () => {
  const complete = renderStep('样品', { orderQuantity: 0, workflowChoicesDeferred: true, needsProductImages: false })
  assert.doesNotMatch(complete, /补齐订单资料/)
  assert.match(complete, /下单数量<\/dt><dd[^>]*>0/)
  assert.match(complete, /是否需要提供产品影像<\/dt><dd[^>]*>不需要/)
  assert.doesNotMatch(complete, /<button[^>]*disabled=""[^>]*>确认并继续<\/button>/)
  const missing = renderStep('大货', { orderQuantity: 0, workflowChoicesDeferred: true, needsProductImages: false })
  assert.match(missing, /需要确认版种/)
  assert.match(missing, /<button[^>]*disabled=""[^>]*>确认并继续<\/button>/)
  assert.doesNotMatch(missing, /需要确认 CAD/)
})
