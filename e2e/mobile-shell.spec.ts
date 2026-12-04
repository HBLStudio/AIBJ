import { expect, test } from '@playwright/test'

test.use({ viewport: { width: 390, height: 844 } })

test('mobile header opens a permission-scoped workspace drawer without horizontal overflow', async ({ page }) => {
  await page.route('**/api/auth/me', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ user: {
      unionId: 'e2e-mobile-admin',
      name: '移动测试管理员',
      enName: null,
      email: 'mobile@example.com',
      avatarUrl: null,
      roles: [{ code: 'super_admin', name: '超级管理员' }],
    } }),
  }))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/notifications**', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ notifications: [], unreadCount: 0 }) }))
  await page.route('**/api/quotes?*', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ quotes: [{ businessId: 'BJ-MOBILE-001', feishuRecordId: 'rec-mobile-001', localId: 'local-mobile-001', item: '移动端测试戒指', style: '戒指', customer: '测试客户', sku: 'MOBILE-001', material: 'S925', amount: '1280', status: '业务确认', image: null, submittedAt: '2026-10-28T08:00:00.000Z', description: '' }], total: 1, summary: { all: 1, businessConfirmation: 1, quoteReview: 0, approved: 0, returned: 0 } }) }))
  await page.route('**/api/labor-fee-confirmations?*', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ records: [{ id: 'labor-mobile-001', businessId: 'GF-MOBILE-001', feishuRecordId: 'rec-labor-mobile-001', sku: 'LABOR-MOBILE-001', material: 'S925', style: '戒指', supplierName: '测试供应商', quantity: '2', laborType: '原始工费', laborStatus: '报价处理', contractStatus: '未下发', quoter: null, image: null, updatedAt: '2026-10-28T08:00:00.000Z' }], total: 1, summary: { total: 1, byStatus: { 报价处理: 1 } } }) }))
  await page.route('**/api/supplier-contracts?*', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ records: [{ id: 'contract-mobile-001', businessId: 'HT-MOBILE-001', feishuRecordId: 'rec-contract-mobile-001', sku: 'CONTRACT-MOBILE-001', material: 'S925', style: '戒指', supplierName: '测试供应商', purchaser: { name: '测试采购员' }, quantity: '3', contractStatus: '未下发', image: null, updatedAt: '2026-10-28T08:00:00.000Z' }], total: 1, summary: { total: 1, byStatus: { 未下发: 1 } } }) }))

  for (const width of [320, 375, 390, 430]) {
    await page.setViewportSize({ width, height: 844 })
    await page.goto('/quotes')
    const compactNav = page.getByRole('button', { name: '打开工作台导航' })
    await expect(compactNav).toBeVisible()
    await expect(compactNav).toHaveText('珠宝报价')
    const identitySwitcher = page.getByRole('button', { name: '身份切换' })
    await expect(identitySwitcher).toBeInViewport({ ratio: 1 })
    await expect(page.getByRole('button', { name: '通知', exact: true })).toBeInViewport({ ratio: 1 })
    await expect(page.getByRole('button', { name: '查看完整身份' })).toBeInViewport({ ratio: 1 })
    const navBounds = (await compactNav.boundingBox())!
    expect(navBounds.x + navBounds.width).toBeLessThan((await identitySwitcher.boundingBox())!.x)
    await expect(page.getByRole('button', { name: /移动端测试戒指/ })).toBeVisible()
    await expect(page.getByRole('navigation', { name: '业务工作台' }).first()).toBeHidden()
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)

    await compactNav.click()
    const drawer = page.getByRole('dialog', { name: '工作台导航' })
    await expect(drawer).toBeVisible()
    await expect(drawer.getByRole('navigation', { name: '业务工作台' }).getByRole('link')).toHaveText(['珠宝报价', '生产数据', '工费审核', '合同下单'])
    await expect(drawer.getByRole('navigation', { name: '管理' }).getByRole('link')).toHaveText(['仪表盘', '数据管理', '运维管理'])
    await expect(drawer.getByRole('link', { name: /珠宝报价/ })).toHaveAttribute('aria-current', 'page')
    await page.keyboard.press('Escape')
    await expect(drawer).toHaveCount(0)
    await compactNav.click()
    await drawer.getByRole('link', { name: '合同下单', exact: true }).click()
    await expect(drawer).toHaveCount(0)
    await expect(compactNav).toHaveText('合同下单')
    await expect(page.getByRole('button', { name: /CONTRACT-MOBILE-001/ })).toBeVisible()
    await page.goBack()
    await expect(compactNav).toHaveText('珠宝报价')
  }

  for (const item of [
    { path: '/labor-fee', label: 'LABOR-MOBILE-001' },
    { path: '/supplier-contracts', label: 'CONTRACT-MOBILE-001' },
  ]) {
    await page.goto(item.path)
    await expect(page.getByRole('button', { name: new RegExp(item.label) })).toBeVisible()
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  }
})
