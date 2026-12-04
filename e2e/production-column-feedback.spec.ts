import { expect, test, type Page } from '@playwright/test'
import { fixture } from './production-table-fixture'

async function timeoutColumns(page: Page, method: 'GET' | 'PUT', failures: number, timeoutMs = 300) {
  await page.addInitScript(({ method, failures, timeoutMs }) => {
    const originalFetch = window.fetch.bind(window)
    const originalTimeout = window.setTimeout.bind(window)
    window.setTimeout = ((handler, timeout, ...args) => originalTimeout(handler, timeout === 15_000 ? timeoutMs : timeout, ...args)) as typeof window.setTimeout
    let attempts = 0
    window.fetch = (input, init) => {
      if (String(input).endsWith('/api/production-workspace/public-columns') && (init?.method ?? 'GET') === method) {
        document.documentElement.dataset.columnAttempts = String(++attempts)
        if (attempts <= failures && document.documentElement.dataset.recoverColumns !== 'true') {
          document.documentElement.dataset.columnRequestId = new Headers(init?.headers).get('x-aibj-request-id') ?? ''
          return new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true })
          })
        }
      }
      return originalFetch(input, init)
    }
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: async (text: string) => { document.documentElement.dataset.copiedError = text },
    } })
  }, { method, failures, timeoutMs })
  await page.reload()
}

test('a transient column read timeout recovers without an error or a layout write', async ({ page }) => {
  const f = await fixture(page)
  await expect.poll(() => f.publicColumns()).toBeTruthy()
  const writes = f.publicColumnWrites.length
  // Development Strict Mode cancels the first mounted read before its timeout.
  await timeoutColumns(page, 'GET', 2)
  await expect(page.locator('html')).toHaveAttribute('data-column-attempts', '3')
  await expect(page.locator('html')).not.toHaveAttribute('data-column-request-id', '')
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('aibj.production-public-columns.v1.sales')!).pending)).toBe(false)
  await expect(page.locator('[data-operation-toast]').getByRole('alert')).toHaveCount(0)
  expect(f.publicColumnWrites).toHaveLength(writes)
  expect(f.writes).toHaveLength(0)
})

test('a column read failure separates the reason, request number and real retry button', async ({ page }, info) => {
  const f = await fixture(page)
  await expect.poll(() => f.publicColumns()).toBeTruthy()
  await timeoutColumns(page, 'GET', 20)
  const toast = page.locator('[data-operation-toast]').getByRole('alert')
  await expect(toast).toContainText('字段配置未能加载')
  await expect(toast).toContainText('读取字段配置超时，暂时沿用当前布局')
  await expect(toast).not.toContainText('未保存内容')
  await expect(page.locator('html')).toHaveAttribute('data-column-attempts', '3')
  const id = await page.locator('html').getAttribute('data-column-request-id')
  const metadata = toast.locator('[data-toast-request-id]')
  await expect(metadata).toContainText(id!)
  const detail = toast.locator('[data-toast-detail]')
  await expect(detail).not.toContainText(id!)
  const retry = toast.getByRole('button', { name: '重新加载', exact: true })
  const copy = toast.getByRole('button', { name: '复制报错', exact: true })
  const retryBounds = (await retry.boundingBox())!, copyBounds = (await copy.boundingBox())!
  expect(copyBounds.x).toBeGreaterThanOrEqual(retryBounds.x + retryBounds.width + 8)
  expect(retryBounds.height).toBeGreaterThanOrEqual(32)
  expect(copyBounds.height).toBeGreaterThanOrEqual(32)
  expect(await toast.evaluate(el => getComputedStyle(el).backgroundColor)).toBe('rgb(255, 255, 255)')
  const table = page.locator('table.production-workspace-table')
  const tableTop = (await table.boundingBox())!.y
  await copy.click()
  await expect(toast.getByRole('status')).toContainText('已复制')
  expect(await page.locator('html').getAttribute('data-copied-error')).toContain(id!)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.screenshot({ path: info.outputPath('column-read-failure.png') })
  await toast.screenshot({ path: info.outputPath('column-read-failure-card.png') })
  await page.evaluate(() => { document.documentElement.dataset.recoverColumns = 'true' })
  await retry.focus()
  await page.keyboard.press('Enter')
  await expect(toast).toHaveCount(0)
  expect((await table.boundingBox())!.y).toBe(tableTop)
  expect(f.writes).toHaveLength(0)
})

test('a column read connection failure keeps the current layout and reloads without a write', async ({ page }) => {
  const f = await fixture(page)
  await expect.poll(() => f.publicColumns()).toBeTruthy()
  const skuHeader = page.locator('[data-column-resize="sku"]')
  await skuHeader.press('ArrowRight')
  await expect.poll(() => Number((f.publicColumns()?.widths as Record<string, number> | undefined)?.sku ?? 0)).toBeGreaterThan(160)
  const writes = f.publicColumnWrites.length
  const skuEdge = (await skuHeader.boundingBox())!.x
  let failRead = true
  let lastRequestId = ''
  await page.route('**/api/production-workspace/public-columns', async route => {
    if (route.request().method() !== 'GET' || !failRead) return route.fallback()
    lastRequestId = (await route.request().headerValue('x-aibj-request-id')) ?? ''
    await route.abort('internetdisconnected')
  })
  await page.reload()
  const toast = page.locator('[data-operation-toast]').getByRole('alert')
  await expect(toast).toContainText('字段配置未能加载')
  await expect(toast).toContainText('连接中断，暂时沿用当前布局')
  await expect(toast).not.toContainText('未保存内容')
  expect(lastRequestId).toBeTruthy()
  await expect(toast.locator('[data-toast-request-id]')).toContainText(lastRequestId)
  expect((await skuHeader.boundingBox())!.x).toBe(skuEdge)
  failRead = false
  await toast.getByRole('button', { name: '重新加载', exact: true }).click()
  await expect(toast).toHaveCount(0)
  expect((await skuHeader.boundingBox())!.x).toBe(skuEdge)
  expect(f.publicColumnWrites).toHaveLength(writes)
  expect(f.writes).toHaveLength(0)
})

