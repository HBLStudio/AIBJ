import { expect, test } from '@playwright/test'
import { fixture } from './production-table-fixture'
import { normalizeProductionView } from '../web/src/productionSavedViews'
import { productionFields } from '../web/src/productionWorkspaceTypes'

test('push time migrates old layouts, displays Beijing time, is readonly and honors hiding after refresh', async ({ page }, info) => {
  const f = await fixture(page, 'sales', false, false, ['sku', 'createdAt', 'updatedAt', 'pushedAt'])
  Object.assign(f.records[0], { pushedAt: '2026-11-12T02:03:04Z', updatedAt: '2026-11-12T08:00:00Z' })
  await page.addInitScript(order => {
    if (!localStorage.getItem('push-time-layout-seeded')) {
      const columns = { order, visible: ['sku', 'createdAt', 'updatedAt'], frozen: ['sku'], widths: {} }
      localStorage.setItem('aibj.production-public-columns.v1.sales', JSON.stringify({ columns, pending: true }))
      localStorage.setItem('push-time-layout-seeded', 'true')
    }
  }, productionFields.map(field => field.id).filter(id => id !== 'pushedAt'))
  await page.reload()
  const first = page.locator('.production-workspace-table tbody tr').first()
  const pushed = first.locator('[data-production-field="pushedAt"]')
  await expect(pushed).toHaveText('2026-11-12 10:03:04')
  await expect(first.locator('[data-production-field="updatedAt"]')).toHaveText('2026-11-12 16:00:00')
  await expect(page.locator('.production-workspace-table tbody tr').nth(1).locator('[data-production-field="pushedAt"]')).toHaveText('—')
  await pushed.scrollIntoViewIfNeeded()
  await pushed.dblclick()
  const viewer = pushed.locator('textarea')
  await expect(viewer).toHaveAttribute('readonly', '')
  await expect(viewer).toHaveValue('2026-11-12 10:03:04')
  await viewer.press('Escape')
  await pushed.click()
  await page.keyboard.press('Delete')
  await expect(pushed).toHaveText('2026-11-12 10:03:04')
  expect(f.writes).toHaveLength(0)
  await page.screenshot({ path: info.outputPath('production-pushed-at.png') })
  await page.getByRole('button', { name: '字段配置', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '字段配置', exact: true })
  for (const label of ['产品确认结果', '更新时间', '业务指派跟单时间', '记录编号']) {
    await expect(dialog.getByRole('button', { name: '定位' + label + '列', exact: true })).toHaveCount(1)
  }
  await dialog.getByRole('textbox', { name: '搜索字段' }).fill('时间')
  for (const label of ['创建时间', '更新时间', '业务指派跟单时间']) {
    await expect(dialog.getByRole('button', { name: '隐藏' + label, exact: true })).toBeVisible()
  }
  await dialog.getByRole('button', { name: '隐藏业务指派跟单时间', exact: true }).click()
  await page.keyboard.press('Escape')
  await expect(pushed).toHaveCount(0)
  await expect.poll(() => f.publicColumns()?.visible).not.toContain('pushedAt')
  await page.reload()
  await expect(first.locator('[data-production-field="createdAt"]')).toBeVisible()
  await expect(pushed).toHaveCount(0)
})


for (const role of ['sales', 'order_follower', 'design_dev']) {
  test(`${role} preserves manual and personal sort choices across public-view transitions`, async ({ page }) => {
    const requests: URL[] = []
    page.on('request', request => {
      const url = new URL(request.url())
      if (url.pathname === '/api/production-workspace') requests.push(url)
    })
    const f = await fixture(page, role, false, false, ['sku', 'createdAt', 'pushedAt'])
    expect(requests.at(-1)?.searchParams.has('sortScope')).toBe(false)
    await page.route('**/api/production-workspace/personal-views', route => route.fulfill({ json: {
      views: [{ id: 'personal-ascending', name: '我的时间顺序', state: normalizeProductionView({ sort: { field: 'pushedAt', direction: 'asc' } }) },
        { id: 'personal-neutral', name: '我的无排序视图', state: normalizeProductionView({}) }], maxViews: 20,
    } }))
    await page.reload()
    await page.getByRole('button', { name: '我的时间顺序', exact: true }).click()
    await expect.poll(() => requests.at(-1)?.searchParams.get('sortScope')).toBe('personal')
    expect(requests.at(-1)?.searchParams.get('sortField')).toBe('pushedAt')
    expect(requests.at(-1)?.searchParams.get('sortDirection')).toBe('asc')
    await page.getByRole('button', { name: '我的无排序视图', exact: true }).click()
    await expect.poll(() => requests.at(-1)?.searchParams.has('sortField')).toBe(false)
    expect(requests.at(-1)?.searchParams.get('sortScope')).toBe('personal')
    await page.getByRole('button', { name: /^全部\s/ }).click()
    await expect.poll(() => requests.at(-1)?.searchParams.has('sortScope')).toBe(false)
    await page.goto('/production-orders?sortField=createdAt&sortDirection=asc')
    await expect(page.getByRole('group', { name: '已应用筛选和排序', exact: true })).toContainText('创建时间：升序')
    await page.getByRole('button', { name: '清除创建时间排序', exact: true }).click()
    await expect.poll(() => requests.at(-1)?.searchParams.has('sortField')).toBe(false)
    expect(f.writes).toHaveLength(0)
  })
}
