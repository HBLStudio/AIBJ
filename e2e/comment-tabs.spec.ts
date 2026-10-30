import { expect, test, type Page } from '@playwright/test'
import { calculateQuoteCost } from '../shared/quote-calculation'
import { fixture } from './production-table-fixture'

const human = { id: 'human-1', authorName: '测试业务员', authorUnionId: 'tabs-union', body: '人工评论内容', commentType: 'general', createdAt: '2026-10-30T09:00:00Z', attachments: [], mentions: [] }
const notification = { ...human, id: 'notification-1', authorName: '系统', authorUnionId: 'system', body: '报价同步自动重试中', commentType: 'private', sourceKey: 'notification:notice-1' }
const approval = { ...human, id: 'approval-1', body: '退回原因：尺寸不符', approvalAction: 'return', approvalLabel: '退回' }

async function quoteFixture(page: Page, comments = [human, notification, approval], failFirst = false) {
  const calculation = calculateQuoteCost('S925', { 材质: 'S925', 款式: '戒指' }, [])
  let reads = 0
  let failComments = failFirst
  await page.route('**/api/**', (route) => route.fulfill({ json: {} }))
  await page.route('**/api/auth/me', (route) => route.fulfill({ json: { user: { unionId: 'tabs-union', name: '测试业务员', roles: [{ code: 'sales', name: '业务员' }] } } }))
  await page.route('**/api/quotes/events', (route) => route.fulfill({ contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes/tab-local', (route) => route.fulfill({ json: {
    feishuRecordId: 'tab-quote', localId: 'tab-local', item: '页签测试戒指', material: 'S925', style: '戒指',
    customer: '测试客户', status: '业务确认', amount: '', image: null, images: [], submittedAt: '', description: '评论页签测试',
    salesperson: '测试业务员', salespersonUnionId: 'tabs-union', recognitionResult: null, canEdit: true, calculation,
  } }))
  await page.route('**/api/quotes/tab-quote/detail-rows', (route) => route.fulfill({ json: { initialized: true, rows: [] } }))
  await page.route('**/api/quotes/tab-quote/pricing-inputs**', (route) => route.fulfill({ json: {
    semiFinishedWeight: '', silverPrice: '', silverPriceSource: 'auto', goldPrice: '', quoteQuantity: '', links: [], activeSilverPrice: null,
    calculation, canEdit: true, canEditLinks: false, canEditGoldPrice: false, showLinks: false, showSemiFinishedWeight: true, showSilverPrice: true, showGoldPrice: false, canManageSilverPrice: false,
  } }))
  await page.route('**/api/quotes/tab-quote/operation-records', (route) => route.fulfill({ json: { records: [] } }))
  await page.route('**/api/quotes/*/comments', (route) => {
    reads += 1
    if (failComments) return route.fulfill({ status: 503, json: { error: 'service_unavailable' } })
    return route.fulfill({ json: { comments } })
  })
  await page.goto('/quotes/tab-local')
  const panel = page.getByRole('complementary', { name: '评论区', exact: true })
  await expect(panel.getByRole('tab', { name: '评论', exact: true })).toHaveAttribute('aria-selected', 'true')
  return { panel, reads: () => reads, recover: () => { failComments = false } }
}

test('comment tabs default to human comments, isolate notifications, and preserve text, type and image drafts', async ({ page }, testInfo) => {
  const { panel, reads } = await quoteFixture(page)
  await expect(panel.getByText(human.body)).toBeVisible()
  await expect(panel.getByText(approval.body)).toBeVisible()
  await expect(panel.getByText(notification.body)).toHaveCount(0)
  const editor = panel.getByRole('textbox')
  await editor.fill('未发送的评论草稿')
  await panel.getByRole('button', { name: '评论类型' }).click()
  await page.getByRole('option', { name: '私密评论' }).click()
  await panel.locator('input[type=file]').setInputFiles({ name: 'draft.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jWZkAAAAASUVORK5CYII=', 'base64') })
  await expect(panel.getByRole('button', { name: '移除draft.png', exact: true })).toBeVisible()
  const loadedReads = reads()
  await panel.getByRole('tab', { name: '系统通知', exact: true }).click()
  await expect(panel.getByRole('tabpanel', { name: '系统通知', exact: true })).toBeVisible()
  await expect(panel.getByText(notification.body)).toBeVisible()
  await expect(panel.getByText(human.body)).toHaveCount(0)
  await expect(panel.getByText(approval.body)).toHaveCount(0)
  await expect(panel.getByRole('textbox')).toHaveCount(0)
  await expect(panel.getByRole('button', { name: '发送评论' })).toHaveCount(0)
  await page.screenshot({ path: testInfo.outputPath('notification-tab.png') })
  await panel.getByRole('tab', { name: '评论', exact: true }).click()
  await expect(editor).toHaveText('未发送的评论草稿')
  await expect(panel.getByRole('button', { name: '评论类型' })).toContainText('私密评论')
  await expect(panel.getByRole('button', { name: '移除draft.png', exact: true })).toBeVisible()
  expect(reads()).toBe(loadedReads)
  await page.screenshot({ path: testInfo.outputPath('comment-tab.png') })
})

