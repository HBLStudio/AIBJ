import { expect, test, type Page } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'

const screenshots = resolve('.tmp/reference-ui-20261106')
const tables = ['石头表', '链条表']

async function mockReferenceUi(page: Page, canEdit = true) {
  const state = { fail: false, queries: [] as string[], writes: [] as string[] }
  await page.addInitScript(() => {
    window.EventSource = class extends EventTarget {
      constructor() { super(); queueMicrotask(() => this.dispatchEvent(new Event('open'))) }
      close() {}
    } as unknown as typeof EventSource
  })
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url()), path = decodeURIComponent(url.pathname)
    if (route.request().method() !== 'GET') {
      state.writes.push(route.request().method() + ' ' + path)
      return route.fulfill({ status: 503, json: { error: 'unexpected_test_write' } })
    }
    if (path === '/api/auth/me') return route.fulfill({ json: { user: {
      unionId: 'reference-ui-user', name: '界面预览用户',
      roles: [{ code: 'quoter', name: '报价员' }],
      permissions: [{ workspace: 'data', actionKey: 'workspace.access', fieldKey: null, effect: 'allow' }],
    } } })
    if (path === '/api/data/tables') return route.fulfill({ json: { tables: tables.map((category) => ({
      category, idField: category === '石头表' ? '石头ID' : '链条ID', total: 18, pending: 0,
      permissions: { canRead: true, canEdit, canManage: false },
    })) } })
    if (path.endsWith('/views')) return route.fulfill({ json: { views: [] } })
    if (path.startsWith('/api/data/tables/') && path.endsWith('/records')) {
      if (state.fail) return route.fulfill({ status: 503, json: { error: 'service_unavailable' } })
      const category = path.split('/')[4], idField = category === '石头表' ? '石头ID' : '链条ID'
      state.queries.push(url.searchParams.get('search') ?? '')
      return route.fulfill({ json: {
        category, idField, columns: [idField, '材质', '形状', '规格', '石头重量(ct)', '单价'],
        records: Array.from({ length: 18 }, (_, index) => ({
          id: 'reference-' + index, category, businessId: 'ST-' + String(index + 1).padStart(5, '0'),
          sourceVersion: 1, syncStatus: 'synced',
          values: { [idField]: 'ST-' + String(index + 1).padStart(5, '0'), 材质: '莫桑石', 形状: index % 2 ? '圆形' : '长方形', 规格: '1.5 × 3', 石头规格: '1.5 × 3', '石头重量(ct)': '0.003', '单价(CNY)': '0.05' },
          images: [],
        })), filterFields: [], page: 1, pageSize: 200, total: 18, hasMore: false,
      } })
    }
    return route.fulfill({ json: { views: [], records: [], users: [], labels: {}, notifications: [], unreadCount: 0, total: 0 } })
  })
  return state
}

test.beforeAll(async () => { await mkdir(screenshots, { recursive: true }) })
test.beforeEach(async ({ page }, info) => {
  if (info.project.name === 'desktop') await page.setViewportSize({ width: 1440, height: 1000 })
})

