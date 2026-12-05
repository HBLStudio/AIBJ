import { expect, type Page } from '@playwright/test'
import { test } from './wps-helper-fixture'
import { PRODUCTION_ONBOARDING_VERSION, productionOnboardingStorageKey } from '../web/src/productionOnboardingModel'

async function mockWorkspace(page: Page, role = 'order_follower', exportFailure = false, blankFields = false) {
  const exports: string[][] = []
  const listOrders: unknown[] = []
  const selections: URL[] = []
  let fail = exportFailure
  await page.addInitScript(({ key, version }) => {
    localStorage.setItem(key, JSON.stringify({ version, started: true, completed: true }))
  }, { key: productionOnboardingStorageKey('on_inventory_test'), version: PRODUCTION_ONBOARDING_VERSION })
  const records = Array.from({ length: 12 }, (_, index) => ({
    id: 'inventory-order-' + index, businessId: 'SC20261027' + String(index + 1).padStart(4, '0'),
    feishuRecordId: null, sku: blankFields ? null : 'FOLLOW-' + index, followerSku: blankFields ? null : 'FOLLOW-' + index, businessSku: blankFields ? null : 'BUSINESS-' + index,
    image: null, productionRequirements: blankFields ? null : '库存导出验证 ' + index, status: '待确认供应商', orderType: '大货',
    createMethod: 'manual', createMethodLabel: '人工创建', handler: null, salesperson: null,
    supplier: '供应商甲', createdAt: '2026-10-27T00:00:00Z',
  }))
  await page.route('**/api/**', (route) => route.fulfill({ json: {} }))
  await page.route('**/api/auth/me', (route) => route.fulfill({ json: { user: {
    unionId: 'on_inventory_test', name: '库存导出验证', roles: [{ code: role, name: role }],
  } } }))
  await page.route('**/api/quotes/events', (route) => route.fulfill({ contentType: 'text/event-stream', body: '' }))
  await page.route(/\/api\/production-workspace(?:\?|$)/, (route) => {
    const url = new URL(route.request().url())
    if (url.searchParams.get('idsOnly') === '1') {
      selections.push(url)
      const second = Boolean(url.searchParams.get('afterId'))
      return route.fulfill({ json: { ids: records.slice(second ? 6 : 0, second ? 12 : 6).map((record) => record.id), total: 12, nextAfterId: second ? null : records[5]!.id } })
    }
    const pageNumber = Number(url.searchParams.get('page') || 1)
    const pageSize = Number(url.searchParams.get('pageSize') || 10)
    return route.fulfill({ json: {
      records: records.slice((pageNumber - 1) * pageSize, pageNumber * pageSize), total: records.length, page: pageNumber, pageSize,
      summary: { all: 12, cad_submit: 0, cad: 0, supplier: 12, sample: 0, follow: 0, done: 0, void: 0 },
      permissions: { createManual: role === 'sales', editSalesFields: false, editFollowerFields: true, canSeeSupplier: role !== 'sales', actions: [] },
    } })
  })
  await page.route('**/api/production-workspace/inventory-export', async (route) => {
    exports.push(route.request().postDataJSON().recordIds)
    listOrders.push(route.request().postDataJSON().listOrder)
    if (fail) return route.fulfill({ status: 500, json: { error: 'production_inventory_export_failed', requestId: 'inventory-request' } })
    return route.fulfill({ contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', headers: { 'content-disposition': 'attachment; filename="inventory-sku.xlsx"' }, body: Buffer.from('mock-download') })
  })
  return { exports, selections, listOrders, recover: () => { fail = false } }
}

test('reverse cross-page selection exports with the current manual list ordering', async ({ page }) => {
  const fixture = await mockWorkspace(page)
  await page.goto('/production-orders?sortField=createdAt&sortDirection=asc')
  await page.getByRole('button', { name: '下一页', exact: true }).click()
  await page.getByRole('checkbox', { name: '选择生产单 SC202610270012', exact: true }).check()
  await page.getByRole('button', { name: '上一页', exact: true }).click()
  await page.getByRole('checkbox', { name: '选择生产单 SC202610270001', exact: true }).check()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: '模板导出', exact: true }).click()
  await download
  expect(fixture.exports).toEqual([['inventory-order-11', 'inventory-order-0']])
  expect(fixture.listOrders).toEqual([{ sorts: [{ field: 'createdAt', direction: 'asc' }], personalView: false }])
})

