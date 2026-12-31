import { expect, test } from '@playwright/test'
import { fixture } from './production-table-fixture'

test.use({ viewport: { width: 320, height: 560 }, hasTouch: true, isMobile: true })

test('生产单行右键菜单在 320 触屏直达分类，并只办理跨页未勾选的当前单据', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'The test sets its own touch viewport')
  await page.addInitScript(() => localStorage.setItem('aibj.operation-settings.v1', JSON.stringify({ workspaceActionMode: 'context-menu' })))
  const { records } = await fixture(page, 'sales', false, false, undefined, 'skip', false)
  const unrelated = records[0]!
  const target = records[2]!
  const sku = 'GSE2711-14K-' + '特殊规格及不同配件组合要求'.repeat(7)
  Object.assign(target, { sku, businessSku: sku, actions: ['confirm_order'], handler: { unionId: 'follower', name: '测试跟单员' } })
  const writes: Array<{ id: string; body: Record<string, unknown> }> = []

  await page.route('**/api/production-workspace/**', async route => {
    const pathname = new URL(route.request().url()).pathname
    if (pathname === '/api/production-workspace') return route.fallback()
    const id = pathname.split('/')[3]
    const record = records.find(item => item.id === id)
    if (!record) return route.fallback()
    if (route.request().method() === 'GET') return route.fulfill({ json: {
      ...record, actions: ['confirm_order'], payload: { needsCadConfirmation: false, needsProductImages: false, needsMold: false, orderQuantity: record.orderQuantity },
      canEditSalesFields: true, canEditFollowerFields: false, finalConfirmationImages: [], productImages: [], sampleImages: [], moldImages: [],
    } })
    if (route.request().method() === 'POST' && pathname.endsWith('/actions')) {
      writes.push({ id, body: route.request().postDataJSON() as Record<string, unknown> })
      Object.assign(record, { status: '待确认供应商', actions: [] })
      return route.fulfill({ json: { ok: true } })
    }
    return route.fallback()
  })
  await page.route(url => url.pathname === '/api/production-workspace', route => {
    const currentPage = Number(new URL(route.request().url()).searchParams.get('page') || '1')
    return route.fulfill({ json: {
      view: 'all', page: currentPage, pageSize: 10, total: 11,
      permissions: { createManual: false, editSalesFields: true, editFollowerFields: false, canSeeSupplier: false, actions: ['confirm_order'] },
      summary: { all: 11, todo: 11, assign: 11 }, records: [currentPage === 2 ? target : unrelated],
    } })
  })
  await page.reload()
  expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true)

  const checked = page.getByRole('checkbox', { name: '选择生产单 ' + unrelated.businessId, exact: true })
  await checked.tap()
  await expect(checked).toBeChecked()
  const pageNumber = page.getByRole('textbox', { name: '页码', exact: true })
  await pageNumber.fill('2')
  await pageNumber.press('Enter')
  const row = page.getByRole('button', { name: '单据操作 ' + target.businessId, exact: true })
  await expect(row).toBeVisible()
  await row.tap()

  const current = page.getByRole('menu', { name: '单据操作', exact: true })
  await expect(current).toBeInViewport({ ratio: 1 })
  const heading = current.locator('.workspace-menu-heading-value')
  await expect(heading).toHaveText(target.businessId + ' · ' + sku)
  const headingBounds = await heading.evaluate(element => ({
    height: element.clientHeight,
    lineHeight: Number.parseFloat(getComputedStyle(element).lineHeight),
    width: element.clientWidth,
    scrollWidth: element.scrollWidth,
  }))
  expect(headingBounds.height).toBeGreaterThan(headingBounds.lineHeight * 2)
  expect(headingBounds.scrollWidth).toBeLessThanOrEqual(headingBounds.width + 1)
  for (const label of ['指派跟单', '历史记录', '单据关系', '提交', '导出']) {
    await expect(current.getByRole('menuitem', { name: label, exact: true })).toBeVisible()
  }
  await expect(current.getByRole('menuitem', { name: /查看详情/ })).toHaveCount(0)
  await page.screenshot({ path: info.outputPath('production-row-menu-touch-320.png'), animations: 'disabled' })

  const submitCategory = current.getByRole('menuitem', { name: '提交', exact: true })
  await submitCategory.tap()
  const submitMenu = page.getByRole('menu', { name: '提交', exact: true })
  await expect(submitMenu).toBeInViewport({ ratio: 1 })
  await expect(submitMenu).toHaveAttribute('data-workspace-submenu-layout', 'stacked')
  const submitCurrentStep = submitMenu.getByRole('menuitem', { name: '按当前环节提交本单', exact: true })
  await expect(submitCurrentStep).toBeVisible()
  expect((await submitCurrentStep.boundingBox())!.height).toBeGreaterThanOrEqual(40)
  await page.screenshot({ path: info.outputPath('production-row-submit-touch-320.png'), animations: 'disabled' })
  await submitMenu.getByRole('menuitem', { name: '返回操作分类', exact: true }).tap()
  await expect(submitMenu).toHaveCount(0)
  await expect(submitCategory).toBeFocused()
  await submitCategory.tap()
  await expect(submitMenu).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(submitMenu).toHaveCount(0)
  await expect(submitCategory).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(row).toBeFocused()
  expect(writes).toHaveLength(0)

  await row.tap()
  await submitCategory.tap()
  await submitCurrentStep.tap()
  await expect(page.getByRole('menu', { name: '列表操作', exact: true })).toHaveCount(0)
  const dialog = page.getByRole('dialog', { name: '按当前环节提交本单', exact: true })
  await expect(dialog).toContainText('仅处理当前单据')
  await expect(dialog).toContainText(target.businessId)
  await expect(dialog.getByText(unrelated.businessId)).toHaveCount(0)
  await dialog.getByRole('button', { name: '确认按当前环节提交生产单', exact: true }).tap()
  const updatedStatus = page.locator(`[data-production-record="${target.id}"] [data-production-field="status"]`)
  await expect(updatedStatus).toContainText('跟单确认供应商')
  await expect(dialog).toContainText('已成功 1 条')
  expect(writes).toHaveLength(1)
  expect(writes[0]).toMatchObject({ id: target.id, body: { action: 'confirm_order' } })
  await page.getByRole('button', { name: '完成', exact: true }).tap()
  await pageNumber.fill('1')
  await pageNumber.press('Enter')
  await expect(checked).toBeChecked()
})
