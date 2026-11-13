import { expect, test, type Page } from '@playwright/test'
import { openHeaderInbox } from './headerInbox'

type Failure = 'connection' | 'timeout' | 'response-too-large' | 'response-read' | 'backend' | 'gateway' | 'invalid-response-id'

async function fixture(page: Page, failure: Failure) {
  const state = { ids: [] as string[], writes: 0 }
  await page.addInitScript(({ failure }) => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: async (text: string) => { document.documentElement.dataset.copiedError = text },
    } })
    const originalTimeout = window.setTimeout.bind(window)
    if (failure === 'timeout') {
      window.setTimeout = ((handler, timeout, ...args) => originalTimeout(handler, timeout === 15_000 ? 200 : timeout, ...args)) as typeof window.setTimeout
    }
    if (failure === 'response-read') {
      const originalFetch = window.fetch.bind(window)
      window.fetch = async (input, init) => {
        const response = await originalFetch(input, init)
        if (String(input).endsWith('/api/labor-fee-confirmations/operation-trace') && init?.method === 'PUT') {
          return new Response(new ReadableStream({ start(controller) { controller.error(new TypeError('response stream interrupted')) } }), {
            status: response.status, headers: response.headers,
          })
        }
        return response
      }
    }
  }, { failure })
  await page.route('**/api/**', async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (path === '/api/auth/me') return route.fulfill({ json: { user: {
      unionId: 'operation-quoter', name: '通知测试报价员', roles: [{ code: 'quoter', name: '报价员' }],
    } } })
    if (path.endsWith('/events')) return route.fulfill({ contentType: 'text/event-stream', body: '' })
    if (path === '/api/labor-fee-confirmations/operation-trace') {
      if (request.method() === 'PUT') {
        state.writes++
        const requestId = request.headers()['x-aibj-request-id'] ?? ''
        state.ids.push(requestId)
        if (failure === 'connection') return route.abort('connectionreset')
        if (failure === 'timeout') {
          await new Promise(resolve => setTimeout(resolve, 450))
          return route.fulfill({ json: { ok: true } }).catch(() => undefined)
        }
        if (failure === 'response-too-large') return route.fulfill({
          headers: { 'x-request-id': requestId, 'content-length': String(8 * 1024 * 1024 + 1) }, body: '{}',
        })
        if (failure === 'response-read') return route.fulfill({ headers: { 'x-request-id': requestId }, json: { ok: true } })
        if (failure === 'gateway') return route.fulfill({ status: 502, contentType: 'text/html', body: '<html>gateway unavailable</html>' })
        if (failure === 'invalid-response-id') return route.fulfill({
          status: 400, headers: { 'x-request-id': 'invalid header request id' },
          json: { error: 'labor_save_failed', requestId: 'invalid\n<script>request-id</script>' },
        })
        return route.fulfill({ status: 400, headers: { 'x-request-id': requestId }, json: { error: 'labor_save_failed', requestId } })
      }
      return route.fulfill({ json: {
        id: 'operation-trace', feishuRecordId: 'operation-trace', sku: '通知编号核对款',
        customerName: '原客户', material: 'S925', style: '石位链-项链', laborType: '原始工费',
        laborStatus: '报价处理', contractStatus: '未下发', syncStatus: 'synced',
        quoter: { unionId: 'operation-quoter', name: '通知测试报价员' },
        productImages: [], packagingImages: [], logoImages: [], cadImages: [],
      } })
    }
    return route.fulfill({ json: { records: [], comments: [], notifications: [], unreadCount: 0, nextCursor: null, rows: [], initialized: true, active: null, periods: [] } })
  })
  await page.goto('/labor-fee/operation-trace')
  await page.getByLabel('客户名称', { exact: true }).fill('保留草稿')
  return state
}

for (const failure of ['connection', 'timeout', 'response-too-large', 'response-read', 'backend', 'gateway', 'invalid-response-id'] as const) {
  test(`operation notification preserves and copies the sent request ID after ${failure}`, async ({ page }, info) => {
    const state = await fixture(page, failure)
    await page.getByRole('button', { name: '保存', exact: true }).click()
    const toast = page.locator('[data-operation-toast]').getByRole('alert').filter({ hasText: '保存工费失败' })
    await expect(toast).toBeVisible()
    expect(state.writes).toBe(1)
    expect(state.ids[0]).toMatch(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i)
    await expect(toast).toContainText(state.ids[0])
    await expect(toast).not.toContainText('invalid')
    await expect(toast).not.toContainText('<script>')
    await expect(page.getByLabel('客户名称', { exact: true })).toHaveValue('保留草稿')
    await expect(page.getByRole('status', { name: '保存状态', exact: true })).toContainText('保存未完成')
    await toast.getByRole('button', { name: '复制报错', exact: true }).click()
    await expect(toast.getByRole('status')).toContainText('已复制')
    expect(await page.locator('html').getAttribute('data-copied-error')).toContain(state.ids[0])
    expect(await page.locator('html').getAttribute('data-copied-error')).toContain('通知编号核对款')

    const inbox = await openHeaderInbox(page)
    const operation = inbox.getByRole('article').filter({ hasText: '保存工费' })
    await expect(operation).toContainText(state.ids[0])
    await operation.getByRole('button', { name: '复制报错', exact: true }).click()
    await expect(operation.getByRole('status')).toContainText('已复制')
    expect(await page.locator('html').getAttribute('data-copied-error')).toContain(state.ids[0])
    expect(await page.locator('html').getAttribute('data-copied-error')).not.toContain('invalid')
    expect(state.writes).toBe(1)
    await page.screenshot({ path: info.outputPath(`operation-${failure}.png`), animations: 'disabled' })
  })
}

test('operation notification keeps the ID and draft when clipboard permission is denied', async ({ page }, info) => {
  const state = await fixture(page, 'backend')
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: async () => { throw new Error('clipboard permission denied') },
    } })
  })
  await page.getByRole('button', { name: '保存', exact: true }).click()
  const toast = page.locator('[data-operation-toast]').getByRole('alert').filter({ hasText: '保存工费失败' })
  await expect(toast).toBeVisible()
  await expect(toast).toContainText(state.ids[0])
  await toast.getByRole('button', { name: '复制报错', exact: true }).click()
  await expect(toast.getByRole('status')).toContainText('复制失败，请选中报错文字复制')
  await expect(toast).toContainText(state.ids[0])
  await expect(page.getByLabel('客户名称', { exact: true })).toHaveValue('保留草稿')
  expect(state.writes).toBe(1)
  await page.screenshot({ path: info.outputPath('operation-copy-denied.png'), animations: 'disabled' })
})
