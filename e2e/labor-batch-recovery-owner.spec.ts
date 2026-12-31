import { expect, test, type Page, type Route } from '@playwright/test'
import { clickWorkspaceOperation } from './workspace-operation-menu'

const storageKey = 'aibj.labor-batch-final.v1:recovery-owner-boss'
const retry = (page: Page) => page.getByRole('button', { name: '重试未完成修改', exact: true })

async function fixture(page: Page, unavailableStorage = false, holdReplay = false) {
  const posts: Record<string, unknown>[] = []
  const receipts = new Map<string, { results: Array<{ recordId: string; ok: boolean }> }>()
  let price = 10
  let oldRequest: Route | undefined
  let replayRequest: Route | undefined
  let oldRefresh: Route | undefined
  let holdRefresh = false
  await page.addInitScript(({ storageKey, unavailableStorage }) => {
    localStorage.setItem('aibj.operation-settings.v1', JSON.stringify({ autoGuide: false }))
    let completions = 0
    Object.defineProperty(window, '__laborBatchCompletions', { get: () => completions })
    window.addEventListener('aibj:notifications-changed', () => { completions++ })
    if (unavailableStorage) {
      for (const name of ['getItem', 'setItem', 'removeItem'] as const) {
        const original = Storage.prototype[name]
        Storage.prototype[name] = function (key: string, value?: string) {
          if (key === storageKey) throw new DOMException('Storage unavailable', 'SecurityError')
          return original.call(this, key, value!)
        }
      }
    }
  }, { storageKey, unavailableStorage })
  const list = () => ({
    records: [{
      id: 'labor-owner', feishuRecordId: 'rec-owner', sku: 'SKU-OWNER', laborStatus: '老板审核',
      finalPrice: price, finalAmount: price, finalPlateFee: 2, quantity: '1', syncStatus: 'synced',
    }],
    summary: { total: 1, byStatus: { 老板审核: 1 } }, total: 1,
  })
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/auth/me') return route.fulfill({ json: {
      user: { unionId: 'recovery-owner-boss', name: '恢复测试', roles: [{ code: 'boss', name: '老板' }] },
    } })
    if (path === '/api/labor-fee-confirmations/batch/final-results') {
      const body = route.request().postDataJSON()
      posts.push(body)
      const key = String(body.requestId)
      if (!receipts.has(key)) {
        price += Number(body.finalPrice)
        receipts.set(key, { results: [{ recordId: 'labor-owner', ok: true }] })
      }
      if (posts.length === 1) { oldRequest = route; return }
      if (posts.length === 2 && holdReplay) { replayRequest = route; return }
      // B commits but loses its response, so its original key must remain recoverable.
      if (posts.length === 3) return route.abort('failed')
      return route.fulfill({ json: receipts.get(key) })
    }
    if (path === '/api/labor-fee-confirmations') {
      if (holdRefresh) { holdRefresh = false; oldRefresh = route; return }
      return route.fulfill({ json: list() })
    }
    return route.fulfill({ json: {} })
  })
  return {
    posts,
    price: () => price,
    hasOldRefresh: () => Boolean(oldRefresh),
    async releaseOld(ok: boolean) {
      holdRefresh = true
      await oldRequest!.fulfill({ json: { results: [{
        recordId: 'labor-owner', ok, ...(ok ? {} : { error: 'labor_status_changed' }),
      }] } })
    },
    async finishOldRefresh() { await oldRefresh!.fulfill({ json: list() }) },
    async finishReplay() { await replayRequest!.fulfill({ json: receipts.get(String(posts[1].requestId)) }) },
  }
}

async function submit(page: Page, amount: string) {
  await page.getByRole('checkbox', { name: '选择当前工费记录' }).check()
  await clickWorkspaceOperation(page, '修改', '批量修改核定工费、供应商版费与样品费')
  const dialog = page.getByRole('dialog', { name: '批量改终价/版费', exact: true })
  await dialog.getByLabel('核定工费', { exact: true }).fill(amount)
  await dialog.getByRole('button', { name: '核定工费增加' }).click()
  await dialog.getByRole('button', { name: '确认修改', exact: true }).click()
}

async function remount(page: Page) {
  await page.getByRole('link', { name: '经营概览', exact: true }).click()
  await expect(retry(page)).toHaveCount(0)
  await page.getByRole('link', { name: '工费管理', exact: true }).click()
}