test('current table stays identifiable when navigation collapses or switches and create remains reachable', async ({ page }, info) => {
  const state = await mockReferenceUi(page)
  await page.goto('/data')
  await expect(page.getByRole('heading', { name: '石头表', exact: true })).toBeVisible()
  await expect(page.locator('[data-workspace-cell][data-column="石头重量(ct)"]').first()).toHaveText('0.003')
  await page.getByRole('button', { name: '收起参考表列表' }).click()
  await expect(page.getByRole('heading', { name: '石头表', exact: true })).toBeVisible()
  await page.getByRole('button', { name: '展开参考表列表' }).click()
  await page.getByRole('navigation', { name: '参考表', exact: true }).getByRole('button', { name: /^链条表/ }).click()
  await expect(page.getByRole('heading', { name: '链条表', exact: true })).toBeVisible()
  await page.getByRole('navigation', { name: '参考表', exact: true }).getByRole('button', { name: /^石头表/ }).click()
  await expect(page.getByRole('heading', { name: '石头表', exact: true })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.screenshot({ path: resolve(screenshots, 'data-' + info.project.name + '.png') })
  await page.getByRole('button', { name: '新增', exact: true }).click()
  await expect(page.getByRole('dialog', { name: /新增/ })).toBeVisible()
  await page.keyboard.press('Escape')
  expect(state.writes).toEqual([])
})

test('readers see the current table and read-only status while search and retry remain usable', async ({ page }, info) => {
  const state = await mockReferenceUi(page, false)
  await page.goto('/data')
  const header = page.getByRole('region', { name: '当前数据表', exact: true })
  await expect(header.getByRole('heading', { name: '石头表' })).toBeVisible()
  await expect(header.getByText('只读', { exact: true })).toBeVisible()
  await expect(header.getByRole('button', { name: '新增', exact: true })).toBeDisabled()
  await page.getByRole('textbox', { name: '搜索', exact: true }).fill('莫桑石')
  await expect.poll(() => state.queries).toContain('莫桑石')
  state.fail = true
  await page.getByRole('textbox', { name: '搜索', exact: true }).fill('失败查询')
  await expect(page.getByRole('button', { name: '重新加载列表' })).toBeVisible()
  state.fail = false
  await page.getByRole('button', { name: '重新加载列表' }).click()
  await expect(page.getByRole('button', { name: '重新加载列表' })).toHaveCount(0)
  await page.screenshot({ path: resolve(screenshots, 'data-reader-' + info.project.name + '.png') })
  expect(state.writes).toEqual([])
})

test('settings keep their scope and keyboard changes survive reload', async ({ page }, info) => {
  const state = await mockReferenceUi(page)
  await page.goto('/settings')
  await expect(page.getByRole('heading', { name: '操作设置', exact: true })).toBeVisible()
  await expect(page.getByText('仅适用于新建报价。', { exact: false })).toBeVisible()
  const toggle = page.getByRole('checkbox', { name: '新标签页打开记录', exact: true })
  await expect(toggle).toBeChecked()
  await toggle.focus()
  await page.keyboard.press('Space')
  await expect(toggle).not.toBeChecked()
  await page.reload()
  await expect(toggle).not.toBeChecked()
  await page.screenshot({ path: resolve(screenshots, 'settings-' + info.project.name + '.png') })
  expect(state.writes).toEqual([])
})

test('settings stay readable and switches remain usable on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const state = await mockReferenceUi(page)
  await page.goto('/settings')
  await expect(page.getByRole('checkbox')).toHaveCount(5)
  await page.getByRole('checkbox', { name: '详情自动保存', exact: true }).check()
  await expect(page.getByRole('checkbox', { name: '详情自动保存', exact: true })).toBeChecked()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.screenshot({ path: resolve(screenshots, 'settings-phone.png'), fullPage: true })
  expect(state.writes).toEqual([])
})

test('a delayed scroll event keeps a newly opened editor while a new scroll finishes editing', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 800 })
  const state = await mockReferenceUi(page)
  await page.goto('/data')
  const grid = page.locator('[data-workspace-grid]')
  const cell = page.locator('[data-record-id="reference-0"][data-column="石头重量(ct)"]')
  await expect(cell).toHaveText('0.003')
  await grid.evaluate(async (element) => {
    element.scrollLeft = element.scrollWidth
    await new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())))
  })
  await cell.getByRole('button', { name: '编辑石头重量(ct)', exact: true }).press('Enter')
  const editor = page.getByRole('textbox', { name: '编辑石头重量(ct)', exact: true })
  await expect(editor).toHaveValue('0.003')
  await grid.dispatchEvent('scroll')
  await expect(editor).toHaveValue('0.003')
  await grid.evaluate((element) => { element.scrollLeft = 0 })
  await expect(editor).toHaveCount(0)
  expect(state.writes).toEqual([])
})

test('keyboard editing reveals each next field across the horizontal table boundary', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 800 })
  const state = await mockReferenceUi(page)
  await page.goto('/data')
  await page.getByRole('button', { name: '编辑材质', exact: true }).first().press('Enter')
  const columns = ['材质', '形状', '石头规格', '石头重量(ct)', '单价(CNY)']
  for (const [index, column] of columns.entries()) {
    const editor = page.getByRole('textbox', { name: `编辑${column}`, exact: true })
    await expect(editor).toBeInViewport({ ratio: 0.9 })
    if (index < columns.length - 1) await editor.press('Tab')
  }
  await page.keyboard.press('Escape')
  expect(state.writes).toEqual([])
})