test('production context menu keeps the checked export scope across pages and does not add the right-clicked order', async ({ page }, info) => {
  const fixture = await mockWorkspace(page)
  await page.addInitScript(() => localStorage.setItem('aibj.operation-settings.v1', JSON.stringify({ workspaceActionMode: 'context-menu' })))
  await page.goto('/production-orders?sortField=createdAt&sortDirection=asc')
  await expect(page.getByRole('checkbox', { name: '选择生产单 SC202610270001', exact: true })).toBeVisible({ timeout: 25_000 })
  await expect(page.getByRole('button', { name: '重置筛选' })).toHaveCount(0)
  const fieldsTrigger = page.getByRole('button', { name: '字段配置', exact: true })
  const listTrigger = page.getByRole('button', { name: '菜单', exact: true })
  const fieldsBox = (await fieldsTrigger.boundingBox())!
  const menuBox = (await listTrigger.boundingBox())!
  expect(menuBox.x).toBeGreaterThanOrEqual(fieldsBox.x + fieldsBox.width)
  expect(Math.abs(menuBox.y - fieldsBox.y)).toBeLessThanOrEqual(2)
  const sortBox = (await page.locator('[data-workspace-sort-trigger]').boundingBox())!
  const searchBox = (await page.getByRole('textbox', { name: '搜索', exact: true }).locator('..').boundingBox())!
  const displayBox = (await page.getByRole('button', { name: '显示设置', exact: true }).boundingBox())!
  const guide = page.getByRole('button', { name: '流程说明', exact: true })
  const onboarding = page.getByRole('button', { name: '操作引导', exact: true })
  const guideBox = (await guide.boundingBox())!
  const onboardingBox = (await onboarding.boundingBox())!
  expect(sortBox.x + sortBox.width).toBeLessThanOrEqual(fieldsBox.x)
  expect(menuBox.x + menuBox.width).toBeLessThanOrEqual(searchBox.x)
  expect(searchBox.x + searchBox.width).toBeLessThanOrEqual(displayBox.x)
  expect(displayBox.x + displayBox.width).toBeLessThanOrEqual(guideBox.x)
  expect(guideBox.x + guideBox.width).toBeLessThanOrEqual(onboardingBox.x)
  await page.screenshot({ path: info.outputPath('production-toolbar.png') })
  await guide.click()
  await expect(page.getByRole('dialog', { name: '生产流程说明' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(guide).toBeFocused()
  await onboarding.click()
  await expect(page.getByRole('menu', { name: '选择操作引导' })).toBeInViewport({ ratio: 1 })
  await page.keyboard.press('Escape')
  await expect(onboarding).toBeFocused()
  await listTrigger.click()
  const listMenu = page.getByRole('menu', { name: '列表操作', exact: true })
  await expect(listMenu.getByRole('menuitem', { name: '模板导出', exact: true })).toBeDisabled()
  await expect(listMenu.getByRole('menuitem', { name: '自定义导出', exact: true })).toHaveCount(0)
  await expect(listMenu.getByRole('menuitem', { name: '批量重新提交', exact: true })).toBeDisabled()
  await expect(listMenu.getByRole('menuitem', { name: /流程说明|操作引导/ })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '下一页', exact: true }).click()
  await page.getByRole('checkbox', { name: '选择生产单 SC202610270012', exact: true }).check()
  await page.getByRole('button', { name: '上一页', exact: true }).click()
  const first = page.getByRole('checkbox', { name: '选择生产单 SC202610270001', exact: true })
  await first.check()
  const second = page.getByRole('checkbox', { name: '选择生产单 SC202610270002', exact: true })
  await second.click({ button: 'right' })
  const rowMenu = page.getByRole('menu', { name: '单据操作', exact: true })
  await expect(rowMenu).toBeInViewport({ ratio: 1 })
  await expect(rowMenu.getByRole('menuitem', { name: /流程说明|操作引导/ })).toHaveCount(0)
  await expect(first).toBeChecked()
  await expect(second).not.toBeChecked()
  const templateExport = rowMenu.getByRole('menuitem', { name: '模板导出', exact: true })
  await expect(templateExport).toBeEnabled()
  await Promise.all([page.waitForEvent('download'), templateExport.click()])
  expect(fixture.exports).toEqual([['inventory-order-11', 'inventory-order-0']])
  expect(fixture.listOrders).toEqual([{ sorts: [{ field: 'createdAt', direction: 'asc' }], personalView: false }])
})

for (const touch of [false, true]) {
  test.describe(`production menu presentation ${touch ? 'touch' : 'mouse'}`, () => {
    test.use(touch ? { hasTouch: true, viewport: { width: 320, height: 690 } } : {})
    test('shows the document number and current SKU in the production row menu', async ({ page }, info) => {
      await mockWorkspace(page)
      await page.addInitScript(() => localStorage.setItem('aibj.operation-settings.v1', JSON.stringify({ workspaceActionMode: 'context-menu' })))
      await page.goto('/production-orders')
      const rowNumber = page.getByRole('button', { name: '单据操作 SC202610270002', exact: true })
      if (touch) await rowNumber.tap()
      else await rowNumber.click({ button: 'right' })
      const menu = page.getByRole('menu', { name: '单据操作', exact: true })
      await expect(menu).toBeInViewport({ ratio: 1 })
      await expect(menu.locator('.workspace-menu-heading')).toHaveText('SC202610270002 · FOLLOW-1')
      await expect(menu).toHaveCSS('background-color', 'rgb(255, 255, 255)')
      await expect(menu).not.toHaveCSS('box-shadow', 'none')
      await expect(menu.getByRole('menuitem', { name: '历史记录', exact: true })).toBeVisible()
      await page.screenshot({ path: info.outputPath('production-row-menu.png') })
      if (!touch) {
        await page.keyboard.press('Escape')
        await expect(menu).toHaveCount(0)
      }
    })
  })
}

test.describe('compact touch table', () => {
  test.use({ hasTouch: true, viewport: { width: 320, height: 690 } })
  test('opens the production context menu by tapping the row number', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop')
    await mockWorkspace(page, 'sales')
    await page.addInitScript(() => localStorage.setItem('aibj.operation-settings.v1', JSON.stringify({ workspaceActionMode: 'context-menu' })))
    await page.goto('/production-orders')
    const rowNumber = page.getByRole('button', { name: '单据操作 SC202610270001', exact: true })
    await expect(rowNumber).toBeVisible({ timeout: 25_000 })
    await expect(page.getByRole('button', { name: '重置筛选' })).toHaveCount(0)
    const compactFields = page.getByRole('button', { name: '字段配置', exact: true })
    const compactMenu = page.getByRole('button', { name: '菜单', exact: true })
    await expect(compactMenu).toBeVisible()
    await page.screenshot({ path: info.outputPath('production-toolbar-320.png') })
    const compactFieldsBox = (await compactFields.boundingBox())!
    const compactMenuBox = (await compactMenu.boundingBox())!
    expect(compactMenuBox.x).toBeGreaterThanOrEqual(compactFieldsBox.x + compactFieldsBox.width)
    expect(compactMenuBox.x + compactMenuBox.width).toBeLessThanOrEqual(320)
    await compactFields.tap()
    await expect(page.getByRole('dialog', { name: '字段配置' })).toBeInViewport({ ratio: 1 })
    await page.keyboard.press('Escape')
    await compactMenu.tap()
    await expect(page.getByRole('menu', { name: '列表操作', exact: true })).toBeInViewport({ ratio: 1 })
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: '流程说明', exact: true }).tap()
    await expect(page.getByRole('dialog', { name: '生产流程说明' })).toBeInViewport({ ratio: 1 })
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: '操作引导', exact: true }).tap()
    const helpMenu = page.getByRole('menu', { name: '选择操作引导' })
    await expect(helpMenu).toBeInViewport({ ratio: 1 })
    await helpMenu.getByRole('menuitem', { name: '快捷键速查' }).tap()
    await expect(page.getByRole('dialog', { name: '生产工作台快捷键速查' })).toBeInViewport({ ratio: 1 })
    await page.keyboard.press('Escape')
    await rowNumber.tap()
    const menu = page.getByRole('menu', { name: '单据操作', exact: true })
    await expect(menu).toBeInViewport({ ratio: 1 })
    await expect(menu.getByRole('menuitem', { name: /流程说明|操作引导/ })).toHaveCount(0)
    await expect(menu.getByRole('menuitem', { name: '模板导出', exact: true })).toHaveCount(0)
    await expect(menu.getByRole('menuitem', { name: '自定义导出', exact: true })).toBeVisible()
    await expect(menu.getByRole('menuitem', { name: '新建生产单', exact: true })).toBeEnabled()
    await menu.getByRole('menuitem', { name: '自定义导出', exact: true }).tap()
    await expect(page.getByRole('dialog', { name: '自定义导出' })).toBeVisible()
    await expect(menu).toHaveCount(0)
  })
})

