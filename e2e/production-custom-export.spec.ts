import { expect, type Page } from '@playwright/test'
import { test } from './wps-helper-fixture'
import { PRODUCTION_ONBOARDING_VERSION, productionOnboardingStorageKey } from '../web/src/productionOnboardingModel'
import { OPERATION_SETTINGS_STORAGE_KEY } from '../web/src/operationSettings'
import { openWorkspaceOperationMenu } from './workspace-operation-menu'

async function openCustomExport(page: Page, mode: 'toolbar' | 'context' = 'toolbar') {
  const menu = await openWorkspaceOperationMenu(page, '导出', mode)
  await menu.getByRole('menuitem', { name: '自定义导出生产单', exact: true }).click()
  return page.getByRole('dialog', { name: '自定义导出' })
}

async function mockWorkspace(page: Page, role: 'sales' | 'order_follower', saved: string[] | null = null) {
  const saves: string[][] = []
  const exports: Array<{ recordIds: string[]; fields: string[] }> = []
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url())
    const path = url.pathname
    if (path === '/api/auth/me') return route.fulfill({ json: { user: { unionId: 'on_custom_export', name: '自定义导出', roles: [{ code: role, name: role }] } } })
    if (path === '/api/quotes/events') return route.fulfill({ contentType: 'text/event-stream', body: '' })
    if (path.startsWith('/api/production-workspace/personal-views')) return route.fulfill({ json: { views: [], maxViews: 20 } })
    if (path === '/api/production-workspace/public-columns') {
      if (route.request().method() === 'PUT') return route.fulfill({ json: { columns: route.request().postDataJSON() } })
      return route.fulfill({ json: { columns: null } })
    }
    if (path === '/api/production-workspace/custom-export/preference') {
      if (route.request().method() === 'PUT') {
        const next = route.request().postDataJSON().fields as string[]
        saves.push(next)
        saved = next
        return route.fulfill({ json: { fields: next } })
      }
      return route.fulfill({ json: { fields: saved } })
    }
    if (path === '/api/production-workspace/custom-export') {
      exports.push(route.request().postDataJSON())
      return route.fulfill({
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        headers: { 'content-disposition': "attachment; filename=\"production-custom-export.xlsx\"; filename*=UTF-8''production.xlsx" },
        body: Buffer.from('mock-download'),
      })
    }
    if (path === '/api/production-workspace') return route.fulfill({ json: {
      records: [{ id: 'custom-order-1', businessId: 'SC202611020001', feishuRecordId: null, sku: 'SKU-1', image: null, productionRequirements: '亮面', status: '待指派跟单员', orderType: '大货', createMethod: 'manual', createMethodLabel: '人工创建', handler: null, salesperson: null, createdAt: '2026-11-02T00:00:00Z' }],
      total: 1, page: 1, pageSize: 10,
      summary: { all: 1, cad_submit: 0, cad: 0, supplier: 0, sample: 0, follow: 0, done: 0, void: 0 },
      permissions: { createManual: role === 'sales', editSalesFields: false, editFollowerFields: false, canSeeSupplier: false, canSeeConfirmedLaborFee: false, actions: [] },
    } })
    return route.fulfill({ json: {} })
  })
  return { saves, exports }
}

test('sales snapshot the current columns, reorder them, and export the selection', async ({ page }) => {
  const fixture = await mockWorkspace(page, 'sales', null)
  await page.goto('/production-orders')
  await page.getByRole('checkbox', { name: '选择生产单 SC202611020001' }).check()
  const dialog = await openCustomExport(page)
  await expect(dialog).toContainText('图片嵌入对应列，其他附件保留文件名；图片未能导出时会在单元格中注明。')
  await expect(dialog.getByRole('checkbox', { name: '导出供应商', exact: true })).toHaveCount(0)
  await expect.poll(() => fixture.saves.length).toBe(1)
  const snapshot = fixture.saves[0]!
  expect(snapshot).toContain('updatedAt')
  await expect(dialog.getByRole('checkbox', { name: '导出产品影像', exact: true })).toBeChecked()
  await expect(dialog.getByRole('checkbox', { name: '导出更新时间', exact: true })).toBeChecked()
  await expect(dialog.getByRole('checkbox', { name: '导出样品实物图', exact: true })).toHaveCount(0)
  await expect(dialog.locator('[data-export-selected="true"]').first()).toHaveAttribute('data-export-field', snapshot[0]!)
  await dialog.locator('[data-export-selected="true"] button').first().press('ArrowDown')
  await expect.poll(() => fixture.saves.length).toBe(2)
  expect(fixture.saves[1]![0]).toBe(snapshot[1])
  expect(fixture.saves[1]![1]).toBe(snapshot[0])
  const downloadPromise = page.waitForEvent('download')
  await dialog.getByRole('button', { name: '导出所选 1 条' }).click()
  await downloadPromise
  expect(fixture.exports[0]).toEqual({ recordIds: ['custom-order-1'], fields: fixture.saves[1], listOrder: { sorts: [], personalView: false } })
})

test('an existing account preference is reused instead of the current view', async ({ page }) => {
  const fixture = await mockWorkspace(page, 'sales', ['remark', 'sku'])
  await page.goto('/production-orders')
  await page.getByRole('checkbox', { name: '选择生产单 SC202611020001' }).check()
  const dialog = await openCustomExport(page)
  await expect.poll(async () => dialog.locator('[data-export-selected="true"]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-export-field')))).toEqual(['remark', 'sku'])
  await expect(dialog.getByRole('checkbox', { name: '导出产品图' })).not.toBeChecked()
  await page.waitForTimeout(300)
  expect(fixture.saves).toEqual([])
})

