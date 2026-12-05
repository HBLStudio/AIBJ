import { expect, test, type Page } from '@playwright/test'
import { WPS_HELPER_VERSION } from '../shared/wps-image-helper-version'

const helperOrigin = 'http://127.0.0.1:8794'
const helperTitle = /图片助手安装检查|更新图片助手后进入系统/
const followerRole = { code: 'order_follower', name: '跟单员' }
const salesRole = { code: 'sales', name: '业务员' }

async function setup(page: Page, roles = [followerRole], actingRoleCode: string | null = null) {
  const helper = { version: '', app: 'aibj-wps-images' }
  const requests: string[] = []
  const helperRequests: string[] = []
  let signedIn = true
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/auth/logout') { signedIn = false; return route.fulfill({ json: { ok: true } }) }
    if (path === '/api/auth/config') return route.fulfill({ json: { configured: true } })
    if (path === '/api/auth/me') return signedIn
      ? route.fulfill({ json: { user: { unionId: 'entry-user', name: '验收人员', roles, actingRoleCode } } })
      : route.fulfill({ status: 401, json: { error: 'unauthenticated' } })
    requests.push(path)
    if (path === '/api/legacy-records/quote/recTest') return route.fulfill({ json: { kind: 'quote', recordId: 'recTest', fields: [], images: [] } })
    if (path === '/api/quotes/events') return route.fulfill({ status: 204 })
    return route.fulfill({ json: { records: [], total: 0, page: 1, pageSize: 10 } })
  })
  await page.route(helperOrigin + '/**', route => {
    helperRequests.push(new URL(route.request().url()).pathname)
    return helper.version ? route.fulfill({
      headers: { 'Access-Control-Allow-Origin': route.request().headers().origin ?? '*' },
      json: { app: helper.app, version: helper.version },
    }) : route.abort('connectionrefused')
  })
  await page.route('**/downloads/AIBJ-WPS-Image-Helper-Setup.exe', route => route.fulfill({
    headers: { 'Content-Disposition': 'attachment; filename=AIBJ-WPS-Image-Helper-Setup.exe' },
    contentType: 'application/octet-stream', body: 'isolated fixture',
  }))
  return { helper, requests, helperRequests, dialog: page.getByRole('dialog', { name: helperTitle }) }
}

test('blocks all workspace content on entry and refresh until the running helper is detected', async ({ page }, info) => {
  const { helper, requests, helperRequests, dialog } = await setup(page)
  await page.addInitScript(() => sessionStorage.setItem('aibj-wps-original-images', 'a'.repeat(64)))
  await page.goto('/settings')
  await expect(dialog).toContainText('未检测到正在运行的图片助手')
  await expect(dialog.getByRole('button', { name: /关闭|取消|稍后处理/ })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await page.mouse.click(4, 4)
  await expect(dialog).toBeVisible()
  await expect(page.getByRole('region', { name: '图片助手设置' })).toHaveCount(0)
  const initialChecks = helperRequests.length
  await page.reload()
  await expect(dialog).toContainText('未检测到正在运行的图片助手')
  expect(helperRequests.length).toBeGreaterThan(initialChecks)
  expect(requests).toEqual([])
  await page.screenshot({ path: info.outputPath('entry-desktop.png') })
  await page.setViewportSize({ width: 320, height: 620 })
  await expect(dialog.getByRole('link', { name: '安装图片助手' })).toBeInViewport()
  await expect(dialog.getByRole('button', { name: '重新检查' })).toBeInViewport()
  expect(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true)
  await page.screenshot({ path: info.outputPath('entry-320.png') })

  const download = page.waitForEvent('download')
  await dialog.getByRole('link', { name: '安装图片助手' }).click()
  expect((await download).suggestedFilename()).toBe('AIBJ-WPS-Image-Helper-Setup.exe')
  await expect(dialog).toContainText('正在等待安装完成')
  await expect(page.getByRole('region', { name: '图片助手设置' })).toHaveCount(0)
  helper.version = WPS_HELPER_VERSION
  await expect(page.getByRole('region', { name: '图片助手设置' })).toBeVisible()
  await expect(dialog).toHaveCount(0)
  expect(new Set(helperRequests)).toEqual(new Set(['/health']))
})

test('requires the published version for a follower who also has another role', async ({ page }, info) => {
  const { helper, dialog, requests } = await setup(page, [salesRole, followerRole], 'sales')
  helper.version = '1.0.0'
  await page.goto('/settings')
  await expect(dialog).toContainText(`检测到版本 1.0.0，需要更新至 ${WPS_HELPER_VERSION}`)
  await expect(dialog.getByRole('link', { name: '下载更新' })).toBeVisible()
  await expect(dialog.getByRole('link', { name: '安装图片助手' })).toHaveCount(0)
  await page.screenshot({ path: info.outputPath('entry-update.png') })
  const download = page.waitForEvent('download')
  await dialog.getByRole('link', { name: '下载更新' }).click()
  await download
  await expect(dialog).toContainText('正在等待安装完成')
  await dialog.getByRole('button', { name: '重新检查' }).click()
  await expect(dialog).toContainText('检测到版本 1.0.0')
  expect(requests).toEqual([])
  helper.version = WPS_HELPER_VERSION
  await dialog.getByRole('button', { name: '重新检查' }).click()
  await expect(page.getByRole('region', { name: '图片助手设置' })).toBeVisible()
})

test('checks a direct historical record before requesting it and rechecks after refresh', async ({ page }) => {
  const { helper, dialog, requests } = await setup(page, [followerRole, salesRole])
  helper.version = WPS_HELPER_VERSION
  helper.app = 'another-app'
  await page.goto('/legacy-record/quote/recTest')
  await expect(dialog).toContainText('未检测到正在运行的图片助手')
  expect(requests).toEqual([])
  helper.app = 'aibj-wps-images'
  await dialog.getByRole('button', { name: '重新检查' }).click()
  await expect(page.getByText('旧系统没有可显示的历史资料。')).toBeVisible()
  const verifiedRequests = [...requests]
  expect(verifiedRequests).toContain('/api/legacy-records/quote/recTest')
  helper.version = ''
  await page.reload()
  await expect(dialog).toContainText('未检测到正在运行的图片助手')
  await expect(page.getByRole('heading', { name: '历史报价资料' })).toHaveCount(0)
  expect(requests).toEqual(verifiedRequests)
})

test('a current helper enters directly while other roles never probe it', async ({ page }) => {
  const follower = await setup(page)
  follower.helper.version = WPS_HELPER_VERSION
  await page.goto('/settings')
  await expect(page.getByRole('region', { name: '图片助手设置' })).toBeVisible()
  expect(new Set(follower.helperRequests)).toEqual(new Set(['/health']))

  const sales = await setup(page, [salesRole])
  await page.reload()
  await expect(page.getByRole('region', { name: '图片助手设置' })).toBeVisible()
  expect(sales.helperRequests).toEqual([])
})

test('signing out from a blocked entry returns to login', async ({ page }) => {
  const { dialog, requests } = await setup(page)
  await page.goto('/production-orders')
  await expect(dialog.getByRole('button', { name: '退出登录' })).toBeVisible()
  await dialog.getByRole('button', { name: '退出登录' }).click()
  await expect(page.getByText('已安全退出')).toBeVisible()
  await expect(dialog).toHaveCount(0)
  expect(requests).toEqual([])
})
