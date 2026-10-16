import { expect, test } from '@playwright/test'

const nextReleaseHtml = `<!doctype html>
<html lang="zh-CN">
  <head>
    <script type="module" crossorigin src="/assets/index-NEWRELEASE.js"></script>
    <link rel="stylesheet" crossorigin href="/assets/index-NEWRELEASE.css">
  </head>
  <body><div id="root"></div></body>
</html>`

async function mockAuthenticatedWorkspace(page: import('@playwright/test').Page) {
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url())
    if (url.pathname === '/api/auth/me') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          user: {
            unionId: 'e2e-version-user',
            name: '版本测试用户',
            enName: null,
            email: 'version@example.com',
            avatarUrl: null,
            roles: [{ code: 'sales', name: '业务员' }],
          },
        }),
      })
      return
    }
    if (url.pathname === '/api/quotes/events') {
      await route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' })
      return
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' })
  })
}

test('prompts to refresh when the served web assets change', async ({ page }) => {
  await mockAuthenticatedWorkspace(page)
  await page.route('**/index.html', async (route) => {
    await route.fulfill({ status: 200, contentType: 'text/html', body: nextReleaseHtml })
  })

  await page.goto('/')
  const banner = page.locator('[data-version-update-banner]')
  await expect(banner).toContainText('系统已更新，刷新浏览器即可使用新版本。')
  await expect(banner.getByRole('button', { name: '立即刷新' })).toBeVisible()
})

test('does not prompt to refresh when the served web assets are unchanged', async ({ page }) => {
  await mockAuthenticatedWorkspace(page)
  const indexRequest = page.waitForRequest((request) => new URL(request.url()).pathname === '/index.html')
  await page.goto('/')
  await indexRequest
  await expect(page.locator('[data-version-update-banner]')).toHaveCount(0)
  await expect(page.getByRole('button', { name: '立即刷新' })).toHaveCount(0)
})
