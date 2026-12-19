import { expect, test, type Page } from '@playwright/test'
import { WPS_HELPER_SETUP_NAME, WPS_HELPER_VERSION } from '../shared/wps-image-helper-version'

const followerRole = { code: 'order_follower', name: '跟单员' }
const salesRole = { code: 'sales', name: '业务员' }

async function setup(page: Page, roles = [followerRole], actingRoleCode: string | null = null, version = '') {
  const requests: string[] = []
  const helperRequests: string[] = []
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/auth/me') return route.fulfill({ json: { user: { unionId: 'entry-user', name: '验收人员', roles, actingRoleCode } } })
    requests.push(path)
    if (path === '/api/legacy-records/quote/recTest') return route.fulfill({ json: { kind: 'quote', recordId: 'recTest', fields: [], images: [] } })
    if (path === '/api/quotes/events') return route.fulfill({ status: 204 })
    if (path === '/api/production-workspace/personal-views') return route.fulfill({ json: { views: [], maxViews: 20 } })
    return route.fulfill({ json: { records: [], total: 0, page: 1, pageSize: 10, summary: { all: 0 }, permissions: { actions: [] } } })
  })
  await page.route('http://127.0.0.1:8794/**', route => {
    helperRequests.push(new URL(route.request().url()).pathname)
    return version ? route.fulfill({
      headers: { 'Access-Control-Allow-Origin': route.request().headers().origin ?? '*' },
      json: { app: 'aibj-wps-images', version },
    }) : route.abort('connectionrefused')
  })
  const dialog = page.getByRole('dialog', { name: /安装图片助手后进入系统|更新图片助手后进入系统/ })
  return { requests, helperRequests, dialog }
}

test('desktop followers enter production and refresh without a helper', async ({ page }) => {
  const { dialog, requests, helperRequests } = await setup(page)
  const guide = page.getByRole('button', { name: '流程说明', exact: true })
  await page.goto('/production-orders')
  await expect(guide).toBeVisible({ timeout: 20_000 })
  await expect.poll(() => requests.includes('/api/production-workspace')).toBe(true)
  await page.setViewportSize({ width: 320, height: 620 })
  await page.reload()
  await expect(guide).toBeVisible()
  await expect(dialog).toHaveCount(0)
  expect(helperRequests).toEqual([])
})

test('a follower with a second role opens a direct record and reloads without checking the helper', async ({ page }) => {
  const { dialog, requests, helperRequests } = await setup(page, [salesRole, followerRole], 'sales', '1.0.0')
  await page.goto('/legacy-record/quote/recTest')
  const result = page.getByText('旧系统没有可显示的历史资料。')
  await expect(result).toBeVisible()
  requests.length = 0
  await page.reload()
  await expect(result).toBeVisible()
  expect(requests).toContain('/api/legacy-records/quote/recTest')
  await expect(dialog).toHaveCount(0)
  expect(helperRequests).toEqual([])
})

for (const version of ['', '1.3.0']) {
  test(`only opening helper management prompts for ${version ? 'an update' : 'installation'} and it can be dismissed`, async ({ page }) => {
    const { dialog, helperRequests } = await setup(page, [followerRole], null, version)
    await page.goto('/settings')
    const manage = page.getByRole('region', { name: '图片助手设置' }).getByRole('button', { name: '管理' })
    await expect(manage).toBeVisible()
    await expect(dialog).toHaveCount(0)
    expect(helperRequests).toEqual([])
    await manage.click()
    const access = page.getByRole('dialog', { name: version ? '图片助手更新' : '图片助手', exact: true })
    const download = access.getByRole('link', { name: version ? '下载更新' : '下载并安装' })
    await expect(download).toBeVisible()
    await expect(download).toHaveAttribute('href', '/downloads/' + WPS_HELPER_SETUP_NAME)
    if (version) await expect(access).toContainText(`当前版本${version}，请更新至${WPS_HELPER_VERSION}`)
    expect(helperRequests).toEqual(['/health'])
    await access.getByRole('button', { name: '关闭图片助手' }).click()
    await expect(access).toHaveCount(0)
    await expect(manage).toBeVisible()
  })
}

test.describe('mobile follower', () => {
  test.use({
    viewport: { width: 390, height: 844 },
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Version/18.1 Mobile/15E148 Safari/604.1',
    hasTouch: true,
    isMobile: true,
    deviceScaleFactor: 3,
  })

  test('enters the mobile image tasks without probing or installing the Windows helper', async ({ page }) => {
    const { dialog, requests, helperRequests } = await setup(page)
    await page.goto('/production-orders')
    await expect(page.getByRole('heading', { name: '待提交影像' })).toBeVisible()
    await expect(page.getByRole('region', { name: '移动端影像待办' })).toBeVisible()
    await expect(dialog).toHaveCount(0)
    expect(helperRequests).toEqual([])
    expect(requests.some((path) => path.startsWith('/api/production-media-tasks'))).toBe(true)

    await page.setViewportSize({ width: 320, height: 620 })
    await page.reload()
    await expect(page.getByRole('heading', { name: '待提交影像' })).toBeVisible()
    await expect(dialog).toHaveCount(0)
    expect(helperRequests).toEqual([])
  })
})
