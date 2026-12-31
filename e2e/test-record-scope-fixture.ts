import type { Page } from '@playwright/test'
import { PRODUCTION_ONBOARDING_VERSION, productionOnboardingStorageKey } from '../web/src/productionOnboardingModel'

export const owner = 'on_e9362053db85b48d80c567124032c039'
export const scopeWorkspaces = [
  { key: 'quotation', path: '/quotes', api: '/api/quotes', region: '报价工作台分类筛选', flow: '业务确认', formal: '已下发', checkbox: 'quote' },
  { key: 'production', path: '/production-orders', api: '/api/production-workspace', region: '生产状态筛选', flow: '跟单确认供应商', formal: '大货', checkbox: 'production' },
  { key: 'labor', path: '/labor-fee', api: '/api/labor-fee-confirmations', region: '工费审核工作台分类筛选', flow: '报价处理', formal: '大货', checkbox: 'labor' },
  { key: 'contract', path: '/supplier-contracts', api: '/api/supplier-contracts', region: '合同工作台分类筛选', flow: '未下发', formal: '变更合同', checkbox: 'contract' },
] as const
export type ScopeWorkspace = typeof scopeWorkspaces[number]

export async function mockTestScopes(page: Page, workspace: ScopeWorkspace, unionId = owner, purchaser = false) {
  const canReadTests = unionId === owner || (purchaser && workspace.key === 'contract')
  const state = {
    requests: [] as URL[], exports: [] as { url: URL; body: unknown }[],
    delay: null as Promise<void> | null,
    fail: false, emptyTest: false, testCount: 12, formalCount: 12, personal: false,
  }
  await page.addInitScript(({ key, version }) => {
    localStorage.setItem(key, JSON.stringify({ version, started: true, completed: true }))
  }, { key: productionOnboardingStorageKey(unionId), version: PRODUCTION_ONBOARDING_VERSION })
  await page.addInitScript(() => {
    const streams = new Set<EventTarget>()
    const urls: string[] = []
    window.EventSource = class extends EventTarget {
      constructor(url: string) { super(); urls.push(String(url)); streams.add(this); queueMicrotask(() => this.dispatchEvent(new Event('open'))) }
      close() { streams.delete(this) }
    } as unknown as typeof EventSource
    Object.assign(window, { scopeStreamUrls: urls, emitScopeQuote: (payload: unknown, name = 'quote.updated') => {
      for (const stream of streams) stream.dispatchEvent(new MessageEvent(name, { data: JSON.stringify(payload) }))
    } })
  })
  const record = (scope: string, index: number) => ({
    id: `${scope}-${index}`, localId: `${scope}-${index}`, feishuRecordId: `${scope}-${index}`,
    businessId: `${scope}-${index}`, productionQuoteId: `${scope}-production-${index}`, productionRecordId: null, relatedQuoteId: null,
    item: `${scope}产品`, sku: `${scope}-SKU-${index}`, businessSku: `${scope}-SKU-${index}`, followerSku: '',
    material: 'S925', style: '戒指', customer: '', description: '范围隔离验收',
    status: workspace.key === 'production' ? '待确认供应商' : '业务确认',
    laborStatus: '报价处理', contractStatus: '未下发', orderStatus: '未下生产单', hasProductionOrder: false,
    orderType: '大货', quantity: '12', orderQuantity: '12', amount: '', finalAmount: 0, purchaseCost: 0, plateFee: 0, finalPlateFee: 0,
    supplierName: '', productionRequirements: '范围隔离验收', createMethod: 'manual', createMethodLabel: '人工创建',
    cadResult: null, sampleResult: null, shipped: null, voided: false, complete: false,
    salesperson: workspace.key === 'quotation' ? '验收人员' : { unionId, name: '验收人员' },
    salespersonUnionId: unionId, handler: null, quoter: null, purchaser: null,
    ...(workspace.key === 'quotation' ? { canEditForWorkflow: true, canCopy: true, canDelete: true } : {}),
    image: null, images: [], productImages: [], syncStatus: 'synced',
    createdAt: '2026-11-13T01:00:00Z', updatedAt: '2026-11-13T01:00:00Z', submittedAt: '', actions: [],
  })
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url()), path = url.pathname
    if (path === '/api/auth/me') return route.fulfill({ json: { user: {
      unionId, name: '范围验收用户', grayEnabled: true,
      roles: purchaser ? [{ code: 'purchaser', name: '采购员' }]
        : [{ code: 'super_admin', name: '超级管理员' }, { code: 'sales', name: '业务员' }, { code: 'workspace_reader', name: '仅阅读' }],
      workspaceScopes: { read: ['labor'], edit: [] },
    } } })
    if (path === '/api/production-workspace/public-columns') return route.fulfill({ json: { columns: null } })
    if (path.endsWith('/personal-views')) return route.fulfill({ json: { views: state.personal ? [{
      id: 'formal-personal', name: '正式个人视图', state: { status: 'all', category: '', query: '', pageSize: 10 },
    }] : [] } })
    if (path === workspace.api) {
      state.requests.push(url)
      const scope = url.searchParams.get('scope') === 'test' ? 'test' : 'formal'
      const ids = url.searchParams.get('idsOnly') === '1'
      if (!ids && state.delay) await state.delay
      if (scope === 'test' && !canReadTests) return route.fulfill({ status: 403, json: { error: 'test_record_scope_forbidden' } })
      if (state.fail) return route.fulfill({ status: 503, json: { error: 'service_unavailable' } })
      const count = scope === 'test' ? state.emptyTest ? 0 : state.testCount : state.formalCount
      const all = Array.from({ length: count }, (_, i) => record(scope, i + 1))
      if (ids) return route.fulfill({ json: { ids: all.map(row => row.id), total: count } })
      const current = Number(url.searchParams.get('page') || 1), size = Number(url.searchParams.get('pageSize') || 10)
      const records = all.slice((current - 1) * size, current * size)
      return route.fulfill({ json: {
        records, quotes: records, total: count, page: current, pageSize: size,
        ...(canReadTests ? { testTotal: state.emptyTest ? 0 : state.testCount } : {}),
        view: url.searchParams.get('view') || 'all',
        permissions: { createManual: false, editSalesFields: false, editFollowerFields: false, canSeeSupplier: true, actions: [] },
        categories: { bulk: count, sample_order: 0, manual: count, system: 0 },
        summary: { total: count, all: count, sent: count, design: 0, businessConfirmation: count, quoteReview: 0, approved: 0, returned: 0,
          cad_submit: 0, cad: 0, supplier: count, sample: 0, follow: 0, done: 0, void: 0,
          byStatus: { 报价处理: count, 未下发: count }, byCategory: { bulk: count, sample: 0, legacy: 0, changed: count, voided: 0 } },
      } })
    }
    if (path.endsWith('/list-export-all') || path.endsWith('/reader-export') || path.endsWith('/export')) {
      state.exports.push({ url, body: route.request().postDataJSON() })
      return route.fulfill({ contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', body: Buffer.from('scope workbook') })
    }
    return route.fulfill({ json: { records: [], users: [], comments: [], views: [], notifications: [], unreadCount: 0, total: 0 } })
  })
  return state
}
