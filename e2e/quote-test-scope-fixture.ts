import type { Page } from '@playwright/test'
import { calculateQuoteCost } from '../shared/quote-calculation'
import { mockTestScopes, owner, scopeWorkspaces } from './test-record-scope-fixture'

export async function mockScopedQuoteOperations(page: Page, scope: 'regular' | 'test') {
  const list = await mockTestScopes(page, scopeWorkspaces[0])
  const calls: Array<{ path: string; scope: string | null; body: Record<string, unknown> | null }> = []
  const state = { goldPrice: '', weight: '2.8', failApply: false, applied: false }
  const calculation = () => calculateQuoteCost('14K', { 材质: '14K', 款式: '耳钉', 倒模重量: state.weight, 足金金价: state.goldPrice }, [])
  const quote = (next = false) => ({
    recordScope: scope, businessId: next ? 'BJ202611130902' : 'BJ202611130901',
    localId: next ? 'scope-next-local' : '11111111-1111-4111-8111-111111111111',
    feishuRecordId: next ? 'scope-next-record' : 'scope-current-record', item: '范围操作耳钉',
    material: '14K', style: '耳钉', customer: next ? '下一条测试客户' : '当前范围客户',
    status: '报价审核', amount: '', image: null, images: [], submittedAt: '', description: '范围操作产品描述',
    salespersonUnionId: owner, quoterUnionId: owner, canEdit: true,
    recognitionResult: JSON.stringify({ 倒模重量: state.weight, 品质要求: '高品质' }), calculation: calculation(),
  })
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url()), path = url.pathname
    if (path === '/api/auth/me') return route.fulfill({ json: { user: {
      unionId: owner, name: '本人操作验收', roles: [{ code: 'super_admin', name: '超级管理员' }, { code: 'quoter', name: '报价员' }],
    } } })
    const operation = path === '/api/workflow/next' || path === '/api/quotes/export'
      || path === '/api/quotes/batch-sync/preview' || /\/sync-(candidates|drafts)(\/apply)?$/.test(path)
    if (operation) {
      calls.push({ path, scope: url.searchParams.get('scope'), body: route.request().postData() ? route.request().postDataJSON() : null })
      if ((url.searchParams.get('scope') === 'test') !== (scope === 'test')) {
        return route.fulfill({ status: 403, json: { error: 'test_record_scope_forbidden', requestId: 'scope-operation-rejected' } })
      }
      if (path.endsWith('/export')) return route.fulfill({
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', body: Buffer.from('scope workbook'),
      })
      if (path.endsWith('/batch-sync/preview')) {
        const ids = route.request().postDataJSON().recordIds as string[]
        return route.fulfill({ json: {
          candidateQuoteId: ids[0], material: 'S925', style: '戒指',
          targets: ids.map(recordId => ({ recordId, item: '范围同步目标', customer: '', material: 'S925', style: '戒指' })),
        } })
      }
      if (path.endsWith('/sync-candidates')) return route.fulfill({ json: {
        candidates: [{ recordId: 'scope-source', businessId: 'BJ202611139999', customer: '同范围来源', status: '审核通过', description: '同步来源', updatedAt: '2026-11-13T01:00:00Z' }],
        page: 1, pageSize: 20, total: 1,
      } })
      if (path.endsWith('/sync-drafts/apply')) {
        if (state.failApply) { state.failApply = false; return route.fulfill({ status: 400, json: { error: 'sync_draft_apply_failed' } }) }
        state.weight = '8.6'; state.applied = true
        return route.fulfill({ json: { applied: true } })
      }
      if (path.endsWith('/sync-drafts')) return route.fulfill({ json: {
        draftId: 'scope-draft', source: { recordId: 'scope-source', customer: '同范围来源', updatedAt: '2026-11-13T01:00:00Z' },
        product: { customer: '当前范围客户', specification: '', qualityRequirement: '高品质', castingWeight: '8.6' },
        rows: [], pricing: { goldPrice: '', silverPrice: '', silverPriceSource: 'auto', quoteQuantity: '', links: [] },
      } })
      return route.fulfill({ json: { recordId: 'BJ202611130902' } })
    }
    if (/^\/api\/quotes\/[^/]+$/.test(path) && !['/api/quotes/events'].includes(path)) {
      return route.fulfill({ json: quote(path.endsWith('BJ202611130902')) })
    }
    if (path.endsWith('/pricing-inputs')) {
      if (route.request().method() === 'PUT') state.goldPrice = String(route.request().postDataJSON().goldPrice)
      return route.fulfill({ json: {
        semiFinishedWeight: '0', silverPrice: '', silverPriceSource: 'auto', goldPrice: state.goldPrice, quoteQuantity: '', links: [],
        calculation: calculation(), canEdit: true, canEditGoldPrice: true, canEditLinks: true, showLinks: true,
        showSemiFinishedWeight: true, showGoldPrice: true, showSilverPrice: false,
      } })
    }
    if (path.endsWith('/detail-rows')) return route.fulfill({ json: { initialized: true, rows: [] } })
    if (path.endsWith('/actions')) return route.fulfill({ json: { status: '审核通过' } })
    return route.fallback()
  })
  return { list, calls, state }
}