test('production selection stays on the current page and exports only selected rows', async ({ page }, testInfo) => {
  const fixture = await mockWorkspace(page)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto('/production-orders?query=FOLLOW&category=bulk')
  await expect(page.locator('tbody tr[data-production-record]')).toHaveCount(10, { timeout: 25_000 })
  const button = page.getByRole('button', { name: '模板导出', exact: true })
  await expect(button).toBeDisabled()
  const selectAll = page.locator('[data-workspace-select-all="production"]')
  await expect(selectAll).toBeEnabled()
  await selectAll.click()
  await expect(selectAll).toHaveAttribute('data-select-state', 'page')
  await expect(page.getByText('已选择 10 条（当前页）', { exact: true })).toBeVisible()
  await selectAll.click()
  await expect(selectAll).toHaveAttribute('data-select-state', 'none')
  await expect(page.getByText('已选择', { exact: true })).toHaveCount(0)
  expect(fixture.selections).toHaveLength(0)
  await selectAll.click()
  await expect(selectAll).toHaveAttribute('data-select-state', 'page')
  const download = page.waitForEvent('download')
  await button.click()
  expect((await download).suggestedFilename()).toBe('inventory-sku.xlsx')
  expect(fixture.exports).toEqual([Array.from({ length: 10 }, (_, index) => 'inventory-order-' + index)])
  expect(fixture.listOrders).toEqual([{ sorts: [], personalView: false }])
  await expect(button).toBeDisabled()
  await expect(page).toHaveURL(/production-orders/)
  await page.screenshot({ path: testInfo.outputPath('production-selected-export.png') })
  await expect(selectAll).toHaveAttribute('data-select-state', 'none')
  await expect(button).toBeDisabled()
  expect(errors).toEqual([])
})

