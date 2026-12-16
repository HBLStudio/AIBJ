import { expect, test, type Page } from '@playwright/test'
import { mockUiWorkspaces, uiAuditUser } from './ui-workspace-fixtures'

async function openProduction(page: Page) {
  const state = await mockUiWorkspaces(page, '/api/production-workspace')
  const records = Array.from({ length: 10 }, (_, index) => ({
    id: `peek-${index}`, businessId: `SC00${index}`, sku: `SKU-${index}`, businessSku: `SKU-${index}`,
    mabangOrder: '0123456789012345678', orderType: '样品', sourceType: 'manual', productionRequirements: `核对工艺${index}`,
    workflowStatus: '待确认CAD', status: '待确认CAD', urgency: '普通', salesperson: { unionId: uiAuditUser.unionId, name: uiAuditUser.name },
    canEditSalesFields: true, actions: [], payload: { orderQuantity: '20' }, sampleImages: [], moldImages: [], finalConfirmationImages: [],
    cadImages: index === 0 ? [1, 2].map(number => ({ url: `/api/mock-images/cad-${number}.svg`, name: `CAD图${number}.svg`, contentType: 'image/svg+xml', fileToken: `cad-${number}` })) : [],
    productImages: [{ url: '/api/mock-images/peek.svg', name: '产品图.svg', contentType: 'image/svg+xml', fileToken: 'peek' }],
  }))
  await page.route('**/api/mock-images/*.svg', route => route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="90" height="90"><circle cx="20" cy="20" r="12"/></svg>' }))
  await page.route('**/api/production-workspace?*', route => route.fulfill({ json: {
    records, total: records.length, page: 1, pageSize: 10, view: 'all', summary: { all: records.length },
    permissions: { createManual: true, editSalesFields: true, canSeeSupplier: true, actions: [] },
  } }))
  await page.route(/\/api\/production-workspace\/peek-\d+$/, route => route.request().method() === 'GET'
    ? route.fulfill({ json: records.find(record => route.request().url().endsWith('/' + record.id)) })
    : route.fallback())
  await page.goto('/production-orders')
  await expect(page.locator('[data-production-record]')).toHaveCount(records.length, { timeout: 15_000 })
  return state
}

test('生产图与CAD图独立切换，放大逐层关闭，下一单不复用前一单图片', async ({ page }) => {
  const state = await openProduction(page)
  await page.getByRole('button', { name: '查看生产单详情 SC000', exact: true }).click()
  const modal = page.locator('[data-document-detail-dialog]')
  await modal.getByRole('button', { name: '最大化详情窗口' }).click()
  await expect.poll(() => modal.evaluate(node => node.getBoundingClientRect().width)).toBe(page.viewportSize()!.width)
  const compare = modal.getByRole('button', { name: '图片对比', exact: true })
  await compare.click()
  const dialog = page.getByRole('dialog', { name: '产品图与CAD图对比' })
  const product = dialog.getByRole('region', { name: '产品图预览' })
  const drawing = dialog.getByRole('region', { name: 'CAD图预览' })
  await expect(product.getByRole('img')).toHaveAttribute('alt', '产品图.svg')
  await drawing.getByRole('button', { name: '下一项CAD图' }).click()
  await expect(product.getByRole('img')).toHaveAttribute('alt', '产品图.svg')
  await drawing.getByRole('button', { name: '放大查看 CAD图2.svg' }).click()
  await expect(page.getByRole('button', { name: '重置缩放' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeVisible()
  await expect(drawing.getByRole('img')).toHaveAttribute('alt', 'CAD图2.svg')
  await page.keyboard.press('Escape')
  await expect(compare).toBeFocused()
  await modal.getByRole('button', { name: '下一单' }).click()
  await expect(modal.getByRole('heading', { name: 'SC001' })).toBeVisible()
  await expect(modal.getByText('SKU-1', { exact: true }).first()).toBeVisible()
  await expect(compare).toHaveCount(0)
  await modal.getByRole('button', { name: '还原详情窗口' }).click()
  await expect(modal.getByRole('button', { name: '最大化详情窗口' })).toBeVisible()
  expect(state.writes.filter(write => write !== 'PUT /api/production-workspace/public-columns')).toEqual([])
})

test('本页切单不改变勾选和横向位置，关闭后定位最后查看的生产单', async ({ page }) => {
  const state = await openProduction(page)
  const row = (index: number) => page.locator(`[data-production-record="peek-${index}"]`)
  const scroller = page.locator('.production-workspace-table').locator('..')
  await row(1).getByRole('checkbox').first().check()
  const left = await scroller.evaluate(node => { node.scrollLeft = 246; return node.scrollLeft })
  await row(0).getByRole('button', { name: /^查看生产单详情/ }).click()
  const modal = page.locator('[data-document-detail-dialog]')
  await expect(modal.getByRole('button', { name: '上一单' })).toBeDisabled()
  await expect(modal.getByText('本页 1 / 10')).toBeVisible()
  await expect(modal.locator('textarea').first()).toBeVisible()
  const requirements = modal.locator('textarea').filter({ visible: true }).first()
  await requirements.fill('切单前未保存')
  await modal.getByRole('button', { name: '下一单' }).click()
  await page.getByRole('button', { name: '继续编辑', exact: true }).click()
  await expect(requirements).toHaveValue('切单前未保存')
  await modal.getByRole('button', { name: '下一单' }).click()
  await page.getByRole('button', { name: '放弃并切换', exact: true }).click()
  await expect(modal).toHaveAttribute('data-document-detail-dialog', 'production/peek-1')
  await expect(requirements).not.toHaveValue('切单前未保存')
  await modal.getByRole('button', { name: '上一单' }).click()
  await expect(modal).toHaveAttribute('data-document-detail-dialog', 'production/peek-0')
  for (let index = 1; index < 10; index++) {
    await modal.getByRole('button', { name: '下一单' }).click()
    await expect(modal).toHaveAttribute('data-document-detail-dialog', `production/peek-${index}`)
  }
  await expect(modal.getByRole('button', { name: '下一单' })).toBeDisabled()
  await modal.getByRole('button', { name: '返回生产列表' }).click()
  const trigger = row(9).getByRole('button', { name: /^查看生产单详情/ })
  await expect(trigger).toBeFocused()
  await expect(trigger).toBeInViewport()
  await expect(row(1).getByRole('checkbox').first()).toBeChecked()
  expect(await scroller.evaluate(node => node.scrollLeft)).toBe(left)
  expect(state.writes.filter(write => write !== 'PUT /api/production-workspace/public-columns')).toEqual([])
})

test('生产单长编号保留前导零，图片可悬停和直接放大，固定列随同行高亮', async ({ page }) => {
  await page.setViewportSize({ width: 1681, height: 956 })
  await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', { value: {
    writeText: async (value: string) => { document.body.dataset.copiedOrder = value },
  } }))
  await openProduction(page)
  const row = page.locator('[data-production-record="peek-1"]')
  const order = row.getByText('0123456789012345678', { exact: true }).first()
  await order.hover()
  expect(await order.evaluate(node => node.clientHeight <= 20 && node.scrollWidth <= node.clientWidth)).toBe(true)
  await row.getByRole('button', { name: '复制马帮单号' }).click()
  await expect(page.locator('body')).toHaveAttribute('data-copied-order', '0123456789012345678')
  const image = row.getByRole('button', { name: '放大查看 产品图.svg' })
  const hover = page.locator('[data-image-hover-preview]')
  await image.hover()
  await expect(hover).toHaveCount(0)
  await expect(hover).toBeInViewport({ ratio: 1 })
  await order.hover()
  await expect(hover).toHaveCount(0)
  for (const selector of ['[data-production-select]', '[data-production-field="status"]', '[data-production-actions]']) {
    const colors = await page.locator(`[data-production-record] ${selector}`).evaluateAll(cells => cells.slice(0, 2).map(cell => getComputedStyle(cell).backgroundColor))
    expect(colors[0]).not.toBe(colors[1])
  }
  await image.click()
  await expect(page.getByRole('dialog').last()).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(hover).toHaveCount(0)
})
