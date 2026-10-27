import { expect, test } from '@playwright/test'

test('local production detail shows its full record ID and clears it on return to list', async ({ page }, testInfo) => {
  const id = '792a5f7a-0970-4d16-84d6-7de48334dd20'
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/auth/me') return route.fulfill({ json: { user: { unionId: 'id-admin', name: '记录测试', roles: [{ code: 'super_admin', name: '超级管理员' }] } } })
    if (path === `/api/production-workspace/${id}`) return route.fulfill({ json: {
      id, feishuRecordId: null, sku: null, image: null, createMethod: 'quote_system', createMethodLabel: '系统创建',
      orderType: '样品', status: '待提交CAD', cadResult: null, sampleResult: null, remakeResult: null, shipped: null, voidStatus: null,
      voided: false, complete: false, handler: null, salesperson: null, urgency: null, remark: null,
      productionRequirements: '按图制作', quoteDetails: null, createdAt: '2026-10-26T07:00:00Z', syncStatus: 'synced',
      actions: [], canSeeSupplier: true, canEditSalesFields: false, canEditFollowerFields: false,
      payload: {}, productImages: [], cadImages: [], sampleImages: [], moldImages: [], workflowEvents: [],
    } })
    return route.fulfill({ json: { users: [], records: [], comments: [], fields: [], policies: [], total: 0, summary: { all: 0, done: 0, void: 0 }, permissions: {} } })
  })
  await page.goto(`/production-orders/${id}`)
  const header = page.getByLabel('当前记录信息')
  await expect(header).toBeVisible()
  await expect(header).toContainText('记录 ID')
  await expect(header.locator('code').first()).toHaveText(id)
  await expect(page.getByRole('navigation', { name: '页面导航' })).toContainText('生产数据')
  await expect(page.getByRole('navigation', { name: '业务工作台' })).toHaveCount(0)
  await expect(page.getByRole('navigation', { name: '管理工作台' })).toHaveCount(0)
  const fits = await header.evaluate((element) => {
    const code = element.querySelector('code')!.getBoundingClientRect()
    const container = element.getBoundingClientRect()
    return code.left >= container.left && code.right <= container.right && element.scrollWidth <= element.clientWidth
  })
  expect(fits).toBe(true)
  await page.screenshot({ path: testInfo.outputPath('production-record-id.png'), fullPage: true })
  await page.getByRole('button', { name: '返回列表', exact: true }).click()
  await expect(page).toHaveURL(/\/production-orders$/)
  await expect(header).toHaveCount(0)
  await expect(page.getByRole('navigation', { name: '业务工作台' }).getByRole('link', { name: '生产数据', exact: true })).toBeVisible()
  await expect(page.getByRole('navigation', { name: '管理工作台' })).toBeVisible()
})