test('production checkbox cells toggle once and retain cross-page selections on return', async ({ page }, testInfo) => {
  const fixture = await mockWorkspace(page)
  await page.goto('/production-orders')
  const first = page.getByRole('checkbox', { name: '选择生产单 SC202610270001', exact: true })
  await first.check()
  await expect(first).toBeChecked()
  await expect(page).toHaveURL(/\/production-orders$/)
  await first.locator('..').click({ position: { x: 2, y: 8 } })
  await expect(first).not.toBeChecked()
  await first.check()
  await page.getByRole('button', { name: '下一页', exact: true }).click()
  await expect(page.getByRole('checkbox', { name: '选择生产单 SC202610270011', exact: true })).toBeVisible()
  await expect(page.locator('[data-workspace-select-all="production"]')).toHaveAttribute('data-select-state', 'none')
  await expect(page.getByText('已选择 1 条（含其他页）', { exact: true })).toBeVisible()
  await page.getByRole('checkbox', { name: '选择生产单 SC202610270011', exact: true }).check()
  await expect(page.getByText('已选择 2 条（含其他页）', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '上一页', exact: true }).click()
  await expect(first).toBeChecked()
  await expect(page.getByText('已选择 2 条（含其他页）', { exact: true })).toBeVisible()
  await page.screenshot({ path: testInfo.outputPath('production-cross-page-selection.png') })
  await first.uncheck()
  await expect(page.getByText('已选择 1 条（含其他页）', { exact: true })).toBeVisible()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: '模板导出', exact: true }).click()
  await download
  expect(fixture.exports).toEqual([['inventory-order-10']])
  await first.check()
  await page.getByRole('button', { name: '取消选择', exact: true }).click()
  await expect(page.getByRole('button', { name: '模板导出', exact: true })).toBeDisabled()
})

