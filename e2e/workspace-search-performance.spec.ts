import { expect, test } from '@playwright/test'
import { mockUiWorkspaces, uiWorkspaces } from './ui-workspace-fixtures'

test.setTimeout(60_000)
for (const workspace of uiWorkspaces) {
  test(`${workspace.path}: Enter searches immediately; composition, clearing and reset avoid redundant requests`, async ({ page }) => {
    await mockUiWorkspaces(page, workspace.api)
    const queries: string[] = []
    page.on('request', request => {
      const url = new URL(request.url())
      if (url.pathname === workspace.api && url.searchParams.has('pageSize')) queries.push(url.searchParams.get('query') ?? '')
    })
    await page.goto(workspace.path)
    const search = page.getByRole('textbox', { name: '搜索', exact: true })
    await expect(search).toBeVisible()
    await expect.poll(() => queries.length).toBeGreaterThan(0)
    await page.clock.install()
    await page.clock.pauseAt(new Date(Date.now() + 1000))
    queries.length = 0
    await search.fill('SKU-123')
    await page.clock.runFor(100)
    expect(queries).toEqual([])
    await search.press('Enter')
    await expect.poll(() => queries).toEqual(['SKU-123'])
    await page.clock.runFor(500)
    expect(queries).toEqual(['SKU-123'])

    queries.length = 0
    await search.dispatchEvent('compositionstart')
    await search.fill('供应')
    await page.clock.runFor(500)
    await search.press('Enter')
    expect(queries).toEqual([])
    await search.fill('供应商')
    await search.dispatchEvent('compositionend', { data: '商' })
    await page.clock.runFor(300)
    await expect.poll(() => queries).toEqual(['供应商'])

    queries.length = 0
    await search.fill('')
    await expect.poll(() => queries).toEqual([''])
    await search.fill('待撤销')
    await search.press('Escape')
    await page.clock.runFor(500)
    expect(queries).toEqual([''])
    await search.fill('待重置')
    await page.getByRole('button', { name: '重置筛选', exact: true }).click()
    await page.clock.runFor(500)
    await expect(search).toHaveValue('')
    // These two workspaces intentionally reload when resetting filters.
    expect(queries).toEqual(workspace.api === '/api/labor-fee-confirmations' || workspace.api === '/api/supplier-contracts' ? ['', ''] : [''])
    await page.clock.resume()
  })
}
