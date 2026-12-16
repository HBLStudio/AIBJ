import { expect, test, type Page } from '@playwright/test'
import { mockUiWorkspaces, uiWorkspaces } from './ui-workspace-fixtures'

async function checkPoint(page: Page, index: number) {
  const box = await page.locator('tbody td:first-child input[type=checkbox]').nth(index).boundingBox()
  if (!box) throw new Error(`未找到第 ${index + 1} 行的勾选框`)
  return { left: box.x + box.width / 2, top: box.y + box.height / 2 }
}

for (const workspace of uiWorkspaces) {
  test(`${workspace.path} 勾选列快速下拉、上拉、折返、取消和单击`, async ({ page }, info) => {
    test.setTimeout(75_000)
    await page.setViewportSize({ width: info.project.name === 'desktop' ? 1366 : 900, height: 960 })
    await page.addInitScript(pageScroll => {
      localStorage.setItem('aibj.operation-settings.v1', JSON.stringify({ listPageVerticalScroll: pageScroll }))
    }, info.project.name === 'desktop')
    await mockUiWorkspaces(page, workspace.api)
    const quote = workspace.path === '/quotes'
    await page.route(url => url.pathname === workspace.api, route => {
      const query = new URL(route.request().url()).searchParams
      const current = Number(query.get('page') || 1)
      const pageSize = Number(query.get('pageSize') || 10)
      const total = pageSize + 6
      const records = Array.from({ length: current === 1 ? pageSize : 6 }, (_, index) => {
        const id = `drag-${current}-${index}`
        return {
          id, localId: id, feishuRecordId: id, businessId: id, sku: id, businessSku: id, item: id,
          recognitionStatus: quote && index === 2 ? '识别中' : null,
          status: quote ? '业务确认' : '报价处理', laborStatus: '报价处理', contractStatus: '未下发',
          orderType: '大货', createMethod: 'manual', image: null, images: [], productImages: [], payload: {},
          salesperson: null, handler: null, createdAt: '2026-11-23T00:00:00Z', updatedAt: '2026-11-23T00:00:00Z',
        }
      })
      return route.fulfill({ json: { records, quotes: records, page: current, pageSize, total,
        permissions: { actions: [], canSeeSupplier: true }, summary: { all: total, total, byStatus: {}, businessConfirmation: total } } })
    })
    await page.goto(workspace.path)
    const checks = page.locator('tbody td:first-child input[type=checkbox]')
    await expect(checks.nth(4)).toBeVisible({ timeout: 30_000 })
    const move = async (index: number, offset = 0) => {
      const point = await checkPoint(page, index)
      await page.mouse.move(point.left + offset, point.top)
    }
    const checked = () => checks.evaluateAll(nodes => nodes.flatMap((node, index) => (node as HTMLInputElement).checked ? [index] : []))
    await checks.nth(3).check()
    await move(0)
    await page.mouse.down()
    await move(4, 8)
    await expect.poll(checked).toEqual(quote ? [0, 1, 3, 4] : [0, 1, 2, 3, 4])
    await move(1)
    await page.mouse.up()
    await expect.poll(checked).toEqual([0, 1, 3])
    await move(3, -11)
    await page.mouse.down()
    await move(0)
    await page.mouse.up()
    await expect.poll(checked).toEqual([])
    await move(4)
    await page.mouse.down()
    await move(1)
    await page.mouse.up()
    await expect.poll(checked).toEqual(quote ? [1, 3, 4] : [1, 2, 3, 4])
    await checks.nth(4).click()
    await expect(checks.nth(4)).not.toBeChecked()
    await checks.nth(4).press('Space')
    await expect(checks.nth(4)).toBeChecked()
    if (quote) await expect(checks.nth(2)).toBeDisabled()
    if (workspace.path === '/production-orders') {
      await page.getByRole('button', { name: '下一页', exact: true }).click()
      await expect(page.locator('[data-production-record="drag-2-0"]')).toBeVisible()
      await move(0)
      await page.mouse.down()
      await move(1)
      await page.mouse.up()
      await expect(page.locator('[data-workspace-selection-summary]')).toContainText('已选择 6 条（含其他页）')
      await page.locator('[data-workspace-select-all=production]').click()
      await expect(page.locator('[data-workspace-selection-summary]')).toContainText('已选择 10 条（含其他页）')
      await page.locator('[data-workspace-select-all=production]').click()
      await expect(page.locator('[data-workspace-selection-summary]')).toContainText('已选择 4 条（含其他页）')
      await page.getByRole('button', { name: '上一页', exact: true }).click()
      await expect.poll(checked).toEqual([1, 2, 3, 4])
      const summary = page.locator('[data-workspace-selection-summary]')
      await summary.getByRole('button', { name: '取消选择' }).click()
      await page.getByRole('combobox', { name: '每页条数', exact: true }).selectOption('50')
      await expect(page.locator('[data-workspace-pagination]')).toContainText('显示 1-50 条')
      await expect(checks.first()).toBeInViewport()
      const point = await checkPoint(page, 0)
      await move(0)
      await page.mouse.down()
      await page.mouse.move(point.left, 958)
      await expect(summary).toContainText(/已选择 (1[5-9]|[2-5]\d) 条/, { timeout: 15_000 })
      await page.mouse.up()
      await expect(page.locator('tr[data-production-record="drag-1-12"] input[type=checkbox]').first()).toBeChecked()
      await expect(page.locator('[data-workspace-pagination]')).toContainText('显示 1-50 条')
    }
    await page.screenshot({ path: info.outputPath('selected.png') })
  })
}
