import { expect, test } from '@playwright/test'
import { cell, fixture } from './production-table-fixture'

test('desktop production list has no detail links and row indexes switch comments', async ({ page }) => {
  const f = await fixture(page)
  await expect(page.getByRole('button', { name: /^查看生产单 / })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '查看详情', exact: true })).toHaveCount(0)
  await expect(page.locator('a[href^="/production-orders/"]')).toHaveCount(0)
  const drawer = page.getByRole('complementary', { name: '生产单评论区' })
  await page.locator('tbody tr').nth(0).locator('td').nth(1).click()
  await expect(drawer).toContainText(f.records[0]!.businessId)
  await page.locator('tbody tr').nth(1).locator('td').nth(1).click()
  await expect(drawer).toContainText(f.records[1]!.businessId)
  await expect(drawer).not.toContainText(f.records[0]!.businessId)
  await expect(page).toHaveURL(/\/production-orders$/)
  expect(f.writes).toEqual([])
})

test('desktop production legacy detail URLs return to list without loading details', async ({ page }) => {
  const f = await fixture(page)
  const identifiers = [f.records[0]!.id, f.records[0]!.businessId]
  const detailRequests: string[] = []
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname
    if (request.method() === 'GET' && identifiers.some((id) => path === '/api/production-workspace/' + id)) detailRequests.push(path)
  })
  for (const id of identifiers) {
    await page.goto('/production-orders/' + id)
    await expect(page).toHaveURL(/\/production-orders$/)
    await expect(page.locator('tbody tr')).toHaveCount(6)
  }
  expect(detailRequests).toEqual([])
  expect(f.writes).toEqual([])
})

test('desktop production attachments stay in the list without full-detail navigation', async ({ page }) => {
  const f = await fixture(page)
  await cell(page, 'image').click({ position: { x: 2, y: 2 } })
  const chooserPromise = page.waitForEvent('filechooser')
  await cell(page, 'image').getByRole('button', { name: '上传 产品图 SC202610280001', exact: true }).click()
  expect((await chooserPromise).isMultiple()).toBe(true)
  await expect(page.getByRole('button', { name: '查看完整生产单', exact: true })).toHaveCount(0)
  await expect(page).toHaveURL(/\/production-orders$/)
  expect(f.writes).toEqual([])
})
