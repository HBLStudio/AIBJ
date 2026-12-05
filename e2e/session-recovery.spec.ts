import { expect, test, type Page } from '@playwright/test'
import { calculateQuoteCost } from '../shared/quote-calculation'
import type { SessionIdentity } from '../web/src/sessionRecovery'

const browserErrors = new WeakMap<Page, string[]>()
test.beforeEach(({ page, context }) => {
  const errors: string[] = []
  browserErrors.set(page, errors)
  page.on('pageerror', (error) => errors.push(error.message))
  context.on('page', (child) => child.on('pageerror', (error) => errors.push(error.message)))
})
test.afterEach(({ page }) => { expect(browserErrors.get(page)).toEqual([]) })

async function fixture(page: Page, options: { workflow?: boolean; admin?: boolean; autoSave?: boolean } = {}) {
  const original: SessionIdentity = { unionId: 'recovery-user', name: '测试报价员', roles: [{ code: 'quoter', name: '报价员' }], actingRoleCode: null }
  if (options.admin) { original.roles.push({ code: 'super_admin', name: '超级管理员' }); original.actingRoleCode = 'quoter' }
  const state = { expired: false, user: original, authOutage: false, writes: 0, savedCustomer: '原客户', approvals: 0, loads: 0 }
  const calculation = calculateQuoteCost('S925', { 材质: 'S925', 款式: '石位链-项链' }, [])
  await page.route('**/api/**', async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (path === '/api/auth/me') return route.fulfill({ status: state.authOutage ? 503 : state.expired ? 401 : 200,
      json: state.authOutage ? { error: 'auth_not_ready' } : state.expired ? { error: 'unauthenticated' } : { user: state.user } })
    if (path === '/api/auth/acting-role') {
      state.user = { ...state.user, actingRoleCode: request.postDataJSON().roleCode }
      return route.fulfill({ json: { actingRoleCode: state.user.actingRoleCode } })
    }
    if (path.endsWith('/events')) return route.fulfill({ contentType: 'text/event-stream', body: '' })
    if (path === '/api/quotes/recovery-record') {
      if (request.method() === 'PATCH') {
        state.writes++
        if (state.expired) return route.fulfill({ status: 401, json: { error: 'unauthenticated', requestId: 'expired-save-1' } })
        state.savedCustomer = request.postDataJSON().customer
      } else state.loads++
      return route.fulfill({ json: {
        localId: 'recovery-record', feishuRecordId: 'recovery-record', item: '测试项链', sku: 'RECOVERY-1',
        material: 'S925', style: '石位链-项链', customer: state.savedCustomer,
        description: '测试项链说明', status: '报价审核', canEdit: true, image: null, images: [], calculation,
      } })
    }
    if (path.endsWith('/pricing-inputs')) return route.fulfill({ json: {
      calculation, canEdit: true, canEditLinks: true, links: [], showLinks: true, showSilverPrice: true,
      semiFinishedWeight: '', silverPrice: '13', silverPriceSource: 'auto', goldPrice: '', quoteQuantity: '', activeSilverPrice: { price: '13' },
    } })
    if (path.endsWith('/detail-rows')) return route.fulfill({ json: { initialized: true, rows: [], calculation } })
    if (path.endsWith('/actions') && request.postDataJSON()?.action === 'approve') state.approvals++
    return route.fulfill({ json: { records: [], comments: [], active: null, periods: [] } })
  })
  if (options.autoSave) await page.addInitScript(() => localStorage.setItem('aibj.operation-settings.v1', JSON.stringify({ autoSaveDetailEdits: true })))
  await page.goto('/quotes/recovery-record')
  await page.getByLabel('客户名称', { exact: true }).fill('未保存的新客户')
  state.expired = true
  if (options.workflow) {
    await page.getByRole('button', { name: '审核报价', exact: true }).click()
    await page.getByRole('button', { name: '确认通过', exact: true }).click()
  } else if (!options.autoSave) await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.getByRole('dialog', { name: '登录已失效' })).toBeVisible()
  return { state, original }
}

test('preserves the actual quote draft through login recovery and saves only on explicit retry', async ({ page }, testInfo) => {
  const { state } = await fixture(page)
  const loads = state.loads
  await expect(page.getByRole('dialog')).toContainText('未保存内容仍保留在当前页面')
  await expect(page.getByRole('dialog')).toContainText('expired-save-1')
  await page.screenshot({ path: testInfo.outputPath('session-expired.png') })
  state.expired = false
  await page.getByRole('button', { name: '我已登录，重新检查' }).click()
  await expect(page.getByRole('dialog', { name: '登录已失效' })).toHaveCount(0)
  await expect(page.getByLabel('客户名称', { exact: true })).toHaveValue('未保存的新客户')
  expect(state.writes).toBe(1)
  expect(state.approvals).toBe(0)
  expect(state.loads).toBe(loads)
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect.poll(() => state.savedCustomer).toBe('未保存的新客户')
  expect(state.writes).toBe(2)
})

