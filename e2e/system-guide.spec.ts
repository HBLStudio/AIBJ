import { expect, test, type Page } from '@playwright/test'

async function mockGuideSession(page: Page, role: string, authenticated = true, businessAccess = false) {
  const writes: string[] = []
  const businessRequests: string[] = []
  await page.route('**/api/**', async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (request.method() !== 'GET') writes.push(request.method() + ' ' + path)
    if (/^\/api\/(quotes|production-workspace|labor-fee-confirmations|supplier-contracts|admin\/exports)(\/|$)/.test(path)) businessRequests.push(path)
    const body = path === '/api/auth/me' ? { user: { unionId: 'guide-fixture-union', name: '说明测试用户', enName: null, email: null, avatarUrl: null, roles: role ? [{ code: role, name: role }] : [], permissions: businessAccess ? undefined : [] } } : { notifications: [], unreadCount: 0, items: [], total: 0 }
    await route.fulfill({ status: path === '/api/auth/me' && !authenticated ? 401 : 200, contentType: 'application/json', body: JSON.stringify(body) })
  })
  return { writes, businessRequests }
}

for (const role of ['super_admin', 'sales', 'quoter', 'design_dev', 'boss', 'purchaser', 'order_follower', 'labor_fee_reader', 'production_reader', '']) {
  test('guide is readable with empty business permissions for ' + (role || 'no-role user'), async ({ page }) => {
    const observed = await mockGuideSession(page, role)
    await page.goto('/system-guide')
    await expect(page.getByRole('heading', { name: '系统说明', exact: true })).toBeVisible()
    await expect(page.getByRole('link', { name: '系统说明', exact: true })).toBeVisible()
    await expect(page.getByRole('heading', { name: '珠宝报价 · 导出 Excel', exact: true })).toBeVisible()
    await expect(page.getByRole('navigation', { name: '导出场景', exact: true }).getByRole('button')).toHaveCount(9)
    expect(observed.writes).toEqual([])
    expect(observed.businessRequests).toEqual([])
  })
}

test('search, category, complete inventory fields and empty state work', async ({ page }) => {
  await mockGuideSession(page, 'sales')
  await page.goto('/system-guide')
  await page.getByRole('searchbox', { name: '查找导出说明' }).fill('SKU 默认仓库')
  await expect(page.getByRole('heading', { name: '生产数据 · 库存 SKU 导出', exact: true })).toBeVisible()
  await expect(page.getByRole('table').locator('tbody tr')).toHaveCount(79)
  await expect(page.getByRole('table').locator('tbody tr').last()).toContainText('CA')
  await expect(page.getByRole('table').locator('tbody tr').last()).toContainText('销售负责人')
  await page.getByRole('searchbox', { name: '查找导出说明' }).fill('找不到的记录说明')
  await expect(page.getByRole('heading', { name: '没有找到相关导出说明' })).toBeVisible()
  await page.getByRole('button', { name: '重置筛选', exact: true }).click()
  await page.getByRole('button', { name: '合同与采购', exact: true }).click()
  await expect(page.getByRole('navigation', { name: '导出场景', exact: true }).getByRole('button')).toHaveCount(4)
  await page.getByRole('navigation', { name: '导出场景', exact: true }).getByRole('button', { name: /采购导出 · 金货/ }).click()
  await expect(page.getByRole('table').locator('tbody tr')).toHaveCount(14)
  await expect(page.getByRole('heading', { name: '导出会推进合同状态' })).toBeVisible()
})

test('diagram selects scenarios and refresh preserves a shared scenario link', async ({ page }) => {
  await mockGuideSession(page, 'production_reader')
  await page.goto('/system-guide')
  await page.getByRole('button', { name: '材质含“银” / S925 → 银货合同', exact: true }).click()
  await expect(page).toHaveURL(/export=contract-silver/)
  await expect(page.getByRole('heading', { name: '供应商合同 · 银货', exact: true })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('heading', { name: '供应商合同 · 银货', exact: true })).toBeVisible()
  await expect(page.getByRole('table').locator('tbody tr')).toHaveCount(17)
  await page.goto('/system-guide?export=unknown')
  await expect(page.getByRole('heading', { name: '珠宝报价 · 导出 Excel', exact: true })).toBeVisible()
})

test('mobile navigation and field table fit a narrow viewport', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await mockGuideSession(page, 'purchaser')
  await page.goto('/system-guide?export=production-inventory')
  await page.getByRole('button', { name: '打开工作台导航' }).click()
  await page.getByRole('link', { name: '系统说明', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByRole('heading', { name: '系统说明', exact: true })).toBeVisible()
  await expect(page.getByRole('table').locator('tbody tr')).toHaveCount(10)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('unauthenticated users still require login to open the guide', async ({ page }) => {
  await mockGuideSession(page, '', false)
  await page.goto('/system-guide')
  await expect(page.getByRole('heading', { name: '系统说明', exact: true })).toHaveCount(0)
  await expect(page.getByRole('heading', { name: '登录 AIBJ', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '使用飞书登录', exact: true })).toBeVisible()
})

test('full admin navigation and guide remain readable together', async ({ page }, testInfo) => {
  const observed = await mockGuideSession(page, 'super_admin', true, true)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto('/system-guide?export=production-inventory')
  await expect(page.getByRole('heading', { name: '生产数据 · 库存 SKU 导出', exact: true })).toBeVisible()
  if ((page.viewportSize()?.width ?? 1280) < 1280) {
    await page.getByRole('button', { name: '打开工作台导航' }).click()
    await expect(page.getByRole('link', { name: '系统说明', exact: true })).toBeVisible()
    await page.getByRole('link', { name: '系统说明', exact: true }).click()
    await page.goto('/system-guide?export=production-inventory')
  } else {
    await expect(page.getByRole('link', { name: '系统说明', exact: true })).toBeVisible()
  }
  await expect(page.getByRole('table').locator('tbody tr')).toHaveCount(79)
  await page.screenshot({ path: 'logs/system-guide-' + testInfo.project.name + '.png' })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  expect(errors).toEqual([])
  expect(observed.writes).toEqual([])
  expect(observed.businessRequests).toEqual([])
})
