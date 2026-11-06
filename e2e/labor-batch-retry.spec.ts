import { expect, test, type Page } from '@playwright/test'

async function fixture(page: Page, losePriceResponse = false) {
  let price = 10
  let plate = 2
  let fail = true
  let loads = 0
  const posts: Record<string, unknown>[] = []
  const receipts = new Map<string, unknown>()
  await page.addInitScript(() => localStorage.setItem('aibj.operation-settings.v1', JSON.stringify({ autoGuide: false })))
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/auth/me') return route.fulfill({ json: { user: { unionId: 'retry-boss', name: '重试测试', roles: [{ code: 'boss', name: '老板' }] } } })
    if (path === '/api/labor-fee-confirmations/batch/final-results') {
      const body = route.request().postDataJSON()
      posts.push(body)
      const key = String(body.requestId)
      if (receipts.has(key)) return route.fulfill({ json: receipts.get(key) })
      if (body.finalPlateFee !== undefined && fail) return route.abort('failed')
      if (body.finalPrice !== undefined) price += body.finalPrice
      if (body.finalPlateFee !== undefined) plate = body.finalPlateFee
      const result = { ok: true, results: [{ recordId: 'labor-retry', ok: true }] }
      if (body.requestId) receipts.set(key, result)
      if (body.finalPrice !== undefined && losePriceResponse && fail) return route.abort('failed')
      return route.fulfill({ json: result })
    }
    if (path === '/api/labor-fee-confirmations') {
      loads++
      return route.fulfill({ json: {
        records: [{
          id: 'labor-retry', feishuRecordId: 'rec-retry', sku: 'SKU-RETRY', laborStatus: '老板审核',
          finalPrice: price, finalAmount: price, finalPlateFee: plate, quantity: '1', syncStatus: 'synced',
        }],
        summary: { total: 1, byStatus: { 老板审核: 1 } }, total: 1,
      } })
    }
    return route.fulfill({ json: {} })
  })
  return { posts, price: () => price, plate: () => plate, loads: () => loads, recover: () => { fail = false } }
}

for (const lost of [false, true]) test(`batch retry preserves keys and refreshes partial success, lost price response=${lost}`, async ({ page }) => {
  const f = await fixture(page, lost)
  await page.goto('/labor-fee')
  await page.getByRole('checkbox', { name: '选择当前工费记录' }).check()
  await page.getByRole('button', { name: '批量修改', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '批量修改', exact: true })
  await dialog.getByRole('spinbutton', { name: '最终价格', exact: true }).fill('0.5')
  await dialog.getByRole('button', { name: '最终价格增加' }).click()
  await dialog.getByRole('spinbutton', { name: '最终版费', exact: true }).fill('8')
  const before = f.loads()
  await dialog.getByRole('button', { name: '确认修改', exact: true }).click()
  await expect.poll(f.loads).toBeGreaterThan(before)
  await expect(page.getByRole('button', { name: '重试未完成修改', exact: true })).toBeEnabled()
  expect(f.price()).toBe(10.5)
  const originalPriceKey = f.posts[0].requestId
  expect(originalPriceKey).toEqual(expect.any(String))
  // A reload also has to retain the original operation, including an unknown response.
  await page.reload()
  f.recover()
  await page.getByRole('button', { name: '重试未完成修改', exact: true }).click()
  await expect.poll(f.plate).toBe(8)
  await expect(page.getByRole('button', { name: '重试未完成修改', exact: true })).toHaveCount(0)
  expect(f.price()).toBe(10.5)
  const pricePosts = f.posts.filter((body) => body.finalPrice !== undefined)
  expect(pricePosts).toHaveLength(lost ? 2 : 1)
  expect(pricePosts.every((body) => body.requestId === originalPriceKey)).toBe(true)
})