test('page-number jumps and page-size changes retain selected production records', async ({ page }) => {
  const fixture = await mockWorkspace(page)
  await page.goto('/production-orders')
  const first = page.getByRole('checkbox', { name: '选择生产单 SC202610270001', exact: true })
  await first.check()
  const pageNumber = page.getByRole('textbox', { name: '页码', exact: true })
  await pageNumber.click()
  await pageNumber.fill('2')
  await pageNumber.press('Enter')
  const eleventh = page.getByRole('checkbox', { name: '选择生产单 SC202610270011', exact: true })
  await expect(eleventh).toBeVisible()
  await expect(page.getByText('已选择 1 条（含其他页）', { exact: true })).toBeVisible()
  await eleventh.check()
  const pageSize = page.getByRole('combobox', { name: '每页条数', exact: true })
  await pageSize.focus()
  await pageSize.press('ArrowDown')
  await pageSize.press('Enter')
  await expect(pageSize).toHaveValue('50')
  await expect(page.locator('tbody tr')).toHaveCount(12)
  await expect(first).toBeChecked()
  await expect(eleventh).toBeChecked()
  await pageSize.click()
  await pageSize.selectOption('10')
  await expect(page.locator('tbody tr')).toHaveCount(10)
  await expect(page.getByText('已选择 2 条（含其他页）', { exact: true })).toBeVisible()
  await pageSize.selectOption('50')
  await expect(page.locator('tbody tr')).toHaveCount(12)
  await expect(first).toBeChecked()
  await expect(eleventh).toBeChecked()
  await expect(page.getByText('已选择 2 条', { exact: true })).toBeVisible()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: '模板导出', exact: true }).click()
  await download
  expect(fixture.exports).toEqual([['inventory-order-0', 'inventory-order-10']])
})

test('header selection does not select matching records on other pages', async ({ page }) => {
  const fixture = await mockWorkspace(page)
  await page.goto('/production-orders')
  const selectAll = page.locator('[data-workspace-select-all="production"]')
  await selectAll.click()
  await expect(selectAll).toHaveAttribute('data-select-state', 'page')
  await selectAll.click()
  await expect(selectAll).toHaveAttribute('data-select-state', 'none')
  await page.getByRole('button', { name: '下一页', exact: true }).click()
  await expect(page.locator('tbody tr')).toHaveCount(2)
  await expect(page.getByRole('checkbox', { name: /^选择生产单 /, checked: true })).toHaveCount(0)
  await expect(selectAll).toHaveAttribute('data-select-state', 'none')
  await expect(page.getByText('已选择', { exact: true })).toHaveCount(0)
  expect(fixture.selections).toHaveLength(0)
  expect(fixture.exports).toEqual([])
})

