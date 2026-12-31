import { expect as baseExpect, test } from '@playwright/test'
import { mockTestScopes, scopeWorkspaces } from './test-record-scope-fixture'
import { owner } from './test-record-scope-fixture'
import { edit, fixture } from './production-table-fixture'
import { PRODUCTION_ONBOARDING_VERSION, productionOnboardingStorageKey } from '../web/src/productionOnboardingModel'
import { clickWorkspaceOperation } from './workspace-operation-menu'

test.setTimeout(60_000)
test.use({ trace: 'off' })
const expect = baseExpect.configure({ timeout: 15_000 })

for (const workspace of scopeWorkspaces) {
  test(`${workspace.key}: test scope owns its top tab, workflow, pagination and current-page selection`, async ({ page }, info) => {
    const state = await mockTestScopes(page, workspace)
    await page.goto(workspace.path)
    const bar = page.getByRole('region', { name: workspace.region, exact: true })
    const testTab = bar.getByRole('button', { name: /^测试数据\s/ })
    await expect(testTab).toBeVisible()
    await expect(page.locator('tbody')).toContainText('formal-SKU-1')
    const height = (await bar.boundingBox())!.height
    await page.locator('tbody tr > td:first-child input[type=checkbox]').first().check()
    await testTab.click()
    await expect(page).toHaveURL(/scope=test/)
    await expect(testTab).toHaveAttribute('aria-pressed', 'true')
    await expect(bar.getByRole('button', { name: /^全部(?:\s|$)/ })).toHaveAttribute('aria-pressed', 'false')
    await expect(bar.getByRole('button', { name: /^全部(?:\s|$)/ }).locator('strong')).toBeHidden()
    await expect(testTab.locator('strong')).toBeVisible()
    await expect(page.locator('tbody tr > td:first-child input[type=checkbox]:checked')).toHaveCount(0)
    await expect(page.locator('tbody')).toContainText('test-SKU-1')
    await expect(page.locator('tbody')).not.toContainText('formal-SKU')
    const flowLabel = workspace.key === 'contract' ? '待下发' : workspace.flow
    await bar.getByRole('group', { name: '流程状态', exact: true }).getByRole('button', { name: new RegExp(`^${flowLabel}\\s`) }).click()
    await expect(testTab).toHaveAttribute('aria-pressed', 'true')
    await expect.poll(() => {
      const url = state.requests.at(-1)
      return url?.searchParams.get('scope') === 'test' && url.searchParams.get(workspace.key === 'production' ? 'view' : 'status')
    }).toBe(workspace.key === 'production' ? 'supplier' : workspace.flow)
    await expect(page.locator('tbody')).toContainText('test-SKU-1')
    await page.getByRole('button', { name: '下一页', exact: true }).click()
    await expect(page.locator('tbody')).toContainText('test-SKU-11')
    const select = page.locator(`[data-workspace-select-all="${workspace.checkbox}"]`)
    await select.click()
    await expect(select).toHaveAttribute('data-select-state', 'page')
    await expect(page.getByText('已选择 2 条', { exact: true })).toBeVisible()
    await expect.poll(() => state.requests.some(url => url.searchParams.get('idsOnly') === '1')).toBe(false)
    await expect(bar).toHaveCSS('font-size', '16px')
    expect((await bar.boundingBox())!.height).toBe(height)
    if (workspace.key === 'production' && page.viewportSize()!.width === 900) {
      await expect(testTab).toBeInViewport()
      const allBox = await bar.getByRole('button', { name: '全部', exact: true }).boundingBox()
      expect(Math.abs((await testTab.boundingBox())!.y - allBox!.y)).toBeLessThan(1)
    }
    await page.screenshot({ path: info.outputPath(`${workspace.key}-测试范围.png`) })
    await page.reload()
    await expect(testTab).toHaveAttribute('aria-pressed', 'true')
    await expect(page.locator('tbody')).not.toContainText('formal-SKU')
    await bar.getByRole('button', { name: new RegExp(`^${workspace.formal}(?:\\s|$)`) }).first().click()
    await expect(page).not.toHaveURL(/scope=test/)
    await expect(testTab).toHaveAttribute('aria-pressed', 'false')
    await expect(page.locator('tbody')).toContainText('formal-SKU')
    await expect(page.locator('tbody')).not.toContainText('test-SKU')
  })

  test(`${workspace.key}: another admin cannot restore test scope or old selection`, async ({ page }) => {
    const state = await mockTestScopes(page, workspace, 'another-admin')
    await page.addInitScript(key => sessionStorage.setItem('aibj.workspace-list-view.v1.' + key, JSON.stringify({
      page: 1, pageSize: 10, status: '', category: '', scope: 'test', selectedIds: ['test-1'],
    })), workspace.key)
    await page.goto(workspace.path + '?scope=test')
    await expect(page.getByRole('region', { name: workspace.region }).getByRole('button', { name: /^测试数据(?:\s|$)/ })).toHaveCount(0)
    await expect(page.locator('tbody')).toContainText('formal-SKU-1')
    expect(state.requests.every(url => !url.searchParams.has('scope'))).toBe(true)
    await expect(page).not.toHaveURL(/scope=test/)
    await expect(page.getByText(/已选择 1 条/)).toHaveCount(0)
  })

  test(`${workspace.key}: an empty test range stays selected with its own zero count`, async ({ page }) => {
    const state = await mockTestScopes(page, workspace)
    state.emptyTest = true
    await page.goto(workspace.path + '?scope=test')
    const bar = page.getByRole('region', { name: workspace.region, exact: true })
    const testTab = bar.getByRole('button', { name: /^测试数据\s0$/ })
    await expect(testTab).toHaveAttribute('aria-pressed', 'true')
    await expect(bar.getByRole('button', { name: '全部', exact: true }).locator('strong')).toBeHidden()
    await expect(page.locator('tbody')).not.toContainText('formal-SKU')
    await expect(page.locator(`[data-workspace-select-all="${workspace.checkbox}"]`)).toBeDisabled()
    await page.reload()
    await expect(testTab).toHaveAttribute('aria-pressed', 'true')
  })

  test(`${workspace.key}: slow scope change hides old rows and clears current-page selection`, async ({ page }) => {
    const state = await mockTestScopes(page, workspace)
    await page.goto(workspace.path)
    await expect(page.locator('tbody')).toContainText('formal-SKU-1')
    let releaseList!: () => void
    const select = page.locator(`[data-workspace-select-all="${workspace.checkbox}"]`)
    await select.click()
    state.delay = new Promise<void>(resolve => { releaseList = resolve })
    try {
      await page.getByRole('region', { name: workspace.region }).getByRole('button', { name: /^测试数据\s/ }).click()
      await expect(page).toHaveURL(/scope=test/)
      await expect(page.locator('tbody')).not.toContainText('formal-SKU')
      await expect(page.getByText(/已选择 \d+ 条/)).toHaveCount(0)
      state.fail = true
      releaseList()
      await expect(page.getByRole('button', { name: '重试', exact: true }).first()).toBeVisible()
      await expect(page.locator('tbody')).not.toContainText('formal-SKU')
      state.delay = null; state.fail = false
      await page.getByRole('button', { name: '重试', exact: true }).first().click()
      await expect(page.locator('tbody')).toContainText('test-SKU-1')
      await expect(page.getByText(/已选择 \d+ 条/)).toHaveCount(0)
    } finally { releaseList() }
  })
}

