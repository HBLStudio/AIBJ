import { expect, test } from '@playwright/test'
import { writeFile } from 'node:fs/promises'

test('shows a traceable auth outage and retries the auth check', async ({ page }) => {
  const requestId = '9bcce2ee-d7ef-4752-8254-2737cf47893d'
  let retryRequested = false
  let authChecks = 0
  let allowRetryResponse = () => {}
  const retryResponse = new Promise<void>((resolve) => { allowRetryResponse = resolve })
  await page.route('**/api/auth/me', async (route) => {
    authChecks += 1
    if (retryRequested) {
      await retryResponse
      await route.fulfill({ status: 401, json: { error: 'unauthenticated' } })
      return
    }
    await route.fulfill({ status: 502, headers: { 'x-request-id': requestId }, body: 'Bad Gateway' })
  })
  await page.route('**/api/auth/config', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ configured: true }) })
  })

  await page.goto('/')

  await expect(page.getByRole('heading', { name: '登录服务暂不可用' })).toBeVisible()
  const artwork = page.getByRole('region', { name: '尚达 PCM 品牌视觉' }).getByRole('img')
  await expect(artwork).toBeVisible()
  const requestReference = page.getByText(`请求 ID：${requestId}`, { exact: true })
  await expect(requestReference).toHaveCount(1)
  await expect(page.getByRole('alert')).toContainText('暂时无法连接登录服务。')
  await expect(page.getByRole('button', { name: '飞书登录' })).toHaveCount(0)
  await page.screenshot({ path: test.info().outputPath('auth-unavailable.png'), fullPage: true })
  await writeFile(test.info().outputPath('auth-unavailable-visible.txt'), await page.getByRole('main').innerText(), 'utf8')
  await page.setViewportSize({ width: 320, height: 568 })
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  const retry = page.getByRole('button', { name: '重新检查' })
  await expect(retry).toBeInViewport({ ratio: 1 })
  await page.screenshot({ path: test.info().outputPath('auth-unavailable-mobile.png'), fullPage: true })
  retryRequested = true
  await page.keyboard.press('Tab')
  await expect(retry).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('status')).toHaveText('正在检查登录状态…')
  await expect(artwork).toBeVisible()
  allowRetryResponse()
  await expect(page.getByRole('button', { name: '飞书登录' })).toBeEnabled()
  await expect(artwork).toBeVisible()
  await expect(requestReference).toHaveCount(0)
  expect(authChecks).toBeGreaterThanOrEqual(2)
})

test('shows the branded login and starts Feishu authorization by keyboard', async ({ page }, testInfo) => {
  await page.route('**/api/auth/me', async (route) => {
    await route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: 'unauthenticated' }) })
  })
  await page.route('**/api/auth/config', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ configured: true }) })
  })

  await page.goto('/')

  await expect(page).toHaveTitle('尚达 PCM | 登录')
  await expect(page.getByRole('heading', { name: '尚达 PCM' })).toBeVisible()
  const login = page.getByRole('button', { name: '飞书登录' })
  await expect(login).toBeInViewport()
  await expect.poll(() => page.locator('main img').evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0)).toBe(true)
  await page.screenshot({ path: testInfo.outputPath('login.png') })
  await writeFile(testInfo.outputPath('login-visible.txt'), await page.getByRole('main').innerText(), 'utf8')
  await page.setViewportSize({ width: 320, height: 568 })
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth === window.innerWidth)).toBe(true)
  await expect(login).toBeInViewport({ ratio: 1 })
  await page.screenshot({ path: testInfo.outputPath('login-mobile.png'), fullPage: true })
  await page.keyboard.press('Tab')
  await expect(login).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\/api\/auth\/feishu\/start$/)
  await page.goBack()
  await expect(page.getByRole('heading', { name: '尚达 PCM' })).toBeVisible()
})

test('provides guidance and retry when Feishu login has not been configured', async ({ page }) => {
  let configured = false
  await page.route('**/api/auth/me', (route) => route.fulfill({ status: 401, json: { error: 'unauthenticated' } }))
  await page.route('**/api/auth/config', (route) => route.fulfill({ json: { configured } }))
  await page.goto('/')
  await expect(page.getByRole('alert')).toHaveText('飞书登录尚未开通，请联系管理员。')
  await expect(page.getByRole('button', { name: '飞书登录' })).toHaveCount(0)
  configured = true
  await page.getByRole('button', { name: '重新检查' }).click()
  await expect(page.getByRole('button', { name: '飞书登录' })).toBeEnabled()
})

test('signs out from the actual account menu, retries failed requests and updates both tabs', async ({ page, context }) => {
  const user = { unionId: 'fixture-user', name: '测试业务员', avatarUrl: null, roles: [{ code: 'super_admin', name: '超级管理员' }], actingRoleCode: 'sales', permissions: [] }
  let authenticated = true
  let attempts = 0
  let allowResponse = () => {}
  const delayedResponse = new Promise<void>((resolve) => { allowResponse = resolve })
  await context.route('**/api/**', (route) => {
    const pathname = new URL(route.request().url()).pathname
    if (pathname === '/api/auth/me') return route.fulfill(authenticated ? { json: { user } } : { status: 401, json: { error: 'unauthenticated' } })
    if (pathname === '/api/auth/config') return route.fulfill({ json: { configured: true } })
    if (pathname === '/api/auth/logout') {
      expect(route.request().method()).toBe('POST')
      attempts += 1
      if (attempts === 1) return route.fulfill({ status: 503, json: { error: 'auth_not_ready' } })
      return delayedResponse.then(() => {
        authenticated = false
        return route.fulfill({ json: { ok: true } })
      })
    }
    return route.fulfill({ json: {} })
  })

  const identity = page.getByRole('button', { name: '查看完整身份' })
  await page.goto('/operations')
  const secondTab = await context.newPage()
  await secondTab.goto('/')
  await expect(secondTab.getByRole('button', { name: '查看完整身份' })).toBeVisible()
  await expect.poll(() => page.locator('.app-shell-root').evaluate((shell) => getComputedStyle(shell, '::before').backgroundImage)).toContain('aibj-jewelry-art.svg')
  await page.setViewportSize({ width: 320, height: 568 })
  await identity.focus()
  await page.keyboard.press('Enter')
  const menu = page.getByRole('dialog', { name: '完整身份' })
  await expect(menu).toContainText('实际操作者')
  const logout = menu.getByRole('button', { name: '退出登录' })
  await expect(logout).toBeInViewport({ ratio: 1 })
  await page.keyboard.press('Tab')
  await expect(logout).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(menu.getByRole('alert')).toHaveText('暂未确认退出，请重试。')
  await expect(page.getByRole('heading', { name: '尚达 PCM' })).toHaveCount(0)

  await logout.click()
  await expect(menu.getByRole('button', { name: '正在退出…' })).toBeDisabled()
  allowResponse()
  for (const tab of [page, secondTab]) {
    await expect(tab.getByRole('status')).toHaveText('已安全退出')
    await expect(tab.getByRole('button', { name: '查看完整身份' })).toHaveCount(0)
  }
  expect(attempts).toBe(2)
  await page.goto('/operations')
  await expect(page.getByRole('heading', { name: '尚达 PCM' })).toBeVisible()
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
  await expect(page.getByRole('region', { name: '尚达 PCM 品牌视觉' })).toBeVisible()
  await expect(page.getByText('请求 ID：e2e-auth-config-1', { exact: true })).toHaveCount(1)
  await expect(page.getByText('登录服务暂不可用，请稍后重试。')).toHaveCount(0)
})
