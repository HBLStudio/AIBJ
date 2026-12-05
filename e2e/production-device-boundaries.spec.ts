import { expect } from '@playwright/test'
import { test } from './wps-helper-fixture'
import { edit, fixture } from './production-table-fixture'

for (const device of [
  { label: 'Windows touch computer', width: 1024, platform: 'Win32', ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0 Safari/537.36', mobile: false },
  { label: 'narrow desktop window', width: 700, platform: 'Win32', ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0 Safari/537.36', mobile: false },
  { label: 'iPad desktop user agent', width: 1024, platform: 'MacIntel', ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) Version/18.0 Safari/605.1.15', mobile: true },
]) {
  test(`${device.label} keeps its documented production workspace boundary`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: device.width, height: 800 })
    await page.addInitScript(({ platform, ua }) => {
      Object.defineProperty(navigator, 'userAgent', { configurable: true, get: () => ua })
      Object.defineProperty(navigator, 'platform', { configurable: true, get: () => platform })
      Object.defineProperty(navigator, 'maxTouchPoints', { configurable: true, get: () => 5 })
    }, device)
    if (device.mobile) {
      await page.route('**/api/**', (route) => {
        const path = new URL(route.request().url()).pathname
        if (path === '/api/auth/me') return route.fulfill({ json: { user: { unionId: 'tablet-user', name: '平板验收用户', roles: [{ code: 'order_follower', name: '跟单员' }] } } })
        if (path === '/api/quotes/events') return route.fulfill({ status: 204 })
        return route.fulfill({ json: { records: [], total: 0, page: 1, pageSize: 20, notifications: [], unreadCount: 0 } })
      })
      await page.goto('/production-orders')
      await expect(page.getByRole('heading', { name: '待提交影像', exact: true })).toBeVisible()
      await expect(page.getByRole('note')).toContainText('不包含全部生产单')
      await expect(page.getByRole('table')).toHaveCount(0)
    } else {
      await fixture(page)
      await expect(page.getByRole('table')).toBeVisible()
      const input = await edit(page, 'businessSku')
      await input.fill('DEVICE-DRAFT')
      await input.press('Tab')
      const bar = page.getByRole('region', { name: '业务数据保存' })
      for (const name of ['查看修改', '更多编辑操作', '保存修改']) await expect(bar.getByRole('button', { name, exact: true })).toBeInViewport()
      const box = (await bar.boundingBox())!
      expect(box.x).toBeGreaterThanOrEqual(0)
      expect(box.x + box.width).toBeLessThanOrEqual(device.width)
    }
    await page.screenshot({ path: testInfo.outputPath('device-boundary.png'), fullPage: true })
  })
}