test('comment tabs show independent empty states and support keyboard switching', async ({ page }) => {
  const { panel } = await quoteFixture(page, [notification])
  await expect(panel.getByText('暂无评论', { exact: true })).toBeVisible()
  const commentsTab = panel.getByRole('tab', { name: '评论', exact: true })
  const systemTab = panel.getByRole('tab', { name: '系统通知', exact: true })
  await commentsTab.focus()
  await page.keyboard.press('ArrowRight')
  await expect(systemTab).toBeFocused()
  await expect(systemTab).toHaveAttribute('aria-selected', 'true')
  await expect(panel.getByText(notification.body)).toBeVisible()
  await page.keyboard.press('Home')
  await expect(commentsTab).toBeFocused()
  await expect(panel.getByText('暂无评论', { exact: true })).toBeVisible()
  await page.reload()
  await expect(commentsTab).toHaveAttribute('aria-selected', 'true')
})

test('an empty system notification tab stays available beside existing comments', async ({ page }) => {
  const { panel } = await quoteFixture(page, [human])
  await expect(panel.getByText(human.body)).toBeVisible()
  await panel.getByRole('tab', { name: '系统通知', exact: true }).click()
  await expect(panel.getByText('暂无系统通知', { exact: true })).toBeVisible()
  await panel.getByRole('tab', { name: '评论', exact: true }).click()
  await expect(panel.getByText(human.body)).toBeVisible()
})

test('comment loading failures remain retryable from the system notification tab', async ({ page }) => {
  const { panel, recover } = await quoteFixture(page, [human, notification], true)
  await expect(panel.getByRole('button', { name: '重试加载' })).toBeVisible()
  await panel.getByRole('tab', { name: '系统通知', exact: true }).click()
  await expect(panel.getByText('暂无系统通知', { exact: true })).toHaveCount(0)
  recover()
  await panel.getByRole('button', { name: '重试加载' }).click()
  await expect(panel.getByText(notification.body)).toBeVisible()
  await expect(panel.getByRole('button', { name: '重试加载' })).toHaveCount(0)
  await expect(panel.getByText(human.body)).toHaveCount(0)
})

test('compact production comment tabs keep remarks with comments and reset when selecting another record', async ({ page }) => {
  await fixture(page)
  await page.route('**/api/production-workspace/*/comments', (route) => route.fulfill({ json: { comments: [human, notification] } }))
  const rows = page.locator('.production-workspace-table tbody tr')
  await rows.nth(0).locator('td').nth(1).click({ position: { x: 5, y: 5 } })
  const panel = page.getByRole('complementary', { name: '生产单评论区' })
  await expect(panel.getByRole('tab', { name: '评论', exact: true })).toHaveAttribute('aria-selected', 'true')
  await expect(panel.getByText(human.body)).toBeVisible()
  await panel.getByRole('tab', { name: '系统通知', exact: true }).click()
  await expect(panel.getByText(notification.body)).toBeVisible()
  await expect(panel.getByRole('region', { name: '生产单备注' })).toHaveCount(0)
  await expect(panel.getByRole('textbox')).toHaveCount(0)
  await rows.nth(1).locator('td').nth(1).click({ position: { x: 5, y: 5 } })
  await expect(panel.getByRole('tab', { name: '评论', exact: true })).toHaveAttribute('aria-selected', 'true')
  await expect(panel.getByText(human.body)).toBeVisible()
  await expect(panel.getByText(notification.body)).toHaveCount(0)
})
