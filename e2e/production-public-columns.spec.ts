import { expect, test, type Page } from '@playwright/test'
import { fixture } from './production-table-fixture'

const search = (page: Page) => page.getByPlaceholder('搜索 SKU、记录 ID、业务生产要求或跟单生产要求；多个关键词用空格分隔')
const notice = (page: Page) => page.getByRole('group', { name: '未保存的视图调整' })
const views = (page: Page) => page.getByRole('group', { name: '个人视图' })
async function createView(page: Page, name: string) {
  await page.getByRole('button', { name: '创建个人视图' }).click()
  const dialog = page.getByRole('dialog', { name: '创建个人视图' })
  await dialog.getByRole('textbox', { name: '名称' }).fill(name)
  await dialog.getByRole('button', { name: '创建视图' }).click()
  await expect(views(page).getByRole('button', { name, exact: true })).toBeVisible()
}

test('public columns autosave per user and survive refresh while extra filters stay temporary', async ({ page }) => {
  const f = await fixture(page)
  await page.locator('[data-column-resize="sku"]').press('ArrowRight')
  await expect.poll(() => Number((f.publicColumns()?.widths as Record<string, number> | undefined)?.sku ?? 0)).toBeGreaterThan(160)
  const width = (f.publicColumns()!.widths as Record<string, number>).sku
  await expect(notice(page)).toHaveCount(0)
  await page.getByRole('button', { name: /^已完成/ }).click()
  await expect(notice(page)).toHaveCount(0)
  await search(page).fill('只在本次生效')
  await search(page).press('Tab')
  await expect(notice(page).getByRole('button', { name: '另存为视图' })).toBeVisible()
  await page.reload()
  await expect(search(page)).toHaveValue('')
  await expect(page.locator('th[data-workspace-column="sku"]')).toHaveCSS('width', width + 'px')
  await expect(notice(page)).toHaveCount(0)
  expect(f.publicColumnWrites.every((value) => Object.keys(value).sort().join(',') === 'frozen,order,visible,widths')).toBe(true)
  expect(f.writes).toHaveLength(0)
})

test('personal snapshots preserve filters and layout without overwriting shared public columns', async ({ page }) => {
  const f = await fixture(page)
  await page.locator('[data-column-resize="sku"]').press('ArrowRight')
  await expect.poll(() => Number((f.publicColumns()?.widths as Record<string, number> | undefined)?.sku ?? 0)).toBeGreaterThan(160)
  const publicWidth = (f.publicColumns()!.widths as Record<string, number>).sku
  await page.getByRole('button', { name: /^已完成/ }).click()
  await search(page).fill('已存筛选')
  await search(page).press('Tab')
  await page.getByRole('button', { name: '筛选SKU', exact: true }).click()
  const columnFilter = page.getByRole('dialog', { name: '列筛选', exact: true })
  await columnFilter.getByPlaceholder('输入要查找的内容').fill('个人SKU条件')
  await columnFilter.getByRole('button', { name: '应用', exact: true }).click()
  await createView(page, '已完成和字段配置')
  await expect(notice(page)).toHaveCount(0)
  await page.locator('[data-column-resize="sku"]').press('ArrowRight')
  await notice(page).getByRole('button', { name: '保存', exact: true }).click()
  await expect(notice(page)).toHaveCount(0)
  const personalWidth = await page.locator('th[data-workspace-column="sku"]').evaluate((element) => getComputedStyle(element).width)
  expect(Number.parseFloat(personalWidth)).toBeGreaterThan(publicWidth)
  await page.getByRole('button', { name: /^全部/ }).click()
  await expect(search(page)).toHaveValue('')
  await expect(page.getByLabel('已应用筛选和排序')).toHaveCount(0)
  await expect(page.locator('th[data-workspace-column="sku"]')).toHaveCSS('width', publicWidth + 'px')
  await views(page).getByRole('button', { name: '已完成和字段配置', exact: true }).click()
  await expect(search(page)).toHaveValue('已存筛选')
  await expect(page.getByLabel('已应用筛选和排序')).toContainText('个人SKU条件')
  await expect(page.locator('th[data-workspace-column="sku"]')).toHaveCSS('width', personalWidth)
  expect((f.publicColumns()!.widths as Record<string, number>).sku).toBe(publicWidth)
  await page.screenshot({ path: test.info().outputPath('public-personal-columns.png') })
  expect(f.writes).toHaveLength(0)
})

test('public field order visibility and frozen columns are shared and restored from the server', async ({ page }) => {
  const f = await fixture(page)
  await expect.poll(() => f.publicColumns()?.order).toBeTruthy()
  const originalOrder = [...f.publicColumns()!.order as string[]]
  await page.getByRole('button', { name: '字段配置', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '字段配置', exact: true })
  await dialog.getByRole('textbox', { name: '搜索字段' }).fill('款式')
  await dialog.getByRole('button', { name: '调整款式顺序；可用上下箭头移动', exact: true }).press('ArrowUp')
  await dialog.getByRole('button', { name: '隐藏款式', exact: true }).click()
  await dialog.getByRole('textbox', { name: '搜索字段' }).fill('SKU')
  await dialog.getByRole('button', { name: '取消冻结SKU列', exact: true }).click()
  await page.getByRole('button', { name: '字段配置', exact: true }).click()
  await expect.poll(() => (f.publicColumns()!.order as string[]).indexOf('style')).toBe(originalOrder.indexOf('style') - 1)
  await expect.poll(() => f.publicColumns()!.visible as string[]).not.toContain('style')
  await expect.poll(() => f.publicColumns()!.frozen as string[]).not.toContain('sku')
  await page.getByRole('button', { name: /^业务指派跟单/ }).click()
  await expect(page.locator('th[data-workspace-column="style"]')).toHaveCount(0)
  await expect(notice(page)).toHaveCount(0)
  await page.evaluate(() => localStorage.removeItem('aibj.production-public-columns.v1.sales'))
  await page.reload()
  await expect(page.locator('th[data-workspace-column="style"]')).toHaveCount(0)
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('aibj.production-public-columns.v1.sales') || '{}').columns?.frozen)).not.toContain('sku')
  await page.screenshot({ path: test.info().outputPath('public-column-layout.png') })
  expect(f.writes).toHaveLength(0)
})

