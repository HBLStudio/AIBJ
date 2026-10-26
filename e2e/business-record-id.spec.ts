import { expect, test } from '@playwright/test'

const cases = [
  { prefix: 'BJ', route: 'quotes', api: 'quotes', oldId: 'recQuoteLegacy' },
  { prefix: 'SC', route: 'production-orders', api: 'production-workspace', oldId: '792a5f7a-0970-4d16-84d6-7de48334dd20' },
  { prefix: 'GF', route: 'labor-fee', api: 'labor-fee-confirmations', oldId: 'recLaborLegacy' },
  { prefix: 'HT', route: 'supplier-contracts', api: 'supplier-contracts', oldId: 'recContractLegacy' },
]
for (const scenario of cases) {
  test(scenario.prefix + ' detail displays business ID and upgrades old links', async ({ page }, testInfo) => {
    const businessId = scenario.prefix + '202610260001'
    const record = {
      id: '792a5f7a-0970-4d16-84d6-7de48334dd20', localId: '792a5f7a-0970-4d16-84d6-7de48334dd20',
      businessId, feishuRecordId: scenario.oldId, productionQuoteId: 'pq-1', legacyLaborId: scenario.prefix === 'GF' ? 'legacy-123' : null,
      item: '编号测试', sku: 'ID-TEST-001', material: 'S925', style: '戒指', customer: '测试客户',
      status: scenario.prefix === 'SC' ? '待提交CAD' : '业务确认', amount: '¥0.00', image: null, images: [],
      description: '编号验证', recognitionStatus: '识别成功', recognitionDetails: [], recognitionResult: null,
      submittedAt: '2026-10-26T07:00:00Z', createdAt: '2026-10-26T07:00:00Z', updatedAt: '2026-10-26T07:00:00Z',
      canEdit: false, canEditSalesFields: false, canEditFollowerFields: false, canSeeSupplier: true,
      createMethod: 'quote_system', createMethodLabel: '系统创建', orderType: '样品', actions: [],
      voided: false, complete: false, payload: {}, workflowEvents: [], handler: null, salesperson: null,
      quoter: null, purchaser: null, follower: null, productImages: [], cadImages: [], sampleImages: [], moldImages: [], packagingImages: [], logoImages: [],
      quantity: '1', laborType: '原始工费', laborStatus: '报价处理', contractStatus: '未下发', syncStatus: 'synced',
      relatedQuoteId: 'recRelatedQuote', relatedQuoteBusinessId: 'BJ202610250001', productionRequirements: '按图制作', detailRows: [],
    }
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.route('**/api/**', (route) => {
      const path = new URL(route.request().url()).pathname
      if (path === '/api/auth/me') return route.fulfill({ json: { user: { unionId: 'on_business_id_test', name: '编号测试', roles: [{ code: 'super_admin', name: '超级管理员' }] } } })
      if (path === '/api/' + scenario.api + '/' + scenario.oldId || path === '/api/' + scenario.api + '/' + businessId) return route.fulfill({ json: record })
      if (path.endsWith('/pricing-inputs')) return route.fulfill({ json: { fields: {}, rows: [], calculation: null, canEdit: false } })
      return route.fulfill({ json: { users: [], records: [], comments: [], fields: [], policies: [], rows: [], initialized: true, total: 0, recordId: null, permissions: {}, summary: { total: 0, all: 0, done: 0, void: 0, byStatus: {} } } })
    })
    await page.goto('/' + scenario.route + '/' + scenario.oldId)
    await expect(page).toHaveURL(new RegExp('/' + scenario.route + '/' + businessId + '$'), { timeout: 15_000 })
    const header = page.getByLabel('当前记录信息')
    await expect(header).toBeVisible()
    await expect(header.locator('code').first()).toHaveText(businessId)
    await expect(header).not.toContainText(scenario.oldId)
    if (scenario.prefix === 'GF') await expect(header).toContainText('BJ202610250001')
    expect(errors).toEqual([])
    await page.screenshot({ path: testInfo.outputPath('business-id-' + scenario.prefix + '.png') })
    await page.reload()
    await expect(header.locator('code').first()).toHaveText(businessId)
  })
}
