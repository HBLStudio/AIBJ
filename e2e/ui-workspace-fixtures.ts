import type { Page } from '@playwright/test'

export const uiAuditUser = {
  unionId: 'ui-consistency-user', name: '界面回归用户', enName: null, email: null, avatarUrl: null,
  roles: [{ code: 'super_admin', name: '超级管理员' }, { code: 'sales', name: '业务员' }],
}
export const uiAuditQuote = {
  localId: 'ui-quote-001', feishuRecordId: 'ui-quote-001', businessId: 'BJ202611060001',
  item: '界面回归戒指', sku: 'UI-RING-001', customer: '回归示例', material: 'S925', style: '戒指',
  amount: '128.00', status: '业务确认', image: null, images: [], description: '界面回归产品描述',
  submittedAt: '2026-11-06T01:00:00.000Z', salesperson: uiAuditUser.name,
  salespersonUnionId: uiAuditUser.unionId, recognitionStatus: '识别成功', canEdit: true, canDelete: true, canCopy: true,
}
const labor = {
  id: 'ui-labor-001', businessId: 'GF202611060001', feishuRecordId: 'ui-labor-001',
  productionQuoteId: 'ui-production-001', productionRecordId: null, relatedQuoteId: null,
  sku: 'UI-RING-001', material: 'S925', style: '戒指', supplierName: '示例供应商',
  quantity: '12', laborType: '原始工费', laborStatus: '报价处理', contractStatus: '未下发',
  productionRequirements: '界面回归要求', quoter: { unionId: uiAuditUser.unionId, name: uiAuditUser.name },
  purchaser: null, image: null, finalAmount: 20, purchaseCost: 10, plateFee: 0, finalPlateFee: 0,
  syncStatus: 'synced', updatedAt: uiAuditQuote.submittedAt,
}
const contract = { ...labor, id: 'ui-contract-001', businessId: 'HT202611060001', feishuRecordId: 'ui-contract-001' }
const production = {
  id: 'ui-production-001', businessId: 'SC202611060001', feishuRecordId: null,
  sku: 'UI-RING-001', businessSku: 'UI-RING-001', followerSku: '', sourceType: 'manual',
  orderType: '样品', material: 'S925', style: '戒指', orderQuantity: '12', quantity: '12',
  requirements: '界面回归要求', salesRequirements: '界面回归要求', workflowStatus: '待指派跟单',
  flowState: 'assign', status: '待指派跟单', supplier: '', salesperson: { unionId: uiAuditUser.unionId, name: uiAuditUser.name },
  handler: null, quoter: null, purchaser: null, productImages: [], images: [], sampleImages: [],
  payload: {}, createdAt: uiAuditQuote.submittedAt, updatedAt: uiAuditQuote.submittedAt, actions: [],
}
const permissions = { createManual: true, editSalesFields: true, editFollowerFields: true, canSeeSupplier: true, actions: [] }

export const uiWorkspaces = [
  { path: '/quotes', api: '/api/quotes', empty: '当前没有符合条件的报价记录。', id: uiAuditQuote.businessId },
  { path: '/labor-fee', api: '/api/labor-fee-confirmations', empty: '当前没有符合条件的工费记录。', id: labor.businessId },
  { path: '/supplier-contracts', api: '/api/supplier-contracts', empty: '当前没有符合条件的合同记录。', id: contract.businessId },
  { path: '/production-orders', api: '/api/production-workspace', empty: '当前没有符合条件的生产单。', id: production.businessId },
]

export async function mockUiWorkspaces(page: Page, target: string, initial: 'error' | 'empty' | 'records' = 'records') {
  const state = { mode: initial, hold: null as Promise<void> | null, writes: [] as string[] }
  await page.addInitScript(() => {
    localStorage.setItem('aibj:production-onboarding:2026-11-03.v1:ui-consistency-user', JSON.stringify({ version: '2026-11-03.v1', completed: true, started: true }))
    window.EventSource = class extends EventTarget {
      readyState = 1
      constructor() { super(); queueMicrotask(() => this.dispatchEvent(new Event('open'))) }
      close() { this.readyState = 2 }
    } as unknown as typeof EventSource
  })
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname
    const method = route.request().method()
    if (method !== 'GET') {
      state.writes.push(`${method} ${path}`)
      if (path === '/api/production-workspace/public-columns' && method === 'PUT') return route.fulfill({ json: { columns: route.request().postDataJSON() } })
      return route.fulfill({ status: 503, json: { error: 'ui_test_unhandled_write' } })
    }
    if (path === '/api/auth/me') return route.fulfill({ json: { user: uiAuditUser } })
    if (path === '/api/app-release') return route.fulfill({ json: { releaseId: 'ui-test' } })
    if (path.startsWith('/api/notifications')) return route.fulfill({ json: { notifications: [], unreadCount: 0 } })
    if (path === target) {
      if (state.hold) await state.hold
      if (state.mode === 'error') return route.fulfill({ status: 503, json: { error: 'service_unavailable' } })
      const total = state.mode === 'empty' ? 0 : 1
      if (path === '/api/quotes') return route.fulfill({ json: { quotes: total ? [uiAuditQuote] : [], total, page: 1, pageSize: 10, summary: { all: total, businessConfirmation: total, quoteReview: 0, approved: 0, returned: 0 } } })
      if (path === '/api/production-workspace') return route.fulfill({ json: { records: total ? [production] : [], total, page: 1, pageSize: 10, view: 'all', permissions, summary: { all: total, todo: total, assign: total, cad_submit: 0, cad: 0, supplier: 0, sample: 0, follow: 0, done: 0, void: 0 } } })
      return route.fulfill({ json: { records: total ? [path === '/api/supplier-contracts' ? contract : labor] : [], total, page: 1, pageSize: 10, summary: { total, byStatus: { 报价处理: total, 未下发: total } } } })
    }
    if (path === '/api/production-workspace/public-columns') return route.fulfill({ json: { columns: null } })
    if (path.endsWith('/personal-views')) return route.fulfill({ json: { views: [], maxViews: 20 } })
    return route.fulfill({ json: { users: [], records: [], comments: [], views: [], fields: [], suppliers: [], total: 0 } })
  })
  return state
}