test('a column save timeout keeps the latest layout and waits for an explicit retry', async ({ page }, info) => {
  const f = await fixture(page)
  await expect.poll(() => f.publicColumns()).toBeTruthy()
  await timeoutColumns(page, 'PUT', 20)
  await page.locator('[data-column-resize="sku"]').press('ArrowRight')
  const toast = page.locator('[data-operation-toast]').getByRole('alert')
  await expect(toast).toContainText('字段配置保存异常')
  await expect(toast).toContainText('未收到保存结果')
  await expect(page.locator('html')).toHaveAttribute('data-column-attempts', '1')
  const cached = () => page.evaluate(() => JSON.parse(localStorage.getItem('aibj.production-public-columns.v1.sales')!) as { pending: boolean; columns: { widths: { sku: number } } })
  expect((await cached()).pending).toBe(true)
  const width = (await cached()).columns.widths.sku
  await page.waitForTimeout(700)
  await expect(page.locator('html')).toHaveAttribute('data-column-attempts', '1')
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
  await page.waitForTimeout(400)
  await expect(page.locator('html')).toHaveAttribute('data-column-attempts', '1')
  await page.screenshot({ path: info.outputPath('column-save-timeout.png') })
  await page.evaluate(() => { document.documentElement.dataset.recoverColumns = 'true' })
  await toast.getByRole('button', { name: '重试保存', exact: true }).click()
  await expect(toast).toHaveCount(0)
  await expect.poll(async () => (await cached()).pending).toBe(false)
  expect((await cached()).columns.widths.sku).toBe(width)
  expect(f.writes).toHaveLength(0)
})

test('refreshing after a save timeout checks the saved layout without silently resending it', async ({ page }) => {
  const f = await fixture(page)
  await expect.poll(() => f.publicColumns()).toBeTruthy()
  await timeoutColumns(page, 'PUT', 20)
  await page.locator('[data-column-resize="sku"]').press('ArrowRight')
  const toast = page.locator('[data-operation-toast]').getByRole('alert')
  await expect(toast).toContainText('未收到保存结果')
  const writes = f.publicColumnWrites.length
  await page.reload()
  await expect(toast).toContainText('上次字段配置保存未确认')
  await expect(page.locator('html')).not.toHaveAttribute('data-column-attempts')
  expect(f.publicColumnWrites).toHaveLength(writes)
  await page.evaluate(() => { document.documentElement.dataset.recoverColumns = 'true' })
  await toast.getByRole('button', { name: '重试保存', exact: true }).click()
  await expect(toast).toHaveCount(0)
  await expect.poll(() => f.publicColumnWrites.length).toBe(writes + 1)
  expect(f.writes).toHaveLength(0)
})

test('reloading a failed read keeps an uncertain save paused until the save retry', async ({ page }) => {
  const f = await fixture(page)
  await expect.poll(() => f.publicColumns()).toBeTruthy()
  await timeoutColumns(page, 'PUT', 20)
  await page.locator('[data-column-resize="sku"]').press('ArrowRight')
  const toast = page.locator('[data-operation-toast]').getByRole('alert')
  await expect(toast).toContainText('未收到保存结果')
  const writes = f.publicColumnWrites.length
  let failRead = true
  await page.route('**/api/production-workspace/public-columns', route => route.request().method() === 'GET' && failRead
    ? route.fulfill({ status: 500, json: { error: 'production_public_columns_unavailable' } }) : route.fallback())
  await page.reload()
  await expect(toast).toContainText('字段配置未能加载')
  failRead = false
  await toast.getByRole('button', { name: '重新加载', exact: true }).click()
  await expect(toast).toContainText('上次字段配置保存未确认')
  await expect(page.locator('html')).not.toHaveAttribute('data-column-attempts')
  expect(f.publicColumnWrites).toHaveLength(writes)
  await page.evaluate(() => { document.documentElement.dataset.recoverColumns = 'true' })
  await toast.getByRole('button', { name: '重试保存', exact: true }).click()
  await expect(toast).toHaveCount(0)
  await expect.poll(() => f.publicColumnWrites.length).toBe(writes + 1)
  expect(f.writes).toHaveLength(0)
})

test('refreshing while a save is still pending preserves the latest layout without resending', async ({ page }) => {
  const f = await fixture(page)
  await expect.poll(() => f.publicColumns()).toBeTruthy()
  await timeoutColumns(page, 'PUT', 20, 3000)
  await page.locator('[data-column-resize="sku"]').press('ArrowRight')
  await expect(page.locator('html')).toHaveAttribute('data-column-attempts', '1')
  const toast = page.locator('[data-operation-toast]').getByRole('alert')
  await expect(toast).toHaveCount(0)
  const writes = f.publicColumnWrites.length
  await page.reload()
  await expect(toast).toContainText('上次字段配置保存未确认')
  await expect(page.locator('html')).not.toHaveAttribute('data-column-attempts')
  expect(f.publicColumnWrites).toHaveLength(writes)
  await page.evaluate(() => { document.documentElement.dataset.recoverColumns = 'true' })
  await toast.getByRole('button', { name: '重试保存', exact: true }).click()
  await expect(toast).toHaveCount(0)
  await expect.poll(() => f.publicColumnWrites.length).toBe(writes + 1)
  expect(f.writes).toHaveLength(0)
})