test('contract: a purchaser can switch to their own training contracts and back', async ({ page }) => {
  const workspace = scopeWorkspaces[3]
  const state = await mockTestScopes(page, workspace, 'training-buyer', true)
  state.testCount = 10
  await page.goto(workspace.path)
  await expect(page.locator('tbody')).toContainText('formal-SKU-1')
  const bar = page.getByRole('region', { name: workspace.region, exact: true })
  const testTab = bar.getByRole('button', { name: /^测试数据\s10$/ })
  await testTab.click()
  await expect(testTab).toHaveAttribute('aria-pressed', 'true')
  await expect(page).toHaveURL(/scope=test/)
  await expect(page.locator('tbody')).toContainText('test-SKU-10')
  await expect(page.locator('tbody')).not.toContainText('formal-SKU')
  await bar.getByRole('button', { name: /^全部(?:\s|$)/ }).click()
  await expect(page.locator('tbody')).toContainText('formal-SKU-1')
  await expect(page.locator('tbody')).not.toContainText('test-SKU')
})

test('labor: category keeps current scope for full export and selected-page export', async ({ page }) => {
  const state = await mockTestScopes(page, scopeWorkspaces[2])
  const customExports: unknown[] = []
  await page.route('**/api/workspace-custom-export', route => {
    customExports.push(route.request().postDataJSON())
    return route.fulfill({ contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', body: 'scope workbook' })
  })
  await page.goto('/labor-fee?scope=test&category=bulk')
  await expect(page.locator('tbody')).toContainText('test-SKU-1')
  const select = page.locator('[data-workspace-select-all=labor]')
  await select.click()
  await expect(select).toHaveAttribute('data-select-state', 'page')
  await expect.poll(() => state.requests.some(url => url.searchParams.get('idsOnly') === '1')).toBe(false)
  await Promise.all([page.waitForEvent('download'), clickWorkspaceOperation(page, '导出', '导出已通过（无图）')])
  expect(state.exports).toHaveLength(1)
  expect(state.exports[0].url.searchParams.get('scope')).toBe('test')
  expect(state.exports[0].body).toEqual({})
  await clickWorkspaceOperation(page, '导出', '自定义导出')
  const dialog = page.getByRole('dialog', { name: '自定义导出', exact: true })
  await Promise.all([page.waitForEvent('download'), dialog.getByRole('button', { name: '导出所选 10 条' }).click()])
  expect(customExports).toEqual([{
    workspace: 'labor', scope: 'test', fields: expect.arrayContaining(['sku']),
    recordIds: Array.from({ length: 10 }, (_, i) => 'test-' + (i + 1)),
  }])
})

for (const actualOwner of [false, true]) {
  test(`test access follows the actual session while previewing ${actualOwner ? 'another user' : 'the owner'}`, async ({ page }) => {
    const state = await mockTestScopes(page, scopeWorkspaces[0], actualOwner ? owner : 'another-admin')
    await page.route('**/api/admin/users', route => route.fulfill({ json: { users: [{
      unionId: actualOwner ? 'another-admin' : owner, name: '预览目标账号', isActive: true,
      roles: [{ code: 'super_admin', name: '超级管理员' }], permissions: [],
    }] } }))
    await page.goto('/quotes')
    await expect(page.locator('tbody')).toContainText('formal-SKU-1')
    await page.getByRole('button', { name: '身份切换', exact: true }).click()
    await page.getByRole('dialog', { name: '身份切换与权限预览' }).getByRole('button', { name: /预览目标账号/ }).click()
    await expect(page.getByRole('button', { name: /预览：预览目标账号/ })).toBeVisible()
    const testTab = page.getByRole('region', { name: '报价工作台分类筛选' }).getByRole('button', { name: /^测试数据\s/ })
    if (actualOwner) {
      await expect(testTab).toBeVisible()
      await testTab.click()
      await expect(page.locator('tbody')).toContainText('test-SKU-1')
    } else {
      await expect(testTab).toHaveCount(0)
      expect(state.requests.every(url => !url.searchParams.has('scope'))).toBe(true)
    }
  })
}

test('quotation: personnel events remove rows and selection using authoritative scope results', async ({ page }) => {
  const state = await mockTestScopes(page, scopeWorkspaces[0])
  await page.goto('/quotes')
  await expect(page.locator('tbody')).toContainText('formal-SKU-1')
  await page.locator('tbody input[type=checkbox]').first().check()
  const before = state.requests.length
  state.formalCount = 0
  await page.evaluate(() => (window as unknown as { emitScopeQuote: (value: unknown) => void }).emitScopeQuote({
    action: 'updated', localId: 'formal-1', recordId: 'formal-1',
    quote: { localId: 'formal-1', status: '业务确认', quoterUnionId: 'changed-quoter' },
  }))
  await expect.poll(() => state.requests.length).toBeGreaterThan(before)
  await expect(page.locator('tbody')).not.toContainText('formal-SKU')
  await expect(page.getByText(/已选择 \d+ 条/)).toHaveCount(0)
  state.testCount = 1
  await page.getByRole('region', { name: '报价工作台分类筛选' }).getByRole('button', { name: /^测试数据\s/ }).click()
  await expect(page.locator('tbody')).toContainText('test-SKU-1')
})

test('production: personal views always return to the formal scope', async ({ page }) => {
  const state = await mockTestScopes(page, scopeWorkspaces[1])
  state.personal = true
  await page.goto('/production-orders?scope=test')
  await expect(page.locator('tbody')).toContainText('test-SKU-1')
  await page.getByRole('group', { name: '个人视图' }).getByRole('button', { name: '正式个人视图', exact: true }).click()
  await expect(page).not.toHaveURL(/scope=test/)
  await expect(page.locator('tbody')).toContainText('formal-SKU-1')
  await expect(page.getByRole('group', { name: '个人视图' }).getByRole('button', { name: '正式个人视图', exact: true })).toHaveAttribute('aria-pressed', 'true')
})

test('production: scope transitions keep the existing draft confirmation in both directions', async ({ page }) => {
  const f = await fixture(page)
  f.records[0].salesperson = { unionId: owner, name: '测试本人' }
  await page.addInitScript(({ key, version }) => {
    localStorage.setItem(key, JSON.stringify({ version, started: true, completed: true }))
  }, { key: productionOnboardingStorageKey(owner), version: PRODUCTION_ONBOARDING_VERSION })
  await page.route('**/api/auth/me', route => route.fulfill({ json: { user: {
    unionId: owner, name: '测试本人', roles: [{ code: 'sales', name: '业务员' }],
  } } }))
  await page.reload()
  await expect(page.locator('tbody')).toContainText('GSE2554-1')
  await (await edit(page, 'mabangOrder')).fill('未保存测试草稿')
  const bar = page.getByRole('region', { name: '生产状态筛选' })
  await bar.getByRole('button', { name: /^测试数据\s/ }).click()
  const dialog = page.getByRole('dialog', { name: '切换视图前保存业务数据' })
  await expect(dialog).toBeVisible()
  await expect(page).not.toHaveURL(/scope=test/)
  await dialog.getByRole('button', { name: '返回编辑', exact: true }).click()
  await bar.getByRole('button', { name: /^测试数据\s/ }).click()
  await dialog.getByRole('button', { name: '放弃并切换', exact: true }).click()
  await expect(page).toHaveURL(/scope=test/)
  await (await edit(page, 'mabangOrder')).fill('测试范围未保存草稿')
  await bar.getByRole('button', { name: /^大货(?:\s|$)/ }).click()
  await expect(dialog).toBeVisible()
  await expect(page).toHaveURL(/scope=test/)
  await dialog.getByRole('button', { name: '放弃并切换', exact: true }).click()
  await expect(page).not.toHaveURL(/scope=test/)
  expect(f.writes).toHaveLength(0)
})
