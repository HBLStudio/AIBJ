import assert from 'node:assert/strict'
import test, { after } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { register } from 'tsx/esm/api'

const ssr = register({ namespace: 'srm-delivery-progress-card', tsconfig: fileURLToPath(new URL('../tsconfig.app.json', import.meta.url)) })
after(() => ssr.unregister())
const { SrmDeliveryProgressCard, computeDeliveryPercent } = await ssr.import('./SrmDeliveryProgressCard.tsx', import.meta.url) as typeof import('./SrmDeliveryProgressCard')

const baseItem = {
  contractId: 'c-1',
  orderId: 'ord-101',
  purchaseNo: 'PO-20261208-009',
  status: 'published' as const,
  statusLabel: '已下发',
  effectiveQuantity: '200',
  shippedQuantity: '80',
  remainingQuantity: '120',
  unit: '件',
  dueDate: '2026-12-20',
  promisedShipDate: '2026-12-22',
  firstPromisedShipDate: '2026-12-18',
  progressNote: '已完成电镀，正在质检包装',
  progressUpdatedAt: '2026-12-08T08:30:00.000Z',
  overdueDays: 3,
  deliveryAlert: 'overdue' as const,
  shipmentCount: 2,
  lastShippedOn: '2026-12-07',
  productionState: 'pause_requested' as const,
  hasPendingChange: true,
  sourceConflict: false,
  updatedAt: '2026-12-08T08:30:00.000Z',
}

test('computeDeliveryPercent handles valid, over-shipped, zero and null quantities', () => {
  assert.equal(computeDeliveryPercent('80', '200'), 40)
  assert.equal(computeDeliveryPercent('250', '200'), 100)
  assert.equal(computeDeliveryPercent('0', '200'), 0)
  assert.equal(computeDeliveryPercent('10', null), null)
  assert.equal(computeDeliveryPercent('10', '0'), null)
})

test('SrmDeliveryProgressCard hides when SRM is not configured and shows compact notice when unreachable or unsynced', () => {
  const hidden = renderToStaticMarkup(createElement(SrmDeliveryProgressCard, {
    endpoint: '/api/supplier-contracts/c-1/srm-delivery-progress',
    initialData: { available: false, reason: 'not_configured', item: null },
  }))
  assert.equal(hidden, '')

  const unreachable = renderToStaticMarkup(createElement(SrmDeliveryProgressCard, {
    endpoint: '/api/supplier-contracts/c-1/srm-delivery-progress',
    initialData: { available: false, reason: 'unreachable', item: null },
  }))
  assert.match(unreachable, /尚达 SRM 交付进度暂时不可达/)
  assert.match(unreachable, /重试/)

  const unsynced = renderToStaticMarkup(createElement(SrmDeliveryProgressCard, {
    endpoint: '/api/supplier-contracts/c-1/srm-delivery-progress',
    initialData: { available: true, item: null },
  }))
  assert.match(unsynced, /暂无同步的交付进度记录/)
})

test('SrmDeliveryProgressCard renders full SRM progress, badges, progress bar and external link for contract users', () => {
  const html = renderToStaticMarkup(createElement(SrmDeliveryProgressCard, {
    endpoint: '/api/supplier-contracts/c-1/srm-delivery-progress',
    initialData: {
      available: true,
      item: baseItem,
      srmOrderUrl: 'https://srm.example.com/orders/ord-101',
    },
  }))
  assert.match(html, /尚达 SRM 实时交付进度/)
  assert.match(html, /已下发/)
  assert.match(html, /PO-20261208-009/)
  assert.match(html, /在尚达 SRM 查看/)
  assert.match(html, /https:\/\/srm\.example\.com\/orders\/ord-101/)
  assert.match(html, /已逾期 3 天/)
  assert.match(html, /暂停生产中/)
  assert.match(html, /有待确认变更/)
  assert.match(html, /已发 80 \/ 应交 200 件/)
  assert.match(html, /剩余 120 件/)
  assert.match(html, /40%/)
  assert.match(html, /2026-12-20/)
  assert.match(html, /2026-12-22/)
  assert.match(html, /首次：2026-12-18/)
  assert.match(html, /2 笔 · 最近 2026-12-07/)
  assert.match(html, /已完成电镀，正在质检包装/)
})

test('SrmDeliveryProgressCard hides purchaseNo and SRM link when data is sanitized for sales', () => {
  const html = renderToStaticMarkup(createElement(SrmDeliveryProgressCard, {
    endpoint: '/api/production-orders/po-1/srm-delivery-progress',
    initialData: {
      available: true,
      item: { ...baseItem, orderId: '', purchaseNo: '' },
    },
  }))
  assert.doesNotMatch(html, /采购单号/)
  assert.doesNotMatch(html, /在尚达 SRM 查看/)
  assert.match(html, /已发 80 \/ 应交 200 件/)
  assert.match(html, /已逾期 3 天/)
})
