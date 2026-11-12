import { expect, test } from '@playwright/test'
import { edit, fixture, saveChanges } from './production-table-fixture'
import { closeHeaderInbox, openHeaderInbox } from './headerInbox'

test.setTimeout(90_000)

test('older unread notifications, pagination retry and record search work independently of the latest thirty', async ({ page }, testInfo) => {
  await fixture(page, 'sales', false, false, ['sku', 'recordId'])
  const records = Array.from({ length: 65 }, (_, i) => ({ id: `notice-${i}`, type: 'production.submit_cad',
    title: `CAD 待确认 ${i + 1}`, body: '跟单已提交 CAD 图。\n下一步：请查看图纸并确认。',
    businessId: `SC20261112${String(i + 1).padStart(4, '0')}`, actionUrl: null,
    readAt: i < 35 ? '2026-11-12T01:00:00Z' : null, createdAt: '2026-11-12T01:00:00Z',
    fields: [{ label: '业务 SKU', value: 'BUSINESS-产品款号-0' }, { label: '订单类型', value: '大货' }, { label: '操作人', value: '测试跟单员' }],
  }))
  let failMore = 3 // Exhaust the client's two automatic read retries before the manual retry.
  await page.route('**/api/notifications?*', async route => {
    const url = new URL(route.request().url())
    if (url.searchParams.has('cursor') && failMore > 0) { failMore--; return route.fulfill({ status: 503, json: { error: 'service_unavailable' } }) }
    const filtered = records.filter(item => (url.searchParams.get('unread') !== 'true' || !item.readAt)
      && (!url.searchParams.get('query') || item.businessId.includes(url.searchParams.get('query')!)))
    const offset = Number(url.searchParams.get('cursor') ?? 0)
    return route.fulfill({ json: { notifications: filtered.slice(offset, offset + 30), unreadCount: records.filter(item => !item.readAt).length,
      nextCursor: filtered.length > offset + 30 ? String(offset + 30) : null } })
  })
  await page.route('**/api/notifications/read-all', async route => {
    records.forEach(item => { item.readAt = '2026-11-12T01:00:00Z' })
    return route.fulfill({ json: { updatedCount: 29 } })
  })
  await page.evaluate(() => window.dispatchEvent(new Event('aibj:notifications-changed')))
  const dialog = await openHeaderInbox(page)
  await expect(dialog.locator('article')).toHaveCount(30)
  await dialog.getByRole('button', { name: '加载更多', exact: true }).click()
  await expect(dialog.getByRole('alert')).toBeVisible()
  await expect(dialog.locator('article')).toHaveCount(30)
  await dialog.getByRole('button', { name: '重试加载更多' }).click()
  await expect(dialog.locator('article')).toHaveCount(60)
  await dialog.getByRole('button', { name: '加载更多', exact: true }).click()
  await expect(dialog.locator('article')).toHaveCount(65)
  // Refresh the loaded range, including older notifications read on another client.
  records[64].readAt = '2026-11-12T01:00:00Z'
  await page.evaluate(() => window.dispatchEvent(new Event('aibj:notifications-changed')))
  await expect(dialog.locator('article')).toHaveCount(65)
  await dialog.getByRole('tab', { name: '未读', exact: true }).click()
  await expect(dialog.locator('article')).toHaveCount(29)
  await expect(dialog.getByRole('heading', { name: 'CAD 待确认 36', exact: true })).toBeVisible()
  await dialog.getByRole('searchbox', { name: '搜索通知' }).fill('SC202611120064')
  await expect(dialog.locator('article')).toHaveCount(1)
  await expect(dialog.locator('article')).toContainText('SC202611120064')
  await expect(dialog.locator('article')).toContainText('业务 SKU：BUSINESS-产品款号-0')
  await dialog.screenshot({ path: `.tmp/production-notification-search-20261112/inbox-${testInfo.project.name}.png` })
  await dialog.getByRole('searchbox', { name: '搜索通知' }).fill('NOT-FOUND')
  await expect(dialog.getByText('没有匹配的通知')).toBeVisible()
  await dialog.getByRole('searchbox', { name: '搜索通知' }).fill('')
  await expect(dialog.locator('article')).toHaveCount(29)
  await dialog.getByRole('button', { name: '全部已读', exact: true }).click()
  await expect(dialog.getByText('没有未读通知', { exact: true })).toBeVisible()
})

