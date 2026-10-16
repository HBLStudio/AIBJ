import { expect, test } from '@playwright/test'

test('shows a traceable auth outage and retries the auth check', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  let retryRequested = false
  let authChecks = 0
  await page.route('**/api/auth/me', async (route) => {
    authChecks += 1
    await route.fulfill({
      status: retryRequested ? 401 : 503,
      contentType: 'application/json',
      body: JSON.stringify(retryRequested
        ? { error: 'unauthenticated' }
        : { error: 'database_not_configured', requestId: 'e2e-auth-outage' }),
    })
  })
  await page.route('**/api/auth/config', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ configured: true }) })
  })

  await page.goto('/')

  await expect(page.getByRole('heading', { name: '登录服务暂不可用' })).toBeVisible()
  await expect(page.getByText('请求 ID：e2e-auth-outage', { exact: true })).toHaveCount(1)
  await expect(page.getByRole('alert')).toBeVisible()
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await page.screenshot({ path: test.info().outputPath('auth-unavailable-mobile.png'), fullPage: true })
  retryRequested = true
  await page.getByRole('button', { name: '重新检查' }).click()
  await expect(page.getByRole('heading', { name: '登录 AIBJ' })).toBeVisible()
  expect(authChecks).toBeGreaterThanOrEqual(2)
})

test('routes an unauthenticated user to the Feishu login screen', async ({ page }) => {
  await page.route('**/api/auth/me', async (route) => {
    await route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: 'unauthenticated' }) })
  })
  await page.route('**/api/auth/config', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ configured: true }) })
  })

  await page.goto('/')

  await expect(page).toHaveTitle('AIBJ2.0 | 报价工作台')
  await expect(page.getByRole('heading', { name: '登录 AIBJ' })).toBeVisible()
  await expect(page.getByRole('button', { name: '使用飞书登录' })).toBeVisible()
})

test('shows a traceable error when the Feishu login config cannot be read', async ({ page }) => {
  await page.route('**/api/auth/me', async (route) => {
    await route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: 'unauthenticated' }) })
  })
  await page.route('**/api/auth/config', async (route) => {
    await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'auth_not_ready', requestId: 'e2e-auth-config-1' }) })
  })

  await page.goto('/')

  await expect(page.getByRole('heading', { name: '登录服务暂不可用' })).toBeVisible()
  await expect(page.getByText('请求 ID：e2e-auth-config-1', { exact: true })).toHaveCount(1)
  await expect(page.getByText('登录服务暂不可用，请稍后重试。')).toHaveCount(0)
})