test('blocks another account and changed permissions while keeping the original draft recoverable', async ({ page }) => {
  const { state, original } = await fixture(page)
  state.expired = false
  state.user = { ...original, unionId: 'another-user' }
  await page.getByRole('button', { name: '我已登录，重新检查' }).click()
  await expect(page.getByRole('dialog')).toContainText('当前登录账号与原账号不同')
  state.user = { ...original, roles: [] }
  await page.getByRole('button', { name: '我已登录，重新检查' }).click()
  await expect(page.getByRole('dialog')).toContainText('权限已发生变化')
  expect(state.writes).toBe(1)
  state.user = original
  await page.getByRole('button', { name: '我已登录，重新检查' }).click()
  await expect(page.getByRole('dialog', { name: '登录已失效' })).toHaveCount(0)
  await expect(page.getByLabel('客户名称', { exact: true })).toHaveValue('未保存的新客户')
})

test('login outage and blocked popup leave a visible retry and preserve draft', async ({ page }) => {
  const { state } = await fixture(page)
  state.authOutage = true
  await page.getByRole('button', { name: '我已登录，重新检查' }).click()
  await expect(page.getByRole('dialog')).toContainText('登录服务暂不可用')
  await page.evaluate(() => { window.open = () => null })
  await page.getByRole('button', { name: '重新登录', exact: true }).click()
  await expect(page.getByRole('dialog')).toContainText('登录窗口被浏览器拦截')
  state.authOutage = false
  state.expired = false
  await page.getByRole('button', { name: '我已登录，重新检查' }).click()
  await expect(page.getByLabel('客户名称', { exact: true })).toHaveValue('未保存的新客户')
})

test('recovery completion page explains returning to the original page without loading business data', async ({ page }) => {
  let businessRequests = 0
  await page.route('**/api/**', (route) => { businessRequests++; return route.fulfill({ json: {} }) })
  await page.goto('/auth/recovered')
  await expect(page.getByRole('heading', { name: '登录已完成' })).toBeVisible()
  await expect(page.getByText('请返回原页面，核对登录后继续保存。')).toBeVisible()
  expect(businessRequests).toBe(0)
})

test('independent login window restores the original working identity without remounting the draft', async ({ page, context }) => {
  const { state, original } = await fixture(page, { admin: true })
  const loads = state.loads
  await context.route('**/api/auth/feishu/start?recover=1', async (route) => {
    state.expired = false
    state.user = { ...original, actingRoleCode: null }
    await route.fulfill({ status: 302, headers: { location: '/auth/recovered' } })
  })
  const popupPromise = page.waitForEvent('popup')
  await page.getByRole('button', { name: '重新登录', exact: true }).click()
  const popup = await popupPromise
  await expect(page.getByRole('dialog', { name: '登录已失效' })).toHaveCount(0, { timeout: 12000 })
  await expect.poll(() => popup.isClosed()).toBe(true)
  expect(state.user.actingRoleCode).toBe('quoter')
  expect(state.loads).toBe(loads)
  expect(state.writes).toBe(1)
  await expect(page.getByLabel('客户名称', { exact: true })).toHaveValue('未保存的新客户')
})

test('approval saves first even with timer saving off, and login recovery never replays approval', async ({ page }) => {
  const { state } = await fixture(page, { workflow: true })
  expect(state.writes).toBe(1)
  expect(state.approvals).toBe(0)
  state.expired = false
  await page.getByRole('button', { name: '我已登录，重新检查' }).click()
  await expect(page.getByRole('dialog', { name: '登录已失效' })).toHaveCount(0)
  expect(state.approvals).toBe(0)
  await page.getByRole('button', { name: '审核报价', exact: true }).click()
  await page.getByRole('button', { name: '确认通过', exact: true }).click()
  await expect.poll(() => state.approvals).toBe(1)
  expect(state.savedCustomer).toBe('未保存的新客户')
})

test('timer saving stays paused after login recovery until the user retries', async ({ page }) => {
  const { state } = await fixture(page, { autoSave: true })
  expect(state.writes).toBe(1)
  state.expired = false
  await page.getByRole('button', { name: '我已登录，重新检查' }).click()
  await expect(page.getByRole('dialog', { name: '登录已失效' })).toHaveCount(0)
  // Observe for longer than the 800 ms save timer; recovery must not schedule a replay.
  await page.waitForTimeout(1800)
  expect(state.writes).toBe(1)
  await expect(page.getByLabel('客户名称', { exact: true })).toHaveValue('未保存的新客户')
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect.poll(() => state.savedCustomer).toBe('未保存的新客户')
})

test('recovery controls and diagnostic text fit a normal-size phone screen', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const { state } = await fixture(page)
  const dialog = page.getByRole('dialog', { name: '登录已失效' })
  await expect(dialog.getByRole('button', { name: '重新登录', exact: true })).toBeInViewport()
  await expect(dialog.getByRole('button', { name: '我已登录，重新检查' })).toBeInViewport()
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await page.screenshot({ path: testInfo.outputPath('session-expired-phone.png') })
  state.expired = false
  await dialog.getByRole('button', { name: '我已登录，重新检查' }).click()
  await expect(page.getByLabel('客户名称', { exact: true })).toHaveValue('未保存的新客户')
})