test('production row selection follows existing click and keyboard preference', async ({ page }) => {
  await mockWorkspace(page)
  await page.addInitScript(() => localStorage.setItem('aibj.operation-settings.v1', JSON.stringify({ selectOnlyFromCheckboxColumn: false })))
  await page.goto('/production-orders')
  const first = page.locator('tbody tr').first()
  const checkbox = page.getByRole('checkbox', { name: '选择生产单 SC202610270001', exact: true })
  await first.locator('td').nth(1).click({ position: { x: 8, y: 16 } })
  await expect(checkbox).toBeChecked()
  await first.focus()
  await first.press('Space')
  await expect(checkbox).not.toBeChecked()
  await first.press('ArrowDown')
  await expect(page.locator('tbody tr').nth(1)).toBeFocused()
  await expect(page).toHaveURL(/\/production-orders$/)
})

test('inventory export downloads records with blank SKU and requirements', async ({ page }) => {
  const fixture = await mockWorkspace(page, 'order_follower', false, true)
  await page.goto('/production-orders')
  await expect(page.locator('tbody tr')).toHaveCount(10)
  await page.locator('[data-workspace-select-all="production"]').click()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: '模板导出', exact: true }).click()
  expect((await download).suggestedFilename()).toBe('inventory-sku.xlsx')
  expect(fixture.exports).toEqual([Array.from({ length: 10 }, (_, index) => 'inventory-order-' + index)])
  await expect(page.getByText(/请补齐必填字段/)).toHaveCount(0)
})

test('inventory export failure allows reselecting and retrying after outside dismissal', async ({ page }) => {
  const fixture = await mockWorkspace(page, 'order_follower', true)
  await page.goto('/production-orders')
  await page.getByRole('checkbox', { name: '选择生产单 SC202610270001', exact: true }).check()
  const button = page.getByRole('button', { name: '模板导出', exact: true })
  await button.click()
  await expect(page.getByText(/库存 SKU 导出失败，请稍后重试/).first()).toBeVisible()
  await expect(button).toBeDisabled()
  await expect(page.getByRole('checkbox', { name: '选择生产单 SC202610270001', exact: true })).not.toBeChecked()
  fixture.recover()
  await page.getByRole('checkbox', { name: '选择生产单 SC202610270001', exact: true }).check()
  const download = page.waitForEvent('download')
  await button.click()
  await download
  expect(fixture.exports).toEqual([['inventory-order-0'], ['inventory-order-0']])
})

test('sales retain multi-select without the follower inventory export action', async ({ page }) => {
  await mockWorkspace(page, 'sales')
  await page.goto('/production-orders')
  await page.getByRole('checkbox', { name: '选择生产单 SC202610270001', exact: true }).check()
  await expect(page.getByRole('button', { name: '模板导出', exact: true })).toHaveCount(0)
  await expect(page.getByText('已选择 1 条', { exact: true })).toBeVisible()
})

test('production create action stays right aligned when selection changes', async ({ page }, testInfo) => {
  await mockWorkspace(page, 'sales')
  await page.goto('/production-orders')
  const create = page.getByRole('button', { name: '新建生产单', exact: true })
  const bar = page.locator('[data-workspace-batch-bar]')
  const assertRightAligned = async () => {
    await expect(create).toBeVisible()
    const action = (await create.boundingBox())!
    const toolbar = (await bar.boundingBox())!
    expect(Math.abs(action.x + action.width - toolbar.x - toolbar.width)).toBeLessThanOrEqual(2)
    await expect(page.locator('[data-workspace-action-bar]').getByRole('button', { name: '新建生产单', exact: true })).toHaveCount(0)
  }
  await assertRightAligned()
  await page.getByRole('checkbox', { name: '选择生产单 SC202610270001', exact: true }).check()
  await assertRightAligned()
  await expect(page.getByRole('button', { name: '取消选择', exact: true })).toBeVisible()
  await page.screenshot({ path: testInfo.outputPath('production-create-right-aligned.png'), fullPage: true })
  await page.getByRole('button', { name: '取消选择', exact: true }).click()
  await assertRightAligned()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('checkbox', { name: '选择生产单 SC202610270001', exact: true }).check()
  await assertRightAligned()
})