for (const oldSuccess of [true, false]) {
  test(`late A progress and cleanup preserve B after remount, old success=${oldSuccess}`, async ({ page }) => {
    const f = await fixture(page)
    await page.goto('/labor-fee')
    await submit(page, '0.5')
    await expect.poll(() => f.posts.length).toBe(1)
    await expect(retry(page)).toBeDisabled()
    await remount(page)
    await retry(page).click()
    await expect(retry(page)).toHaveCount(0)
    expect(f.posts[1]).toEqual(f.posts[0])
    await submit(page, '0.75')
    await expect(retry(page)).toBeEnabled()
    const b = await page.evaluate((key) => sessionStorage.getItem(key), storageKey)
    expect(JSON.parse(b!).operations[0].body).toEqual(f.posts[2])
    const completions = await page.evaluate(() => Number(Reflect.get(window, '__laborBatchCompletions')))

    await f.releaseOld(oldSuccess)
    await expect.poll(f.hasOldRefresh).toBe(true)
    // Observe onProgress before the old execute's finally can clear storage.
    expect.soft(await page.evaluate((key) => sessionStorage.getItem(key), storageKey)).toBe(b)
    await f.finishOldRefresh()
    await expect.poll(() => page.evaluate(() => Number(Reflect.get(window, '__laborBatchCompletions')))).toBeGreaterThan(completions)
    expect(await page.evaluate((key) => sessionStorage.getItem(key), storageKey)).toBe(b)

    await page.reload()
    await retry(page).click()
    await expect(retry(page)).toHaveCount(0)
    expect(f.posts[3]).toEqual(f.posts[2])
    expect(f.price()).toBe(11.25)
    expect(await page.evaluate((key) => sessionStorage.getItem(key), storageKey)).toBeNull()
  })
}

test('storage unavailable still allows remount recovery and same-key replay', async ({ page }) => {
  const f = await fixture(page, true)
  await page.goto('/labor-fee')
  await submit(page, '0.5')
  await expect.poll(() => f.posts.length).toBe(1)
  await remount(page)
  await expect(retry(page)).toBeEnabled()
  await retry(page).click()
  await expect(retry(page)).toHaveCount(0)
  expect(f.posts[1]).toEqual(f.posts[0])
  await submit(page, '0.75')
  await expect(retry(page)).toBeEnabled()
  await f.releaseOld(true)
  await expect.poll(f.hasOldRefresh).toBe(true)
  const completions = await page.evaluate(() => Number(Reflect.get(window, '__laborBatchCompletions')))
  await f.finishOldRefresh()
  await expect.poll(() => page.evaluate(() => Number(Reflect.get(window, '__laborBatchCompletions')))).toBeGreaterThan(completions)
  await remount(page)
  await retry(page).click()
  await expect(retry(page)).toHaveCount(0)
  expect(f.posts[3]).toEqual(f.posts[2])
  expect(f.price()).toBe(11.25)
})

test('an old owner cannot clear recovery while the new owner replays the same request', async ({ page }) => {
  const f = await fixture(page, false, true)
  await page.goto('/labor-fee')
  await submit(page, '0.5')
  await expect.poll(() => f.posts.length).toBe(1)
  await remount(page)
  await retry(page).click()
  await expect.poll(() => f.posts.length).toBe(2)
  expect(f.posts[1]).toEqual(f.posts[0])
  const pending = await page.evaluate((key) => sessionStorage.getItem(key), storageKey)
  await f.releaseOld(true)
  await expect.poll(f.hasOldRefresh).toBe(true)
  const completions = await page.evaluate(() => Number(Reflect.get(window, '__laborBatchCompletions')))
  await f.finishOldRefresh()
  await expect.poll(() => page.evaluate(() => Number(Reflect.get(window, '__laborBatchCompletions')))).toBeGreaterThan(completions)
  expect.soft(await page.evaluate((key) => sessionStorage.getItem(key), storageKey)).toBe(pending)
  await expect(retry(page)).toBeDisabled()
  await f.finishReplay()
  await expect(retry(page)).toHaveCount(0)
  expect(f.price()).toBe(10.5)
  expect(await page.evaluate((key) => sessionStorage.getItem(key), storageKey)).toBeNull()
})
