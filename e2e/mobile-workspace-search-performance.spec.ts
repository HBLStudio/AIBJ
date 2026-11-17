import { expect, test } from '@playwright/test'
import { mockTestScopes, scopeWorkspaces } from './test-record-scope-fixture'

test.use({ viewport: { width: 390, height: 844 } })
test.setTimeout(60_000)

for (const workspace of scopeWorkspaces.filter(item => item.key !== 'production')) {
  test(`${workspace.key}: mobile composition waits 240ms, Enter and clearing commit immediately`, async ({ page }) => {
    const state = await mockTestScopes(page, workspace)
    await page.goto(workspace.path)
    const list = page.getByRole('list', { name: /列表$/ })
    await expect(list).toContainText('formal-SKU-1')
    const search = page.getByRole('searchbox')
    await page.clock.install()
    await page.clock.pauseAt(new Date(Date.now() + 1000))
    state.requests.length = 0

    await search.dispatchEvent('compositionstart')
    await search.fill('供应')
    await page.clock.runFor(1000)
    await search.press('Enter')
    expect(state.requests).toHaveLength(0)
    await search.fill('供应商')
    await search.dispatchEvent('compositionend', { data: '商' })
    await page.clock.runFor(239)
    expect(state.requests).toHaveLength(0)
    await page.clock.runFor(1)
    await expect.poll(() => state.requests.map(url => url.searchParams.get('query'))).toEqual(['供应商'])
    await expect(list).toHaveAttribute('aria-busy', 'false')

    state.requests.length = 0
    await search.fill('立即搜索')
    await search.press('Enter')
    await expect.poll(() => state.requests.map(url => url.searchParams.get('query'))).toEqual(['立即搜索'])
    await expect(list).toHaveAttribute('aria-busy', 'false')
    await page.clock.runFor(500)
    expect(state.requests).toHaveLength(1)
    await search.fill('')
    await expect.poll(() => state.requests.map(url => url.searchParams.get('query'))).toEqual(['立即搜索', null])
    await page.clock.runFor(500)
    expect(state.requests).toHaveLength(2)
  })

  test(`${workspace.key}: mobile pagination and refresh bypass search delay and discard late reads`, async ({ page }) => {
    const state = await mockTestScopes(page, workspace)
    state.formalCount = 24
    await page.goto(workspace.path + '?query=已有条件')
    const list = page.getByRole('list', { name: /列表$/ })
    await expect(list).toContainText('formal-SKU-1')
    await page.clock.install()
    await page.clock.pauseAt(new Date(Date.now() + 1000))
    state.requests.length = 0
    await page.getByRole('button', { name: '加载更多', exact: true }).click()
    await expect.poll(() => state.requests.map(url => url.searchParams.get('page'))).toEqual(['2'])
    await expect(list).toContainText('formal-SKU-24')
    await page.getByRole('button', { name: /^刷新/ }).click()
    await expect.poll(() => state.requests.map(url => url.searchParams.get('page'))).toEqual(['2', '1'])
    await expect(list).not.toContainText('formal-SKU-24')

    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    let started = false, sent = false
    await page.route('**' + workspace.api + '?**', async route => {
      if (new URL(route.request().url()).searchParams.get('query') !== '慢查询') return route.fallback()
      started = true
      await gate
      await route.fulfill({ json: { quotes: [], records: [], total: 999 } })
      sent = true
    })
    try {
      const search = page.getByRole('searchbox')
      await search.fill('慢查询')
      await search.press('Enter')
      await expect.poll(() => started).toBe(true)
      await search.fill('快查询')
      await search.press('Enter')
      await expect(list).toContainText('formal-SKU-1')
      release()
      await expect.poll(() => sent).toBe(true)
      await expect(list).toContainText('formal-SKU-1')
      await expect(page.getByRole('status').filter({ hasText: '共 24 条记录' })).toBeVisible()
      await expect(page).toHaveURL(/query=/)
    } finally { release() }
  })
}
