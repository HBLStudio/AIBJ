import { expect, test } from '@playwright/test'
import { mockUiWorkspaces, uiAuditQuote, uiWorkspaces } from './ui-workspace-fixtures'

for (const workspace of uiWorkspaces) {
  test(`${workspace.path}: initial read failure never presents a successful empty result`, async ({ page }) => {
    const state = await mockUiWorkspaces(page, workspace.api, 'error')
    await page.goto(workspace.path)
    const failure = page.getByRole('alert').filter({ hasText: /加载失败|暂时不可用/ }).first()
    await expect(failure).toBeVisible()
    await expect(page.getByText(workspace.empty, { exact: true })).toHaveCount(0)
    await expect(page.getByText('当前没有符合条件的记录', { exact: true })).toHaveCount(0)
    await expect(page.getByRole('button', { name: '全部 0', exact: true })).toHaveCount(0)
    state.mode = 'empty'
    await failure.getByRole('button', { name: '重试', exact: true }).click()
    await expect(page.getByText(workspace.empty, { exact: true })).toBeVisible()
    await expect(page.getByText('当前没有符合条件的记录', { exact: true })).toHaveCount(1)
  })

  test(`${workspace.path}: pending read has no zero-result announcement and refresh failure retains rows`, async ({ page }) => {
    const state = await mockUiWorkspaces(page, workspace.api)
    let release = () => {}
    state.hold = new Promise<void>((resolve) => { release = resolve })
    await page.goto(workspace.path)
    try {
      await expect(page.getByText(/正在加载(报价列表|工费队列|合同队列|生产单)/)).toBeVisible()
      await expect(page.getByText('当前没有符合条件的记录', { exact: true })).toHaveCount(0)
    } finally {
      state.hold = null
      release()
    }
    await expect(page.locator('tbody').getByRole('checkbox', { name: new RegExp(`${workspace.id}$`) })).toBeVisible()
    state.mode = 'error'
    await page.getByRole('textbox', { name: '搜索', exact: true }).fill('更新后')
    await expect(page.getByRole('alert').filter({ hasText: /加载失败|暂时不可用/ }).first()).toBeVisible()
    await expect(page.locator('tbody').getByRole('checkbox', { name: new RegExp(`${workspace.id}$`) })).toBeVisible()
    await expect(page.getByText(workspace.empty, { exact: true })).toHaveCount(0)
    await expect(page.getByText('当前没有符合条件的记录', { exact: true })).toHaveCount(0)
  })
}

test('single quote delete confirms the visible record identity before any write', async ({ page }, testInfo) => {
  const state = await mockUiWorkspaces(page, '/api/quotes')
  await page.goto('/quotes')
  await page.getByRole('button', { name: `删除 ${uiAuditQuote.businessId}`, exact: true }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText(uiAuditQuote.businessId)
  await expect(dialog).toContainText(uiAuditQuote.sku)
  await expect(dialog.getByLabel('操作对象')).toContainText(uiAuditQuote.businessId)
  await page.screenshot({ path: testInfo.outputPath('delete-object-summary.png'), fullPage: true, animations: 'disabled' })
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  expect(state.writes).toEqual([])
})

test('batch delete exposes off-page scope and eligible count before confirming', async ({ page }) => {
  const state = await mockUiWorkspaces(page, '/api/quotes')
  await page.addInitScript(() => {
    sessionStorage.setItem('aibj.workspace-list-view.v1.quotation', JSON.stringify({
      selectedIds: ['ui-quote-001', 'off-page-quote', 'ineligible-quote'],
    }))
  })
  const previews: string[][] = []
  await page.route('**/api/quotes/batch-delete/preview', (route) => {
    previews.push(route.request().postDataJSON().recordIds)
    return route.fulfill({ json: { eligible: ['ui-quote-001', 'off-page-quote'], excludedCount: 1 } })
  })
  await page.goto('/quotes')
  await expect(page.getByRole('checkbox', { name: `选择报价 ${uiAuditQuote.businessId}`, exact: true })).toBeChecked()
  await page.getByRole('button', { name: '删除报价', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('删除 2 条报价')
  await expect(dialog).toContainText('1 条不符合删除条件')
  await expect(dialog).toContainText('共选中 3 条，其中 2 条在其他页')
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  expect(previews).toEqual([['ui-quote-001', 'off-page-quote', 'ineligible-quote']])
  expect(state.writes).toEqual([])
})
