import { expect, test } from '@playwright/test'
import { mockScopedQuoteOperations } from './quote-test-scope-fixture'
import { mockTestScopes, scopeWorkspaces } from './test-record-scope-fixture'

test.setTimeout(60_000)
test.use({ trace: 'off' })

for (const scope of ['regular', 'test'] as const) {
  test(`${scope}: anonymous SSE scope changes remove old rows and selection`, async ({ page }) => {
    const state = await mockTestScopes(page, scopeWorkspaces[0])
    await page.goto('/quotes' + (scope === 'test' ? '?scope=test' : ''))
    const prefix = scope === 'test' ? 'test' : 'formal'
    await expect(page.locator('tbody')).toContainText(`${prefix}-SKU-1`)
    await expect.poll(() => page.evaluate(() => (window as unknown as { scopeStreamUrls: string[] }).scopeStreamUrls.at(-1))).toBe(
      '/api/quotes/events' + (scope === 'test' ? '?scope=test' : ''),
    )
    await page.locator('tbody tr > td:first-child input[type=checkbox]').first().check()
    const before = state.requests.length
    if (scope === 'test') state.testCount = 0
    else state.formalCount = 0
    await page.evaluate(() => (window as unknown as { emitScopeQuote: (data: unknown, name: string) => void }).emitScopeQuote({}, 'quote.scope_changed'))
    await expect.poll(() => state.requests.length).toBeGreaterThan(before)
    await expect(page.locator('tbody')).not.toContainText(`${prefix}-SKU`)
    await expect(page.getByText(/已选择 \d+ 条/)).toHaveCount(0)
  })

  test(`${scope}: a scope event rejects a pending select-all from before the change`, async ({ page }) => {
    const state = await mockTestScopes(page, scopeWorkspaces[0])
    const prefix = scope === 'test' ? 'test' : 'formal'
    let release!: () => void
    let requested = false
    const delayed = new Promise<void>(resolve => { release = resolve })
    await page.route('**/api/quotes?**', async route => {
      if (new URL(route.request().url()).searchParams.get('idsOnly') !== '1') return route.fallback()
      requested = true
      await delayed
      return route.fulfill({ json: { ids: Array.from({ length: 12 }, (_, i) => `${prefix}-${i + 1}`), total: 12 } })
    })
    await page.goto('/quotes' + (scope === 'test' ? '?scope=test' : ''))
    await expect(page.locator('tbody')).toContainText(`${prefix}-SKU-1`)
    const select = page.locator('[data-workspace-select-all=quote]')
    await select.click()
    await select.click()
    await expect.poll(() => requested).toBe(true)
    try {
      const before = state.requests.length
      if (scope === 'test') state.testCount = 0
      else state.formalCount = 0
      await page.evaluate(() => (window as unknown as { emitScopeQuote: (data: unknown, name: string) => void }).emitScopeQuote({}, 'quote.scope_changed'))
      await expect.poll(() => state.requests.length).toBeGreaterThan(before)
      await expect(page.locator('tbody')).not.toContainText(`${prefix}-SKU`)
      release()
      await expect(select).not.toHaveAttribute('aria-busy', 'true')
      await expect(page.getByText(/已选择 \d+ 条/)).toHaveCount(0)
    } finally { release() }
  })

  for (const sourceType of ['quote', 'labor'] as const) {
    test(`${scope}: list export and batch ${sourceType} synchronization use the selected range`, async ({ page }) => {
      const f = await mockScopedQuoteOperations(page, scope)
      await page.goto('/quotes' + (scope === 'test' ? '?scope=test' : ''))
      await expect(page.locator('tbody')).toContainText(scope === 'test' ? 'test-SKU-1' : 'formal-SKU-1')
      await page.locator('tbody tr > td:first-child input[type=checkbox]').first().check()
      const download = page.waitForEvent('download')
      await page.getByRole('button', { name: '导出Excel', exact: true }).click()
      await download
      await page.getByRole('button', { name: '同步报价', exact: true }).click()
      const candidates = page.getByRole('dialog', { name: '选择批量同步来源' })
      await expect(candidates).toBeVisible()
      if (sourceType === 'labor') await candidates.getByRole('button', { name: '工费审核', exact: true }).click()
      await candidates.getByRole('button', { name: '选择BJ202611139999', exact: true }).click()
      const confirmation = page.getByRole('dialog', { name: '确认批量同步报价' })
      await confirmation.getByRole('button', { name: '确认同步 1 条', exact: true }).click()
      await expect(page.getByRole('dialog', { name: '批量同步结果' })).toContainText('已成功同步 1 条')
      for (const path of ['/export', '/batch-sync/preview', '/sync-candidates', '/sync-drafts', '/sync-drafts/apply']) {
        const calls = f.calls.filter(call => call.path.endsWith(path))
        expect(calls.length, path).toBeGreaterThan(0)
        expect(calls.every(call => call.scope === (scope === 'test' ? 'test' : null)), path).toBe(true)
      }
      expect(f.calls.find(call => call.path.endsWith('/sync-drafts'))!.body).toEqual({ sourceRecordId: 'scope-source', sourceType })
    })

    test(`${scope}: bookmarked detail ${sourceType} sync and next use the server range and keep unsaved pricing`, async ({ page }, info) => {
      const f = await mockScopedQuoteOperations(page, scope)
      // A test detail has no scope hint; a regular detail deliberately has a wrong hint.
      await page.goto('/quotes/11111111-1111-4111-8111-111111111111' + (scope === 'regular' ? '?scope=test' : ''))
      await expect(page.getByLabel('足金金价')).toHaveValue('')
      await page.getByLabel('足金金价').fill('898.56')
      await page.getByRole('button', { name: '从其他报价同步', exact: true }).click()
      const candidates = page.getByRole('dialog', { name: '从其他报价同步' })
      if (sourceType === 'labor') await candidates.getByRole('button', { name: '工费审核', exact: true }).click()
      await candidates.getByRole('button', { name: '选择BJ202611139999', exact: true }).click()
      await expect(page.getByLabel('足金金价')).toHaveValue('898.56')
      await expect(page.getByLabel('倒模重量', { exact: true })).toHaveValue('8.6')
      f.state.failApply = true
      await page.getByRole('button', { name: '保存', exact: true }).click()
      await expect(page.getByRole('alert').filter({ hasText: '保存报价失败' })).toBeVisible()
      await expect(page.getByLabel('足金金价')).toHaveValue('898.56')
      await page.getByRole('button', { name: '保存', exact: true }).click()
      await expect(page.getByRole('status').filter({ hasText: '报价保存成功' })).toBeVisible()
      expect(f.state.applied).toBe(true)
      await page.getByRole('button', { name: '处理报价', exact: true }).click()
      await page.getByRole('dialog', { name: '处理报价' }).getByRole('button', { name: '确认通过', exact: true }).click()
      await expect(page).toHaveURL(new RegExp('/quotes/BJ202611130902' + (scope === 'test' ? '\\?scope=test' : '') + '$'))
      await expect(page.getByLabel('客户名称')).toHaveValue('下一条测试客户')
      expect(f.calls.filter(call => call.path === '/api/workflow/next')).toHaveLength(1)
      expect(f.calls.every(call => call.scope === (scope === 'test' ? 'test' : null))).toBe(true)
      await page.screenshot({ path: info.outputPath(`报价详情-${scope}-${sourceType}.png`) })
      await page.getByRole('button', { name: '返回列表', exact: true }).click()
      await expect(page).toHaveURL(new RegExp('/quotes' + (scope === 'test' ? '\\?scope=test' : '') + '$'))
    })
  }
}
