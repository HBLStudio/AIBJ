import { expect, test, type Page } from '@playwright/test'
import { dismissProductionIntro } from './production-first-visit'
import { makePng } from '../shared/test-image-bytes'

async function openGrid(page: Page) {
  await page.route('**/api/auth/me', (route) => route.fulfill({ json: { user: {
    unionId: 'bead-sales', name: '串珠款测试业务员', grayEnabled: true, roles: [{ code: 'sales', name: '业务员' }],
  } } }))
  await page.route('**/api/production-orders/handlers', (route) => route.fulfill({ json: { users: [{ unionId: 'bead-follower', name: '串珠款测试跟单员' }] } }))
  await page.route('**/api/production-workspace**', (route) => route.fulfill({ json: {
    view: 'all', page: 1, pageSize: 10, total: 0, records: [], summary: { all: 0, done: 0, void: 0 },
    categories: { bulk: 0, sample_order: 0, bead: 0, manual: 0, system: 0 },
    permissions: { createManual: true, editSalesFields: true, editFollowerFields: false, actions: [] },
  } }))
  await page.route('**/api/production-workspace/public-columns', (route) => route.fulfill({ json: { columns: null } }))
  await page.route('**/api/production-workspace/personal-views', (route) => route.fulfill({ json: { views: [], maxViews: 20 } }))
  await page.goto('/production-orders')
  await dismissProductionIntro(page)
  await page.getByRole('button', { name: '新建生产单', exact: true }).click()
  return page.getByRole('dialog', { name: '新建生产单', exact: true })
}

async function choose(page: Page, field: string, value: string) {
  await page.getByRole('combobox', { name: `第1行${field}`, exact: true }).click()
  const option = field === '跟单员' ? page.getByRole('option').filter({ hasText: value }) : page.getByRole('option', { name: value, exact: true })
  await expect(option).toBeInViewport()
  await option.click()
}

test('bead choice is visible, skips workflow controls, and resets requirements when switching back', async ({ page }, testInfo) => {
  const dialog = await openGrid(page)
  const type = dialog.getByRole('combobox', { name: '第1行订单类型', exact: true })
  await type.click()
  await expect(page.getByRole('option', { name: '串珠款', exact: true })).toBeInViewport()
  await page.screenshot({ path: testInfo.outputPath('bead-order-menu.png'), fullPage: true })
  await page.keyboard.press('Escape')
  await expect(type).toBeFocused()
  await type.press('Enter')
  await type.press('End')
  await type.press('Enter')
  await expect(type).toHaveAttribute('data-value', '串珠款')
  const cad = dialog.getByRole('combobox', { name: '第1行需确认CAD图', exact: true })
  const images = dialog.getByRole('combobox', { name: '第1行需产品影像', exact: true })
  await expect(cad).toHaveText('不适用')
  await expect(images).toHaveText('不适用')
  await expect(cad).toBeDisabled()
  await expect(images).toBeDisabled()
  await expect(dialog.getByLabel('第1行需要确认版种', { exact: true })).toHaveAttribute('aria-disabled', 'true')
  await page.screenshot({ path: testInfo.outputPath('bead-order-choice.png'), fullPage: true })
  await choose(page, '订单类型', '大货')
  await expect(cad).toBeEnabled()
  await expect(cad).toHaveAttribute('data-value', '')
  await expect(images).toHaveAttribute('data-value', '')
  await choose(page, '需产品影像', '是')
  await expect(images).toHaveAttribute('data-value', '是')
  await choose(page, '需产品影像', '否')
  await expect(images).toHaveAttribute('data-value', '否')
  await expect(dialog.getByRole('combobox', { name: '第1行需确认版种', exact: true })).toHaveAttribute('data-value', '')
  await choose(page, '订单类型', '样品')
  await expect(cad).toBeEnabled()
  await expect(dialog.getByLabel('第1行需要确认版种', { exact: true })).toHaveAttribute('aria-disabled', 'true')
})

for (const assigned of [false, true]) {
  test(`bead creation submits with ${assigned ? 'a selected follower' : 'no follower'} and retains the draft for retry`, async ({ page }) => {
    const dialog = await openGrid(page)
    const posts: Array<{ payload: Record<string, unknown>; key: string }> = []
    await page.route('**/api/production-workspace', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback()
      const body = route.request().postDataBuffer()!.toString('utf8')
      posts.push({ payload: JSON.parse(body.match(/name="payload"\r\n\r\n([^\r\n]+)/)![1]), key: route.request().headers()['idempotency-key'] })
      return route.fulfill(posts.length === 1
        ? { status: 400, json: { error: 'production_order_upload_invalid' } }
        : { status: 201, json: { orderId: 'bead-created' } })
    })
    await choose(page, '订单类型', '串珠款')
    await choose(page, '款式', '戒指')
    await choose(page, '材质', 'S925')
    await choose(page, '紧急程度', '正常交期')
    if (assigned) await choose(page, '跟单员', '串珠款测试跟单员')
    await dialog.getByLabel('第1行业务生产要求', { exact: true }).fill('按图串珠')
    await dialog.getByLabel('第1行下单数量', { exact: true }).fill('2')
    await dialog.getByLabel('第1行添加产品图', { exact: true }).setInputFiles({ name: 'bead.png', mimeType: 'image/png', buffer: makePng(32, 32) })
    await dialog.getByRole('button', { name: '提交生产单', exact: true }).click()
    await expect(dialog.getByRole('alert')).toBeVisible()
    expect(posts).toHaveLength(1)
    expect(posts[0].payload).toMatchObject({ orderType: '串珠款', needsCadConfirmation: false, needsProductImages: false, needsMold: false, handlerId: assigned ? 'bead-follower' : '', orderQuantity: '2' })
    await expect(dialog.getByRole('combobox', { name: '第1行订单类型', exact: true })).toHaveAttribute('data-value', '串珠款')
    await dialog.getByRole('button', { name: '提交生产单', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    expect(posts).toHaveLength(2)
    expect(posts[1]).toEqual(posts[0])
  })
}
