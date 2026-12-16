import { expect, test } from '@playwright/test'

const cases = [
  { prefix: 'BJ', route: 'quotes', api: 'quotes', oldId: 'recQuoteLegacy' },
  { prefix: 'SC', route: 'production-orders', api: 'production-workspace', oldId: '792a5f7a-0970-4d16-84d6-7de48334dd20' },
  { prefix: 'GF', route: 'labor-fee', api: 'labor-fee-confirmations', oldId: 'recLaborLegacy' },
  { prefix: 'HT', route: 'supplier-contracts', api: 'supplier-contracts', oldId: 'recContractLegacy' },
]
for (const scenario of cases) {
  const title = scenario.prefix === 'SC' ? '生产旧链接在桌面回列表，手机按业务单号打开原单' : scenario.prefix + ' detail displays business ID and upgrades old links'
  test(title, async ({ page }, testInfo) => {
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
    const detailReads: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.route('**/api/**', (route) => {
      const path = new URL(route.request().url()).pathname
      if (path === '/api/auth/me') return route.fulfill({ json: { user: { unionId: 'on_business_id_test', name: '编号测试', roles: [{ code: 'super_admin', name: '超级管理员' }] } } })
      if (path === '/api/production-workspace') return route.fulfill({ json: {
        records: [{ ...record, businessSku: record.sku, followerSku: null }], page: 1, pageSize: 10, total: 1,
        permissions: { createManual: false, editSalesFields: false, editFollowerFields: false, actions: [] },
        summary: { all: 1, cad_submit: 1, cad: 0, supplier: 0, sample: 0, follow: 0, done: 0, void: 0 },
      } })
      if (path === '/api/' + scenario.api + '/' + scenario.oldId || path === '/api/' + scenario.api + '/' + businessId) {
        detailReads.push(path)
        return route.fulfill({ json: record })
      }
      if (path.endsWith('/pricing-inputs')) return route.fulfill({ json: { fields: {}, rows: [], calculation: null, canEdit: false } })
      return route.fulfill({ json: { users: [], records: [], comments: [], fields: [], policies: [], rows: [], initialized: true, total: 0, recordId: null, permissions: {}, summary: { total: 0, all: 0, done: 0, void: 0, byStatus: {} } } })
    })
    const oldPath = '/' + scenario.route + '/' + scenario.oldId
    await page.goto(oldPath)
    if (scenario.prefix === 'SC') {
      await expect(page).toHaveURL(/\/production-orders$/)
      const row = page.locator(`tr[data-production-record="${record.id}"]`)
      await expect(row.getByRole('checkbox', { name: `选择生产单 ${businessId}`, exact: true })).toBeVisible({ timeout: 15_000 })
      await expect(row.locator('[data-production-field="recordId"]')).toHaveText(businessId)
      await expect(row.locator('[data-production-field="sku"]')).toContainText(record.sku)
      expect(detailReads).toEqual([])
      await page.setViewportSize({ width: 390, height: 844 })
      await page.addInitScript(() => Object.defineProperty(navigator, 'userAgent', { value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile' }))
      await page.goto(oldPath)
    }
    await expect(page).toHaveURL(new RegExp('/' + scenario.route + '/' + businessId + '$'), { timeout: 15_000 })
    expect(detailReads[0]).toBe(`/api/${scenario.api}/${scenario.oldId}`)
    if (scenario.prefix === 'SC') {
      await expect(page).toHaveTitle('尚达 PCM | 生产详情')
      await expect(page.getByText(record.sku, { exact: true }).first()).toBeVisible()
      await expect(page.locator('body')).not.toContainText(scenario.oldId)
      await page.reload()
      await expect(page.getByText(record.sku, { exact: true }).first()).toBeVisible()
      expect(detailReads.at(-1)).toBe(`/api/${scenario.api}/${businessId}`)
      expect(errors).toEqual([])
      return
    }
    const header = page.getByLabel('当前记录信息')
    await expect(header).toBeVisible()
    const number = header.getByText('单据编号', { exact: true }).locator('+ code')
    await expect(number).toHaveText(businessId)
    const source = header.getByText('飞书记录ID', { exact: true }).locator('+ :is(code, a)')
    await expect(source).toHaveText(scenario.oldId)
    if (scenario.prefix === 'GF') await expect(header).toContainText('BJ202610250001')
    expect(errors).toEqual([])
    await page.screenshot({ path: testInfo.outputPath('business-id-' + scenario.prefix + '.png') })
    await page.reload()
    await expect(number).toHaveText(businessId)
    expect(detailReads.at(-1)).toBe(`/api/${scenario.api}/${businessId}`)
    await expect(page).toHaveURL(new RegExp('/' + scenario.route + '/' + businessId + '$'))
    expect(errors).toEqual([])
  })
}
