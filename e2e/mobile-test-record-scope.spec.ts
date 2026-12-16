import { expect, test } from '@playwright/test'
import { mockTestScopes, owner, scopeWorkspaces } from './test-record-scope-fixture'

test.use({ viewport: { width: 390, height: 844 }, trace: 'off' })

for (const workspace of scopeWorkspaces.filter(item => item.key !== 'production')) {
  test(`${workspace.key}: mobile test entry preserves scope through search, workflow, paging, detail and return`, async ({ page }, info) => {
    const state = await mockTestScopes(page, workspace)
    state.testCount = 24
    await page.route('**/api/**', route => {
      const path = new URL(route.request().url()).pathname
      if (!path.startsWith(workspace.api + '/') || path.slice(workspace.api.length + 1).includes('/')) return route.fallback()
      return route.fulfill({ json: {
        recordScope: 'test', businessId: 'test-1', id: 'test-1', localId: 'test-1', feishuRecordId: null,
        productionQuoteId: 'test-pq', sku: 'test-SKU-1', item: '手机测试详情', material: 'S925', style: '戒指',
        status: '业务确认', laborStatus: '报价处理', contractStatus: '未下发', quantity: '12',
        productionRequirements: '手机范围返回验收', salesperson: { unionId: owner, name: '本人' },
        productImages: [], packagingImages: [], logoImages: [], cadImages: [], images: [], canEdit: false,
      } })
    })
    await page.goto(workspace.path)
    const scope = page.getByRole('group', { name: '资料范围', exact: true })
    const testTab = scope.getByRole('button', { name: /^测试数据\s24$/ })
    await expect(testTab).toBeVisible()
    await testTab.click()
    await expect(testTab).toHaveAttribute('aria-pressed', 'true')
    await expect(scope.getByRole('button', { name: '全部', exact: true })).toHaveAttribute('aria-pressed', 'false')
    const list = page.getByRole('list', { name: /列表$/ })
    await expect(list).toContainText('test-SKU-1')
    await expect(list).not.toContainText('formal-SKU')
    await page.getByLabel('流程状态', { exact: true }).getByRole('button', { name: workspace.flow, exact: true }).click()
    const search = page.getByRole('searchbox')
    await search.fill('手机范围')
    await expect.poll(() => {
      const url = state.requests.at(-1)
      return [url?.searchParams.get('scope'), url?.searchParams.get('status'), url?.searchParams.get('query')]
    }).toEqual(['test', workspace.flow, '手机范围'])
    await page.getByRole('button', { name: '加载更多', exact: true }).click()
    await expect(list).toContainText('test-SKU-24')
    expect(state.requests.at(-1)?.searchParams.get('scope')).toBe('test')
    expect(state.requests.at(-1)?.searchParams.get('page')).toBe('2')
    await page.reload()
    await expect(testTab).toHaveAttribute('aria-pressed', 'true')
    await expect(search).toHaveValue('手机范围')
    await expect(page.getByLabel('流程状态', { exact: true }).getByRole('button', { name: workspace.flow, exact: true })).toHaveAttribute('aria-pressed', 'true')
    await list.locator('li').first().getByRole('button').click()
    await expect(page).toHaveURL(/\/test-1\?scope=test$/)
    await page.getByRole('button', { name: '返回列表', exact: true }).click()
    await expect(testTab).toHaveAttribute('aria-pressed', 'true')
    await expect(search).toHaveValue('手机范围')
    await expect(list).toContainText('test-SKU-1')
    await expect(page.getByRole('status').filter({ hasText: '共 24 条记录' })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.screenshot({ path: info.outputPath(`${workspace.key}-手机测试范围.png`) })
    await scope.getByRole('button', { name: '全部', exact: true }).click()
    await expect(page).not.toHaveURL(/scope=test/)
    await expect(list).toContainText('formal-SKU-1')
    await expect(list).not.toContainText('test-SKU')
  })

  test(`${workspace.key}: another mobile admin cannot restore test scope from a URL`, async ({ page }) => {
    const state = await mockTestScopes(page, workspace, 'another-admin')
    await page.goto(workspace.path + '?scope=test')
    await expect(page.getByRole('list', { name: /列表$/ })).toContainText('formal-SKU-1')
    await expect(page.getByRole('button', { name: /^测试数据(?:\s|$)/ })).toHaveCount(0)
    await expect(page).not.toHaveURL(/scope=test/)
    expect(state.requests.every(url => !url.searchParams.has('scope'))).toBe(true)
  })

  test(`${workspace.key}: mobile scope change hides old rows and discards an old refresh`, async ({ page }) => {
    const state = await mockTestScopes(page, workspace)
    await page.goto(workspace.path)
    const list = page.getByRole('list', { name: /列表$/ })
    await expect(list).toContainText('formal-SKU-1')
    let releaseOld!: () => void, releaseTest!: () => void
    let sent = false, delayed = false
    const oldGate = new Promise<void>(resolve => { releaseOld = resolve })
    await page.route('**' + workspace.api + '?**', async route => {
      const url = new URL(route.request().url())
      if (url.searchParams.has('scope')) return route.fallback()
      delayed = true
      await oldGate
      await route.fulfill({ json: { quotes: [], records: [], total: 0, testTotal: 12 } })
      sent = true
    })
    await page.getByRole('button', { name: /^刷新/ }).click()
    await expect.poll(() => delayed).toBe(true)
    state.delay = new Promise<void>(resolve => { releaseTest = resolve })
    try {
      await page.getByRole('group', { name: '资料范围', exact: true }).getByRole('button', { name: /^测试数据\s/ }).click()
      await expect(list).not.toContainText('formal-SKU')
      state.delay = null
      releaseTest()
      await expect(list).toContainText('test-SKU-1')
      releaseOld()
      await expect.poll(() => sent).toBe(true)
      await expect(list).toContainText('test-SKU-1')
      await expect(list).not.toContainText('formal-SKU')
    } finally { releaseOld(); releaseTest() }
  })
}

for (const actualOwner of [true, false]) {
  test(`mobile test eligibility follows the real session while previewing ${actualOwner ? 'another account' : 'the owner'}`, async ({ page }) => {
    const state = await mockTestScopes(page, scopeWorkspaces[0], actualOwner ? owner : 'another-admin')
    await page.route('**/api/admin/users', route => route.fulfill({ json: { users: [{
      unionId: actualOwner ? 'another-admin' : owner, name: '预览目标账号', isActive: true,
      roles: [{ code: 'super_admin', name: '超级管理员' }], permissions: [],
    }] } }))
    await page.goto('/quotes')
    await expect(page.getByRole('list', { name: /列表$/ })).toContainText('formal-SKU-1')
    await page.getByRole('button', { name: '身份切换', exact: true }).click()
    await page.getByRole('dialog', { name: '身份切换与权限预览' }).getByRole('button', { name: /预览目标账号/ }).click()
    const testTab = page.getByRole('button', { name: /^测试数据\s/ })
    if (actualOwner) {
      await expect(testTab).toBeVisible()
      await testTab.click()
      await expect(page.getByRole('list', { name: /列表$/ })).toContainText('test-SKU-1')
    } else {
      await expect(testTab).toHaveCount(0)
      expect(state.requests.every(url => !url.searchParams.has('scope'))).toBe(true)
    }
  })
}