test('the two export panels keep field selection, ordering and confirmation usable in a short viewport', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: testInfo.project.name === 'desktop' ? 900 : 320, height: 560 })
  const fixture = await mockWorkspace(page, 'sales', ['remark', 'sku'])
  await page.addInitScript(({ key, version }) => localStorage.setItem(key, JSON.stringify({ version, dismissed: true })), {
    key: productionOnboardingStorageKey('on_custom_export'), version: PRODUCTION_ONBOARDING_VERSION,
  })
  await page.goto('/production-orders')
  const rowCheckbox = page.getByRole('checkbox', { name: '选择生产单 SC202611020001' })
  await rowCheckbox.check()
  const trigger = page.getByRole('button', { name: '导出', exact: true })
  const dialog = await openCustomExport(page)
  const confirm = dialog.getByRole('button', { name: '导出所选 1 条', exact: true })
  const picker = dialog.getByRole('region', { name: '可选字段' })
  const order = dialog.getByRole('list', { name: '已选字段顺序' })
  const search = picker.getByRole('searchbox', { name: '搜索导出字段' })
  await expect(dialog).toContainText('本次导出已勾选的 1 条生产单')
  await expect(confirm).toBeInViewport({ ratio: 1 })
  await search.fill('CAD图')
  await expect(picker.getByRole('checkbox', { name: '导出SKU', exact: true })).toHaveCount(0)
  await picker.getByRole('checkbox', { name: '导出CAD图', exact: true }).check()
  await expect(order.locator('[data-export-field]').last()).toHaveText('3CAD图')
  if (testInfo.project.name === 'desktop') {
    await order.getByRole('button', { name: /调整CAD图顺序/ }).dragTo(order.locator('[data-export-field]').first(), { targetPosition: { x: 45, y: 4 } })
  } else {
    await order.getByRole('button', { name: '上移CAD图' }).click()
    await order.getByRole('button', { name: '上移CAD图' }).click()
  }
  await expect(order.locator('[data-export-field]').first()).toHaveText('1CAD图')
  await expect.poll(() => fixture.saves.at(-1)).toEqual(['cadImages', 'remark', 'sku'])
  await expect(confirm).toBeInViewport({ ratio: 1 })
  await page.screenshot({ path: testInfo.outputPath('production-export.png') })
  await dialog.getByRole('button', { name: '清空', exact: true }).click()
  await expect(confirm).toBeDisabled()
  await expect(order).toContainText('尚未选择导出字段')
  await expect.poll(() => fixture.saves.at(-1)).toEqual(['cadImages', 'remark', 'sku'])
  await picker.getByRole('button', { name: '全选', exact: true }).click()
  await expect(picker.getByRole('button', { name: '全选', exact: true })).toBeDisabled()
  await dialog.getByRole('button', { name: '使用当前列表字段' }).click()
  await expect(confirm).toBeEnabled()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(trigger).toBeFocused()
  await expect(rowCheckbox).toBeChecked()
})

for (const personalView of [false, true]) {
  test(`custom export carries ${personalView ? 'personal-view defaults' : 'manual list ordering'}`, async ({ page }) => {
    const fixture = await mockWorkspace(page, 'sales', ['recordId'])
    if (personalView) await page.route('**/api/production-workspace/personal-views', (route) => route.fulfill({ json: { views: [{
      id: '8dbd52ce-798c-4a92-9cf8-44a57bdf11e1', name: '导出顺序验证', sortOrder: 0, isDefault: false,
      state: { order: ['status', 'sku'], visible: ['status', 'sku'], frozen: ['status'], widths: {}, query: '', status: 'all', category: '', filters: [], sorts: [], sort: null, pageSize: 10 },
    }], maxViews: 20 } }))
    await page.goto(personalView ? '/production-orders' : '/production-orders?sortField=createdAt&sortDirection=asc')
    if (personalView) await page.getByRole('group', { name: '个人视图' }).getByRole('button', { name: '导出顺序验证', exact: true }).click()
    await page.getByRole('checkbox', { name: '选择生产单 SC202611020001' }).check()
    const dialog = await openCustomExport(page)
    const download = page.waitForEvent('download')
    await dialog.getByRole('button', { name: '导出所选 1 条' }).click()
    await download
    expect(fixture.exports[0]).toMatchObject({ listOrder: { sorts: personalView ? [] : [{ field: 'createdAt', direction: 'asc' }], personalView } })
  })
}

test('order followers can open custom production export after selecting records', async ({ page }) => {
  await mockWorkspace(page, 'order_follower')
  await page.goto('/production-orders')
  const menu = await openWorkspaceOperationMenu(page, '导出')
  await expect(menu.getByRole('menuitem', { name: '自定义导出生产单', exact: true })).toBeDisabled()
  await page.getByRole('checkbox', { name: '选择生产单 SC202611020001' }).check()
  const dialog = await openCustomExport(page)
  await expect(dialog).toContainText('本次导出已勾选的 1 条生产单')
})

test('custom production export in context mode returns focus to the row or list menu', async ({ page }) => {
  await mockWorkspace(page, 'sales', ['remark', 'sku'])
  await page.addInitScript(key => localStorage.setItem(key, JSON.stringify({ workspaceActionMode: 'context-menu' })), OPERATION_SETTINGS_STORAGE_KEY)
  await page.goto('/production-orders')
  const rowCheckbox = page.getByRole('checkbox', { name: '选择生产单 SC202611020001' })
  await rowCheckbox.check()
  for (const label of ['单据操作 SC202611020001', '菜单']) {
    const trigger = page.getByRole('button', { name: label, exact: true })
    await trigger.click()
    const dialog = await openCustomExport(page, 'context')
    await expect(dialog).toContainText('本次导出已勾选的 1 条生产单')
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await expect(trigger).toBeFocused()
    await expect(rowCheckbox).toBeChecked()
  }
})
