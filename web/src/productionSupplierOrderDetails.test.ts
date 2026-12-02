import assert from 'node:assert/strict'
import test, { after } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { register } from 'tsx/esm/api'

const ssr = register({ namespace: 'production-supplier-required-details', tsconfig: fileURLToPath(new URL('../tsconfig.app.json', import.meta.url)) })
after(() => ssr.unregister())
const { ProductionConfirmSupplierDialog } = await ssr.import('./ProductionConfirmSupplierDialog.tsx', import.meta.url) as typeof import('./ProductionConfirmSupplierDialog')
const { ImagePreviewProvider } = await ssr.import('./ImagePreview.tsx', import.meta.url) as typeof import('./ImagePreview')
const { ProductionSupplierStep } = await ssr.import('./ProductionSupplierStep.tsx', import.meta.url) as typeof import('./ProductionSupplierStep')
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
  assert.match(html, /请切换至有权限维护本单业务资料的身份补齐订单资料。/)
  assert.doesNotMatch(html, />保存订单资料</)
  assert.match(html, /<button[^>]*disabled=""[^>]*>确认并继续<\/button>/)
})

test('a follower identity can complete supplier details when the server grants this orders business capability', () => {
  const html = renderStep(null, {}, true)
  assert.match(html, />保存订单资料</)
  assert.doesNotMatch(html, /请切换至有权限维护本单业务资料/)
})

test('saved zero quantity clears the supplement gate while deferred bulk still needs a boolean mold choice', () => {
  const complete = renderStep('样品', { orderQuantity: 0, workflowChoicesDeferred: true, needsProductImages: false })
  assert.doesNotMatch(complete, /补齐订单资料/)
  assert.doesNotMatch(complete, /<button[^>]*disabled=""[^>]*>确认并继续<\/button>/)
  const missing = renderStep('大货', { orderQuantity: 0, workflowChoicesDeferred: true, needsProductImages: false })
  assert.match(missing, /需要确认版种/)
  assert.match(missing, /<button[^>]*disabled=""[^>]*>确认并继续<\/button>/)
  assert.doesNotMatch(missing, /需要确认 CAD/)
})
