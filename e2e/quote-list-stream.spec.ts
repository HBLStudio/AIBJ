import { expect, test, type Page, type Route } from '@playwright/test'

declare global {
  interface Window {
    __quoteStream: { created: number; active: number; emit: (payload: unknown) => void }
  }
}

const row = {
  feishuRecordId: 'rec-stream', localId: 'local-stream', item: '实时刷新测试戒指',
  customer: '初始客户', sku: 'STREAM-TEST', style: '戒指', material: 'S925',
  status: '业务确认', amount: '¥1,280.00', image: null, recognitionStatus: '识别成功',
}

function listPayload(customer = '初始客户') {
  return { quotes: [{ ...row, customer }], total: 101, summary: { all: 101, businessConfirmation: 101, quoteReview: 0, approved: 0, returned: 0 } }
}

async function mockList(page: Page, handler: (route: Route) => Promise<void>) {
  await page.addInitScript(() => {
    const active = new Set<EventTarget>()
    const control = {
      created: 0,
      get active() { return active.size },
      emit: (payload: unknown) => {
        for (const source of active) source.dispatchEvent(new MessageEvent('quote.updated', { data: JSON.stringify(payload) }))
      },
    }
    window.__quoteStream = control
    class MockSource extends EventTarget {
      constructor() {
        super()
        control.created += 1
        active.add(this)
        queueMicrotask(() => { if (active.has(this)) this.dispatchEvent(new Event('open')) })
      }
      close() { active.delete(this) }
    }
    window.EventSource = MockSource as unknown as typeof EventSource
  })
  await page.route('**/api/auth/me', (route) => route.fulfill({ json: { user: {
    unionId: 'stream-sales-union', name: '测试业务员', roles: [{ code: 'sales', name: '业务员' }],
  } } }))
  await page.route('**/api/quotes?*', handler)
}

async function streamCount(page: Page) {
  return page.evaluate(() => window.__quoteStream.created)
}

test('retains one list subscription across search, pagination and retry and closes it on exit', async ({ page }) => {
  const requests: string[] = []
  let fail = false
  await mockList(page, async (route) => {
    requests.push(route.request().url())
    await route.fulfill(fail ? { status: 503, json: { error: 'database_not_configured' } } : { json: listPayload() })
  })
  await page.goto('/quotes')
  await expect(page.getByText('初始客户', { exact: true })).toBeVisible()
  const initialStreams = await streamCount(page)
  await page.getByRole('textbox', { name: '搜索', exact: true }).fill('新查询')
  await expect.poll(() => new URL(requests.at(-1)!).searchParams.get('query')).toBe('新查询')
  await expect(page.getByText('初始客户', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '下一页', exact: true }).click()
  await expect.poll(() => new URL(requests.at(-1)!).searchParams.get('page')).toBe('2')
  await expect(page.getByRole('group', { name: /第 2/ })).toBeVisible()
  fail = true
  await page.getByRole('textbox', { name: '搜索', exact: true }).fill('失败查询')
  await expect(page.getByRole('button', { name: '重试', exact: true })).toBeVisible()
  fail = false
  await page.getByRole('button', { name: '重试', exact: true }).click()
  await expect(page.getByRole('button', { name: '重试', exact: true })).toHaveCount(0)
  expect(await streamCount(page)).toBe(initialStreams)
  await expect.poll(() => page.evaluate(() => window.__quoteStream.active)).toBe(1)
  await page.getByRole('link', { name: '操作设置', exact: true }).click()
  await expect.poll(() => page.evaluate(() => window.__quoteStream.active)).toBe(0)
})

test('coalesces a burst of created events into one fresh list request', async ({ page }) => {
  let requests = 0
  let refreshed = false
  await mockList(page, async (route) => {
    requests += 1
    await route.fulfill({ json: listPayload(refreshed ? '合并刷新客户' : '初始客户') })
  })
  await page.goto('/quotes')
  await expect(page.getByText('初始客户', { exact: true })).toBeVisible()
  const before = requests
  refreshed = true
  await page.evaluate(() => {
    for (let i = 0; i < 20; i += 1) window.__quoteStream.emit({ recordId: `new-${i}`, action: 'created' })
  })
  await expect(page.getByText('合并刷新客户', { exact: true })).toBeVisible()
  expect(requests).toBe(before + 1)
})

test('refetches after an event invalidates an in-flight refresh', async ({ page }) => {
  let requests = 0
  let baseline: number | null = null
  let release!: () => void
  const held = new Promise<void>((resolve) => { release = resolve })
  await mockList(page, async (route) => {
    requests += 1
    const number = requests
    if (baseline !== null && number === baseline + 1) await held
    await route.fulfill({ json: listPayload(baseline !== null && number >= baseline + 2 ? '完整刷新客户' : '初始客户') }).catch(() => undefined)
  })
  try {
    await page.goto('/quotes')
    await expect(page.getByText('初始客户', { exact: true })).toBeVisible()
    baseline = requests
    await page.evaluate(() => window.__quoteStream.emit({ recordId: 'new-record', action: 'created' }))
    await expect.poll(() => requests).toBe(baseline + 1)
    await page.evaluate((quote) => window.__quoteStream.emit({ recordId: quote.feishuRecordId, quote: { ...quote, customer: '临时增量客户' } }), row)
    await expect(page.getByText('完整刷新客户', { exact: true })).toBeVisible()
    release()
    await expect(page.getByText('完整刷新客户', { exact: true })).toBeVisible()
    expect(requests).toBe(baseline + 2)
  } finally { release() }
})

test('keeps the newest search result when an older response finishes later', async ({ page }) => {
  let release!: () => void
  let staleFinished!: () => void
  const held = new Promise<void>((resolve) => { release = resolve })
  const staleDone = new Promise<void>((resolve) => { staleFinished = resolve })
  const requests: string[] = []
  await mockList(page, async (route) => {
    const query = new URL(route.request().url()).searchParams.get('query') || ''
    requests.push(query)
    if (query === '旧查询') await held
    await route.fulfill({ json: listPayload(query === '旧查询' ? '过期客户' : query === '新查询' ? '最新客户' : '初始客户') }).catch(() => undefined)
    if (query === '旧查询') staleFinished()
  })
  try {
    await page.goto('/quotes')
    await expect(page.getByText('初始客户', { exact: true })).toBeVisible()
    await page.getByRole('textbox', { name: '搜索', exact: true }).fill('旧查询')
    await expect.poll(() => requests.includes('旧查询')).toBe(true)
    await page.getByRole('textbox', { name: '搜索', exact: true }).fill('新查询')
    await expect(page.getByText('最新客户', { exact: true })).toBeVisible()
    release()
    await staleDone
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
    await expect(page.getByText('最新客户', { exact: true })).toBeVisible()
    await expect(page.getByText('过期客户', { exact: true })).toHaveCount(0)
  } finally { release() }
})
