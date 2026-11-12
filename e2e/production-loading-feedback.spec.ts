import { expect, test } from '@playwright/test'
import { fixture } from './production-table-fixture'

test('column loading and autosaving never add a status row above the production table', async ({ page }, testInfo) => {
  const f = await fixture(page)
  await expect.poll(() => f.publicColumns()).toBeTruthy()
  let releaseColumns!: () => void, releaseList!: () => void, releaseSave!: () => void
  const columnsPending = new Promise<void>(resolve => { releaseColumns = resolve })
  const listPending = new Promise<void>(resolve => { releaseList = resolve })
  const savePending = new Promise<void>(resolve => { releaseSave = resolve })
  let saveStarted = false
  await page.route('**/api/production-workspace/public-columns', async route => {
    if (route.request().method() === 'GET') await columnsPending
    else { saveStarted = true; await savePending }
    return route.fallback()
  })
  await page.route('**/api/production-workspace?**', async route => {
    await listPending
    return route.fallback()
  })
  await page.reload()
  const table = page.locator('table.production-workspace-table')
  await expect(page.getByRole('status').filter({ hasText: '正在加载生产单' })).toBeVisible()
  await expect(page.getByText('正在查询生产单…', { exact: true })).toHaveCount(0)
  await expect(page.getByText('正在同步个人字段配置…', { exact: true })).toHaveCount(0)
  await expect(page.getByRole('status').filter({ hasText: /正在.*生产单/ })).toHaveCount(1)
  await page.screenshot({ path: testInfo.outputPath('initial-loading.png') })
  releaseList()
  await expect(page.locator('tbody tr')).toHaveCount(6)
  const top = (await table.boundingBox())!.y
  releaseColumns()
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('aibj.production-public-columns.v1.sales')!).pending)).toBe(false)
  await expect.poll(async () => (await table.boundingBox())!.y).toBe(top)
  await page.locator('[data-column-resize="sku"]').press('ArrowRight')
  await expect.poll(() => saveStarted).toBe(true)
  await expect(page.getByText('正在自动保存字段配置…', { exact: true })).toHaveCount(0)
  await expect.poll(async () => (await table.boundingBox())!.y).toBe(top)
  await page.screenshot({ path: testInfo.outputPath('columns-autosaving.png') })
  releaseSave()
  await expect.poll(() => Number((f.publicColumns()!.widths as Record<string, number>).sku)).toBeGreaterThan(160)
  await expect.poll(async () => (await table.boundingBox())!.y).toBe(top)
  expect(f.writes).toHaveLength(0)
})