test('failed public autosave keeps the layout and exposes a retry without business writes', async ({ page }) => {
  const f = await fixture(page)
  await expect.poll(() => f.publicColumns()?.order).toBeTruthy()
  let fail = true
  await page.route('**/api/production-workspace/public-columns', (route) => route.request().method() === 'PUT' && fail ? route.fulfill({ status: 503, json: { error: 'service_unavailable' } }) : route.fallback())
  const tableTop = (await page.locator('table.production-workspace-table').boundingBox())!.y
  await page.locator('[data-column-resize="sku"]').press('ArrowRight')
  const errorToast = page.locator('[data-operation-toast]').getByRole('alert')
  await expect(errorToast).toContainText('字段配置自动保存失败')
  await expect(errorToast.getByRole('button', { name: '重试字段配置保存' })).toBeVisible()
  await expect(page.getByRole('alert')).toHaveCount(1)
  await expect.poll(async () => (await page.locator('table.production-workspace-table').boundingBox())!.y).toBe(tableTop)
  const viewport = page.viewportSize()!
  const bounds = (await errorToast.boundingBox())!
  expect(viewport.width - bounds.x - bounds.width).toBeLessThanOrEqual(20)
  expect(viewport.height - bounds.y - bounds.height).toBeLessThanOrEqual(20)
  await page.waitForTimeout(5200) // A failed save stays actionable beyond the normal five-second toast duration.
  await expect(errorToast).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('public-columns-error-toast.png') })
  await expect(notice(page)).toHaveCount(0)
  await errorToast.getByRole('button', { name: '重试字段配置保存' }).click()
  await expect(errorToast).toContainText('字段配置自动保存失败')
  await expect(page.getByRole('alert')).toHaveCount(1)
  fail = false
  await errorToast.getByRole('button', { name: '重试字段配置保存' }).click()
  await expect(page.getByRole('button', { name: '重试字段配置保存' })).toHaveCount(0)
  await expect.poll(() => Number((f.publicColumns()!.widths as Record<string, number>).sku)).toBeGreaterThan(160)
  expect(f.writes).toHaveLength(0)
})

test('public column loading failure uses a dismissible toast and retries without opening the inbox', async ({ page }) => {
  const f = await fixture(page)
  let fail = true
  await page.route('**/api/production-workspace/public-columns', (route) => route.request().method() === 'GET' && fail ? route.fulfill({ status: 503, json: { error: 'service_unavailable' } }) : route.fallback())
  await page.reload()
  const errorToast = page.locator('[data-operation-toast]').getByRole('alert')
  await expect(errorToast).toContainText('字段配置自动保存失败')
  await errorToast.getByRole('button', { name: '关闭提示' }).click()
  await expect(errorToast).toHaveCount(0)
  await search(page).fill('重新渲染不重复弹出错误')
  await search(page).press('Tab')
  await expect(errorToast).toHaveCount(0)
  await page.reload()
  await expect(errorToast).toBeVisible()
  fail = false
  await errorToast.getByRole('button', { name: '重试字段配置保存' }).click()
  await expect(errorToast).toHaveCount(0)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.locator('th[data-workspace-column="sku"]')).toBeVisible()
  expect(f.writes).toHaveLength(0)
})

test('creating a snapshot cannot overwrite public adjustments made while the request is pending', async ({ page }) => {
  const f = await fixture(page)
  let release!: () => void, started!: () => void
  const pending = new Promise<void>((resolve) => { release = resolve })
  const requestStarted = new Promise<void>((resolve) => { started = resolve })
  await page.route('**/api/production-workspace/personal-views', async (route) => {
    if (route.request().method() === 'POST') { started(); await pending }
    return route.fallback()
  })
  await page.getByRole('button', { name: '创建个人视图' }).click()
  const dialog = page.getByRole('dialog', { name: '创建个人视图' })
  await dialog.getByRole('textbox', { name: '名称' }).fill('较早的快照')
  await dialog.getByRole('button', { name: '创建视图' }).click()
  await requestStarted
  await page.locator('[data-column-resize="sku"]').press('ArrowRight')
  release()
  await expect(views(page).getByRole('button', { name: '较早的快照', exact: true })).toHaveAttribute('aria-pressed', 'false')
  await expect.poll(() => Number((f.publicColumns()?.widths as Record<string, number> | undefined)?.sku ?? 0)).toBeGreaterThan(160)
  await expect(notice(page)).toHaveCount(0)
  expect(f.writes).toHaveLength(0)
})