test('a production inbox notification applies search while already on the production list', async ({ page }) => {
  const f = await fixture(page, 'sales', false, false, ['sku', 'recordId'])
  const record = f.records[0]
  let read = false
  await page.route(/\/api\/notifications(?:[/?]|$)/, async route => {
    if (route.request().method() === 'POST') { read = true; return route.fulfill({ status: 204 }) }
    return route.fulfill({ json: { notifications: [{ id: 'notice-cad', type: 'production.submit_cad', title: 'CAD 图待确认',
      body: '请确认 CAD。', businessId: record.businessId, actionUrl: `/production-orders?query=${record.businessId}&status=all&category=&page=1`,
      readAt: read ? '2026-11-12T01:00:00Z' : null, createdAt: '2026-11-12T01:00:00Z' }], unreadCount: read ? 0 : 1 } })
  })
  await page.route('**/api/production-workspace?*', async route => {
    const query = new URL(route.request().url()).searchParams.get('query')
    await route.fulfill({ json: { records: query === record.businessId ? [record] : f.records, total: query ? 1 : 6,
      permissions: f.permissions, summary: { all: 6 }, page: 1, pageSize: 10 } })
  })
  await page.evaluate(() => window.dispatchEvent(new Event('aibj:notifications-changed')))
  const dialog = await openHeaderInbox(page)
  await dialog.getByRole('button', { name: /CAD 图待确认/ }).click()
  await expect(dialog).not.toBeVisible()
  await expect(page.getByRole('textbox', { name: '搜索', exact: true })).toHaveValue(record.businessId)
  await expect(page.locator('tbody tr')).toHaveCount(1)
  expect(read).toBe(true)
  expect(f.writes).toHaveLength(0)
})

test('notification navigation protects unsaved edits and explains an unavailable record', async ({ page }) => {
  const f = await fixture(page, 'sales', false, false, ['sku', 'businessSku', 'recordId'])
  await page.route(/\/api\/notifications(?:[/?]|$)/, async route => {
    if (route.request().method() === 'POST') return route.fulfill({ status: 204 })
    return route.fulfill({ json: { notifications: [{ id: 'notice-missing', type: 'production.submit_cad', title: '待确认的另一张生产单',
      body: '请处理', actionUrl: '/production-orders?query=SC202611129999&status=all&category=&page=1',
      readAt: null, createdAt: '2026-11-12T01:00:00Z' }], unreadCount: 1 } })
  })
  await page.route('**/api/production-workspace?*', async route => {
    const filtered = new URL(route.request().url()).searchParams.get('query')
    return route.fulfill({ json: { records: filtered ? [] : f.records, total: filtered ? 0 : 6, permissions: f.permissions,
      summary: { all: 6 }, page: 1, pageSize: 10 } })
  })
  const input = await edit(page, 'businessSku')
  await input.fill('未保存的业务款号')
  await input.press('Enter')
  await page.evaluate(() => window.dispatchEvent(new Event('aibj:notifications-changed')))
  let dialog = await openHeaderInbox(page)
  await dialog.getByRole('button', { name: /待确认的另一张生产单/ }).click()
  const warning = page.getByRole('dialog', { name: '有未保存的修改' })
  await expect(warning).toBeVisible()
  await warning.getByRole('button', { name: '继续编辑' }).click()
  await closeHeaderInbox(page)
  await expect(page.getByText('未保存的业务款号', { exact: true })).toBeVisible()
  expect(f.writes).toHaveLength(0)
  await saveChanges(page)
  dialog = await openHeaderInbox(page)
  await dialog.getByRole('button', { name: /待确认的另一张生产单/ }).click()
  await expect(page.getByText('当前身份下未找到生产单「SC202611129999」。', { exact: false })).toBeVisible()
  expect(f.writes).toHaveLength(1)
})
