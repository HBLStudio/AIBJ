import { expectWorkspaceCondition } from './workspace-condition-assertions'
import { expect, test } from '@playwright/test'
import { clickOpensNewTab, pressOpensNewTab } from './newTab'
import { expectMaterialStyleCell, expectQuoteListShortCellsCentered, expectWorkspaceIdentityColumnsFrozen } from './workspaceFreeze'
import { openWorkspaceFieldFilter, openWorkspaceFilterSortPanel } from './workspace-condition-assertions'

const userPayload = {
  user: {
    unionId: 'e2e-sales-union',
    name: '测试业务员',
    enName: null,
    email: 'sales@example.com',
    avatarUrl: null,
    roles: [{ code: 'sales', name: '业务员' }],
  },
}

const quoterPayload = {
  user: {
    ...userPayload.user,
    unionId: 'e2e-quoter-union',
    name: '测试报价员',
    email: 'quoter@example.com',
    roles: [{ code: 'quoter', name: '报价员' }],
  },
}

const quoteSearchPlaceholder = '搜索记录 ID、旧系统ID、SKU、客户名称、产品描述、款式或材质；多个关键词用空格分隔'
const quotePayload = {
  quotes: [{
    feishuRecordId: 'e2e-quote-001',
    localId: 'e2e-local-001',
    item: 'E2E 测试戒指',
    style: '戒指',
    customer: '测试客户',
    sku: 'GZR-E2E-1',
    material: 'S925',
    amount: '¥1,280.00',
    status: '业务确认',
    image: null,
    submittedAt: '2026-09-01T09:00:00.000Z',
    description: '报价列表交互测试记录',
    salesperson: '测试业务员',
    salespersonUnionId: 'e2e-sales-union',
    quoter: '测试报价员',
    quoterUnionId: 'e2e-quoter-union',
    recognitionStatus: '识别成功',
    recognitionStartedAt: '2026-09-01T08:59:00.000Z',
    recognitionCompletedAt: '2026-09-01T09:00:00.000Z',
  }],
  total: 1,
  summary: { all: 1, businessConfirmation: 1, quoteReview: 0, approved: 0, returned: 0 },
}

async function installQuoteEventSourceMock(page: Parameters<typeof test>[0]['page']) {
  await page.addInitScript(() => {
    let liveId = 0
    let nextId = 0
    let emitError: (() => void) | null = null
    let emitUpdated: ((data: string) => void) | null = null
    class MockEventSource extends EventTarget {
      readonly url: string
      readonly sourceId: number
      constructor(url: string) {
        super()
        this.url = url
        this.sourceId = ++nextId
        liveId = this.sourceId
        emitError = () => { this.dispatchEvent(new Event('error')) }
        emitUpdated = (data: string) => { this.dispatchEvent(new MessageEvent('quote.updated', { data })) }
        queueMicrotask(() => {
          if (liveId === this.sourceId) this.dispatchEvent(new Event('open'))
        })
      }
      close() {
        if (liveId !== this.sourceId) return
        liveId = 0
        emitError = null
        emitUpdated = null
      }
    }
    window.EventSource = MockEventSource as unknown as typeof EventSource
    Object.defineProperty(window, '__e2eEmitSseError', {
      configurable: true,
      value: () => {
        if (!emitError) return false
        emitError()
        return true
      },
    })
    Object.defineProperty(window, '__e2eEmitQuoteUpdated', {
      configurable: true,
      value: (data: string) => {
        if (!emitUpdated) return false
        emitUpdated(data)
        return true
      },
    })
  })
}

async function mockAuthenticatedList(page: Parameters<typeof test>[0]['page'], handler: (route: import('@playwright/test').Route) => Promise<void>, authPayload = userPayload) {
  await installQuoteEventSourceMock(page)
  const context = page.context()
  await context.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(authPayload) }))
  await context.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await context.route('**/api/quotes?*', handler)
}

async function emitSseError(page: Parameters<typeof test>[0]['page']) {
  const emitted = await page.evaluate(() => (
    window as Window & { __e2eEmitSseError?: () => boolean }
  ).__e2eEmitSseError?.() === true)
  expect(emitted).toBe(true)
}

async function emitQuoteUpdated(page: Parameters<typeof test>[0]['page'], payload: unknown) {
  const emitted = await page.evaluate((data) => (
    window as Window & { __e2eEmitQuoteUpdated?: (value: string) => boolean }
  ).__e2eEmitQuoteUpdated?.(data) === true, JSON.stringify(payload))
  expect(emitted).toBe(true)
}

test('hides batch submit review from quoters', async ({ page }) => {
  await mockAuthenticatedList(page, async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quotePayload) }), quoterPayload)

  await page.goto('/quotes')

  await expect(page.getByRole('button', { name: '提交审核' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '加急提交' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '加急', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '批量下单' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '导出Excel' })).toBeVisible()
  await expect(page.getByRole('button', { name: '导出Excel' })).toBeDisabled()
  await expect(page.getByRole('button', { name: '批量处理' })).toBeVisible()
  await expect(page.getByRole('button', { name: '同步报价' })).toBeVisible()
  await expect(page.getByLabel('批量报价操作').getByRole('button')).toHaveText(['导出Excel', '批量处理', '同步报价'])
  await expect(page.getByLabel('批量报价操作').getByRole('button').first()).toHaveClass(/border-\[#b9d8cf\]/)
  await expect(page.getByRole('button', { name: '新建报价' })).toHaveCount(0)
  await expect(page.getByRole('columnheader', { name: '操作' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /复制 e2e-quote-001/ })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /删除 e2e-quote-001/ })).toHaveCount(0)
})

test('marks urgent quote rows with coral fill and 加急 overlay on the product image', async ({ page }) => {
  const urgentQuote = {
    ...quotePayload.quotes[0],
    feishuRecordId: 'e2e-quote-urgent',
    localId: 'e2e-local-urgent',
    sku: 'GZR-URGENT',
    status: '报价审核',
    urgentAt: '2026-09-29T01:00:00.000Z',
  }
  const normalQuote = {
    ...quotePayload.quotes[0],
    sku: 'GZR-NORMAL',
    status: '报价审核',
  }
  await mockAuthenticatedList(page, async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      quotes: [urgentQuote, normalQuote],
      total: 2,
      summary: { all: 2, businessConfirmation: 0, quoteReview: 2, approved: 0, returned: 0 },
    }),
  }))

  await page.goto('/quotes')
  const urgentRow = page.locator('tr[data-urgent="true"]')
  await expect(urgentRow).toHaveCount(1)
  await expect(urgentRow).toContainText('GZR-URGENT')
  await expect(urgentRow).toHaveCSS('background-color', 'rgb(255, 247, 245)')
  const thumb = urgentRow.locator('[data-quote-list-thumb]')
  const mark = urgentRow.locator('[data-urgent-mark]')
  await expect(mark).toHaveText('加急')
  await expect(mark).toHaveCSS('background-color', 'rgb(212, 106, 84)')
  const thumbBox = await thumb.boundingBox()
  const markBox = await mark.boundingBox()
  expect(thumbBox).toBeTruthy()
  expect(markBox).toBeTruthy()
  expect(markBox!.x).toBeGreaterThanOrEqual(thumbBox!.x - 1)
  expect(markBox!.x + markBox!.width).toBeLessThanOrEqual(thumbBox!.x + thumbBox!.width + 1)
  expect(markBox!.y).toBeGreaterThanOrEqual(thumbBox!.y - 1)
  expect(markBox!.y + markBox!.height).toBeLessThanOrEqual(thumbBox!.y + thumbBox!.height + 1)
  await expect(page.locator('tr:not([data-urgent]) [data-urgent-mark]')).toHaveCount(0)
  await expect(page.getByRole('table').getByText('【加急】')).toHaveCount(0)
})

test('quote list data rows have no horizontal divider between rows', async ({ page }) => {
  const urgentQuote = {
    ...quotePayload.quotes[0],
    feishuRecordId: 'e2e-quote-urgent',
    localId: 'e2e-local-urgent',
    sku: 'GZR-URGENT',
    status: '报价审核',
    urgentAt: '2026-09-29T01:00:00.000Z',
  }
  const normalQuote = {
    ...quotePayload.quotes[0],
    sku: 'GZR-NORMAL',
    status: '报价审核',
  }
  await mockAuthenticatedList(page, async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      quotes: [urgentQuote, normalQuote],
      total: 2,
      summary: { all: 2, businessConfirmation: 0, quoteReview: 2, approved: 0, returned: 0 },
    }),
  }))

  await page.goto('/quotes')
  const dataRows = page.locator('tbody tr').filter({ has: page.getByRole('checkbox') })
  await expect(dataRows).toHaveCount(2)
  for (const row of await dataRows.all()) {
    await expect(row).toHaveCSS('border-top-width', '0px')
    const skuCell = row.locator('td').filter({ hasText: /GZR-/ })
    await expect(skuCell).toHaveCSS('border-top-width', '0px')
    const shadow = await row.evaluate((el) => getComputedStyle(el).boxShadow)
    expect(shadow.replace(/\s/g, '')).not.toMatch(/232,180,168/)
    expect(shadow.replace(/\s/g, '')).not.toMatch(/212,106,84/)
  }
})

test('hides batch review from sales', async ({ page }) => {
  await mockAuthenticatedList(page, async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quotePayload) }))

  await page.goto('/quotes')

  await expect(page.getByRole('button', { name: '批量处理' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '批量下单' })).toBeVisible()
  await expect(page.getByRole('button', { name: '导出Excel' })).toBeVisible()
  await expect(page.getByRole('button', { name: '导出Excel' })).toBeDisabled()
  await expect(page.getByRole('button', { name: '提交审核' })).toBeVisible()
  await expect(page.getByRole('button', { name: '同步报价' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '复制报价' })).toBeVisible()
  await expect(page.getByRole('button', { name: '删除报价' })).toBeVisible()
  await expect(page.getByLabel('批量报价操作').getByRole('button')).toHaveText(['导出Excel', '批量下单', '提交审核', '加急提交', '加急', '复制报价', '删除报价'])
  await expect(page.getByLabel('批量报价操作').getByRole('button', { name: '删除报价' })).toHaveCSS('color', 'rgb(96, 112, 120)')
  await expect(page.getByRole('button', { name: '新建报价' })).toHaveCSS('background-color', 'rgb(8, 127, 104)')
})

test('lets a salesperson export selected quotes as excel', async ({ page }) => {
  const exportBodies: unknown[] = []
  await mockAuthenticatedList(page, async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quotePayload) }))
  await page.route('**/api/quotes/export', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    exportBodies.push(route.request().postDataJSON())
    return route.fulfill({
      status: 200,
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      headers: {
        'content-disposition': "attachment; filename=\"quote-export.xlsx\"; filename*=UTF-8''%E6%8A%A5%E4%BB%B7%E5%AF%BC%E5%87%BA_20260914.xlsx",
      },
      body: Buffer.from('xlsx'),
    })
  })

  await page.goto('/quotes')
  const exportButton = page.getByRole('button', { name: '导出Excel' })
  await expect(exportButton).toBeDisabled()
  await page.getByRole('checkbox', { name: '选择报价 e2e-quote-001' }).check()
  await expect(page.getByText('已选择 1 条')).toBeVisible()
  await expect(exportButton).toBeEnabled()
  const downloadPromise = page.waitForEvent('download')
  await exportButton.click()
  const download = await downloadPromise
  expect(download.suggestedFilename()).toBe('报价导出_20260914.xlsx')
  await expect.poll(() => exportBodies.length).toBe(1)
  expect(exportBodies[0]).toEqual({ recordIds: ['e2e-quote-001'] })
  await expect(page.getByRole('status').filter({ hasText: '导出报价' })).toBeVisible()
})

test('lets a quoter export selected quotes with the same excel entry', async ({ page }) => {
  const exportBodies: unknown[] = []
  await mockAuthenticatedList(page, async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quotePayload) }), quoterPayload)
  await page.route('**/api/quotes/export', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    exportBodies.push(route.request().postDataJSON())
    return route.fulfill({
      status: 200,
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      headers: {
        'content-disposition': "attachment; filename=\"quote-export.xlsx\"; filename*=UTF-8''%E6%8A%A5%E4%BB%B7%E5%AF%BC%E5%87%BA_20260914.xlsx",
      },
      body: Buffer.from('xlsx'),
    })
  })

  await page.goto('/quotes')
  await page.getByRole('checkbox', { name: '选择报价 e2e-quote-001' }).check()
  const downloadPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: '导出Excel' }).click()
  const download = await downloadPromise
  expect(download.suggestedFilename()).toBe('报价导出_20260914.xlsx')
  await expect.poll(() => exportBodies.length).toBe(1)
  expect(exportBodies[0]).toEqual({ recordIds: ['e2e-quote-001'] })
})

test('lets a salesperson delete a returned quote from the list', async ({ page }) => {
  const returnedPayload = {
    ...quotePayload,
    quotes: [{
      ...quotePayload.quotes[0],
      status: '退回业务',
      canCopy: true,
      canDelete: true,
    }],
    summary: { all: 1, businessConfirmation: 0, quoteReview: 0, approved: 0, returned: 1 },
  }
  await mockAuthenticatedList(page, async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(returnedPayload) }))
  await page.route('**/api/quotes/batch-delete/preview', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ eligible: ['e2e-quote-001'], excludedCount: 0 }) })
  })

  await page.goto('/quotes')
  await expect(page.getByRole('table').getByText('退回业务')).toBeVisible()
  await expect(page.getByRole('button', { name: /删除 e2e-quote-001/ })).toBeVisible()
  await page.getByRole('checkbox', { name: '选择报价 e2e-quote-001' }).check()
  await page.getByRole('button', { name: '删除报价' }).click()
  await expect(page.getByRole('dialog', { name: '请确认操作' })).toContainText('确认删除 1 条报价吗？')
  await expect(page.getByText('已选记录中没有可删除的报价。')).toHaveCount(0)
})

test('renders quote records and refetches when a status card is selected', async ({ page }) => {
  const quoteRequests: string[] = []
  await mockAuthenticatedList(page, async (route) => {
    quoteRequests.push(route.request().url())
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quotePayload) })
  })

  await page.goto('/quotes')

  await expect(page.getByRole('heading', { name: '报价记录' })).toHaveCount(0)
  await expect(page.getByText('批量操作', { exact: true })).toHaveCount(0)
  await expect(page.getByText('标记已读', { exact: true })).toHaveCount(0)
  await expectMaterialStyleCell(page)
  await expectQuoteListShortCellsCentered(page)
  await expect(page.getByRole('columnheader', { name: '材质', exact: true })).toHaveCount(0)
  await expect(page.getByRole('columnheader', { name: '款式', exact: true })).toHaveCount(0)
  await expect(page.getByRole('columnheader', { name: /SKU/ })).toBeVisible()
  await expect(page.getByRole('columnheader', { name: '旧报价ID' })).toBeVisible()
  await expect(page.getByRole('columnheader', { name: '业务员' })).toBeVisible()
  await expect(page.getByRole('columnheader', { name: '报价员' })).toBeVisible()
  await expect(page.getByText('GZR-E2E-1', { exact: true })).toBeVisible()
  await expect(page.locator('tbody').getByText('测试报价员', { exact: true })).toBeVisible()
  await expect(page.getByText('报价列表交互测试记录')).toBeVisible()
  await page.getByRole('button', { name: /报价审核/ }).click()
  await expect.poll(() => quoteRequests.at(-1) ?? '').toContain('status=%E6%8A%A5%E4%BB%B7%E5%AE%A1%E6%A0%B8')
})

test('cleared quote search stays empty after reload', async ({ page }) => {
  const quoteRequests: string[] = []
  await mockAuthenticatedList(page, async (route) => {
    quoteRequests.push(route.request().url())
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quotePayload) })
  })

  await page.goto('/quotes')
  const search = page.getByPlaceholder(quoteSearchPlaceholder)
  await search.fill('recvv9RHrqPKBK')
  await expect.poll(() => quoteRequests.some((url) => new URL(url).searchParams.get('query') === 'recvv9RHrqPKBK')).toBe(true)
  const afterQueryCount = quoteRequests.length
  await search.fill('')
  await expect.poll(() => quoteRequests.length).toBeGreaterThan(afterQueryCount)
  expect(new URL(quoteRequests.at(-1)!).searchParams.get('query') || '').toBe('')
  await expect.poll(async () => {
    const raw = await page.evaluate(() => sessionStorage.getItem('aibj.workspace-list-view.v1.quotation'))
    if (!raw) return null
    try {
      return (JSON.parse(raw) as { query?: string }).query ?? null
    } catch {
      return null
    }
  }).toBe('')

  const beforeReload = quoteRequests.length
  await page.reload()
  await expect(page.getByPlaceholder(quoteSearchPlaceholder)).toHaveValue('')
  await expect.poll(() => quoteRequests.length).toBeGreaterThan(beforeReload)
  expect(new URL(quoteRequests.at(-1)!).searchParams.get('query') || '').toBe('')
})

test('ctrl+f focuses the quote list search instead of the browser find bar', async ({ page }) => {
  await mockAuthenticatedList(page, async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(quotePayload),
  }))

  await page.goto('/quotes')
  const search = page.getByPlaceholder(quoteSearchPlaceholder)
  await expect(search).toBeVisible()
  await search.evaluate((element) => (element as HTMLInputElement).blur())
  await expect(search).not.toBeFocused()
  await page.keyboard.press('Control+f')
  await expect(search).toBeFocused()
  await search.fill('recvv9RHrqPKBK')
  await search.evaluate((element) => (element as HTMLInputElement).blur())
  await expect(search).not.toBeFocused()
  await page.keyboard.press('Control+f')
  await expect(search).toBeFocused()
  await page.keyboard.type('sku')
  await expect(search).toHaveValue('sku')
})

test('escape clears the quote list search then blurs when empty', async ({ page }) => {
  await mockAuthenticatedList(page, async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(quotePayload),
  }))

  await page.goto('/quotes')
  const search = page.getByPlaceholder(quoteSearchPlaceholder)
  await search.fill('sku')
  await expect(search).toHaveValue('sku')
  await search.press('Escape')
  await expect(search).toHaveValue('')
  await expect(search).toBeFocused()
  await search.press('Escape')
  await expect(search).not.toBeFocused()
})

test('moves keyboard focus between quote rows with arrow keys', async ({ page }) => {
  await mockAuthenticatedList(page, async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      quotes: [
        quotePayload.quotes[0],
        {
          ...quotePayload.quotes[0],
          feishuRecordId: 'e2e-quote-002',
          localId: 'e2e-local-002',
          item: 'E2E 测试耳钉',
          sku: 'GZR-E2E-2',
        },
      ],
      total: 2,
      summary: { all: 2, businessConfirmation: 2, quoteReview: 0, approved: 0, returned: 0 },
    }),
  }))

  await page.goto('/quotes')
  const rows = page.locator('tbody tr:not([aria-hidden="true"])')
  await expect(rows).toHaveCount(2)
  await rows.nth(0).focus()
  await expect(rows.nth(0)).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(rows.nth(1)).toBeFocused()
  await page.keyboard.press('ArrowUp')
  await expect(rows.nth(0)).toBeFocused()
})

test('distinguishes quote business statuses with different badge colors', async ({ page }) => {
  const statuses = ['业务确认', '报价审核', '审核通过', '退回业务'] as const
  const colorByStatus = { 业务确认: /#2d6a7e/, 报价审核: /#8a5b13/, 审核通过: /#087f68/, 退回业务: /text-warning/ }
  await mockAuthenticatedList(page, async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      quotes: statuses.map((status, index) => ({
        ...quotePayload.quotes[0],
        feishuRecordId: `e2e-status-${index}`,
        localId: `e2e-status-local-${index}`,
        item: `状态色标 ${status}`,
        status,
        description: `${status} 色标`,
      })),
      total: statuses.length,
      summary: { all: 4, businessConfirmation: 1, quoteReview: 1, approved: 1, returned: 1 },
    }),
  }))

  await page.goto('/quotes')
  const table = page.locator('table')
  for (const status of statuses) {
    await expect(table.locator('[data-workspace-status]').filter({ has: page.locator(`[data-workspace-workflow-status][data-status="${status}"]`) })).toHaveClass(colorByStatus[status])
  }
})

test('shows a readable list error with request id and recovers on retry', async ({ page }) => {
  await mockAuthenticatedList(page, async (route) => {
    await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'database_not_configured', requestId: 'e2e-list-retry' }) })
  })

  await page.goto('/quotes')

  await expect(page.getByRole('alert')).toContainText('数据库未就绪，请稍后重试。')
  await expect(page.getByRole('alert')).toContainText('请求 ID：e2e-list-retry')
  await page.context().unroute('**/api/quotes?*')
  await page.context().route('**/api/quotes?*', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quotePayload) }))
  await page.getByRole('button', { name: '重试' }).click()
  await expectMaterialStyleCell(page)
})

test('opens a quote row with the keyboard', async ({ page }) => {
  await mockAuthenticatedList(page, async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quotePayload) }))
  await page.context().route('**/api/quotes/e2e-quote-001', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...quotePayload.quotes[0], feishuRecordId: 'e2e-quote-001', localId: 'e2e-local-001' }) }))

  await page.goto('/quotes')

  const row = page.locator('tbody tr').first()
  await expect(row).toBeVisible()
  await row.focus()
  const popup = await pressOpensNewTab(page, row, 'Enter')
  await expect(popup).toHaveURL(/\/quotes\/e2e-quote-001$/)
  await expect(page).toHaveURL(/\/quotes$/)
})

test('keeps row clicks opening details after selection and restores checks on return', async ({ page }) => {
  const batchPayload = {
    ...quotePayload,
    quotes: [
      quotePayload.quotes[0],
      { ...quotePayload.quotes[0], feishuRecordId: 'e2e-quote-002', localId: 'e2e-local-002', item: 'E2E 测试手链' },
    ],
    total: 2,
    summary: { all: 2, businessConfirmation: 2, quoteReview: 0, approved: 0, returned: 0 },
  }
  await mockAuthenticatedList(page, async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(batchPayload) }))
  await page.context().route('**/api/quotes/e2e-quote-001', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...batchPayload.quotes[0] }) }))

  await page.goto('/quotes')

  const firstRow = page.locator('tbody tr').nth(0)
  const secondRow = page.locator('tbody tr').nth(1)
  const firstCheckbox = firstRow.getByRole('checkbox', { name: '选择报价 e2e-quote-001' })
  const secondCheckbox = secondRow.getByRole('checkbox', { name: '选择报价 e2e-quote-002' })

  await firstCheckbox.check()
  await expect(page.getByText('已选择 1 条')).toBeVisible()
  await secondRow.locator('td').first().click({ position: { x: 4, y: 8 } })
  await expect(secondCheckbox).toBeChecked()
  await expect(page.getByText('已选择 2 条')).toBeVisible()
  await expect(page).toHaveURL(/\/quotes$/)

  await secondCheckbox.click()
  await expect(secondCheckbox).not.toBeChecked()
  await expect(page.getByText('已选择 1 条')).toBeVisible()
  await expect(page).toHaveURL(/\/quotes$/)

  const popup = await clickOpensNewTab(page, firstRow)
  await expect(popup).toHaveURL(/\/quotes\/e2e-quote-001$/)
  await expect(page).toHaveURL(/\/quotes$/)
  await expect(firstCheckbox).toBeChecked()
  await expect(page.getByText('已选择 1 条')).toBeVisible()

  await popup.getByRole('button', { name: '返回列表' }).click()
  await expect(popup).toHaveURL(/\/quotes/)
  await expect(popup.getByText('已选择 1 条')).toBeVisible()
  await expect(popup.getByRole('checkbox', { name: '选择报价 e2e-quote-001' })).toBeChecked()
  await expect(popup.getByRole('checkbox', { name: '选择报价 e2e-quote-002' })).not.toBeChecked()
})

test('keeps keyboard focus around the image preview dialog', async ({ page }) => {
  const imageQuotePayload = { ...quotePayload, quotes: [{ ...quotePayload.quotes[0], image: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==' }] }
  await mockAuthenticatedList(page, async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(imageQuotePayload) }))

  await page.goto('/quotes')

  const trigger = page.getByRole('button', { name: '放大查看 E2E 测试戒指 产品图' })
  await trigger.click()
  await expect(page.getByRole('dialog', { name: '图片预览' })).toBeVisible()
  await expect(page.getByRole('button', { name: '关闭图片预览' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: '图片预览' })).toHaveCount(0)
  await expect(trigger).toBeFocused()

  await trigger.click()
  await page.locator('.fixed.inset-0.z-\\[80\\]').click({ position: { x: 4, y: 4 } })
  await expect(page.getByRole('dialog', { name: '图片预览' })).toHaveCount(0)
  await expect(trigger).toBeFocused()
})

test('shows a side hover preview on list thumbnails and still opens the click viewer', async ({ page }) => {
  const pixel = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=='
  const imageQuotePayload = { ...quotePayload, quotes: [{ ...quotePayload.quotes[0], image: pixel }] }
  await mockAuthenticatedList(page, async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(imageQuotePayload) }))

  await page.goto('/quotes')
  const trigger = page.getByRole('button', { name: '放大查看 E2E 测试戒指 产品图' })
  await trigger.hover()
  const hoverPreview = page.locator('[data-image-hover-preview]')
  await expect(hoverPreview).toBeVisible()
  await expect(hoverPreview.locator('img')).toHaveAttribute('src', pixel)
  await expect(page.getByRole('dialog', { name: '图片预览' })).toHaveCount(0)

  await trigger.click()
  await expect(hoverPreview).toHaveCount(0)
  await expect(page.getByRole('dialog', { name: '图片预览' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: '图片预览' })).toHaveCount(0)
})

test('browses every product image from the quote list thumbnail', async ({ page }) => {
  const pixel = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
  const imageQuotePayload = {
    ...quotePayload,
    quotes: [{
      ...quotePayload.quotes[0],
      image: `${pixel}#front`,
      images: [
        { url: `${pixel}#front`, name: '正面.png' },
        { url: `${pixel}#side`, name: '侧面.png' },
      ],
    }],
  }
  await mockAuthenticatedList(page, async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(imageQuotePayload) }))

  await page.goto('/quotes')
  await page.getByRole('button', { name: '放大查看 E2E 测试戒指 产品图' }).click()
  const viewer = page.getByRole('dialog', { name: '图片预览' })
  await expect(viewer.getByRole('img', { name: '正面.png' })).toBeVisible()
  await expect(viewer.getByRole('button', { name: '下一张图片' })).toBeVisible()
  await viewer.getByRole('button', { name: '下一张图片' }).click()
  await expect(viewer.getByRole('img', { name: '侧面.png' })).toBeVisible()
})

test('shows CAD drawings in a separate configurable column with an existing layout', async ({ page }) => {
  const pixel = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=='
  const quote = quotePayload.quotes[0]
  await page.addInitScript(() => {
    const key = 'aibj.quote-table-columns.v4'
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({ order: ['status', 'image', 'sku'], hiddenIds: ['customer'] }))
  })
  await mockAuthenticatedList(page, async (route) => route.fulfill({ json: {
    ...quotePayload, total: 2,
    quotes: [{ ...quote, cadImages: [
      { url: `${pixel}#cad-front`, name: '正面CAD图.png' },
      { url: `${pixel}#cad-side`, name: '侧面CAD图.png' },
    ] }, { ...quote, feishuRecordId: 'e2e-quote-002', localId: 'e2e-local-002', sku: 'GZR-E2E-2', image: pixel }],
  } }))
  await page.goto('/quotes')
  const header = page.getByRole('columnheader', { name: 'CAD图', exact: true })
  await expect(header).toBeVisible()
  const headers = await page.locator('thead th').allTextContents()
  expect(headers.indexOf('CAD图')).toBe(headers.indexOf('材质·款式') + 1)
  await expect(page.getByRole('columnheader', { name: '客户名称', exact: true })).toHaveCount(0)
  await expect(page.getByLabel('无CAD图')).toHaveText('—')
  await expect(page.getByRole('button', { name: /放大查看.*产品图/ })).toHaveCount(1)
  await page.getByRole('button', { name: '查看CAD图（2张）' }).click()
  const viewer = page.getByRole('dialog', { name: '图片预览' })
  await expect(viewer.getByRole('img', { name: '正面CAD图.png' })).toHaveAttribute('src', `${pixel}#cad-front`)
  await viewer.getByRole('button', { name: '下一张图片' }).click()
  await expect(viewer.getByRole('img', { name: '侧面CAD图.png' })).toHaveAttribute('src', `${pixel}#cad-side`)
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '字段配置' }).click()
  await page.getByRole('button', { name: '隐藏CAD图' }).click()
  await page.reload()
  await expect(header).toHaveCount(0)
  await page.getByRole('button', { name: '字段配置' }).click()
  await page.getByRole('button', { name: '显示CAD图' }).click()
  await expect(header).toBeVisible()
})

test('zooms the image preview with the mouse wheel without scrolling the page', async ({ page }) => {
  const pixel = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=='
  const quotes = Array.from({ length: 10 }, (_, index) => ({
    ...quotePayload.quotes[0],
    feishuRecordId: `e2e-quote-${String(index + 1).padStart(3, '0')}`,
    localId: `e2e-local-${String(index + 1).padStart(3, '0')}`,
    item: index === 0 ? 'E2E 测试戒指' : `E2E 测试戒指 ${index + 1}`,
    image: pixel,
  }))
  await mockAuthenticatedList(page, async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      quotes,
      total: 10,
      summary: { all: 10, businessConfirmation: 10, quoteReview: 0, approved: 0, returned: 0 },
    }),
  }))

  await page.goto('/quotes')
  await page.getByRole('button', { name: '放大查看 E2E 测试戒指 产品图' }).click()
  const viewer = page.getByRole('dialog', { name: '图片预览' })
  await expect(viewer).toBeVisible()
  await expect(viewer.getByLabel('缩放比例')).toHaveValue('100')

  const row = page.locator('tbody tr').nth(2)
  const before = await row.evaluate((element) => {
    const rect = element.getBoundingClientRect()
    return { y: rect.y, scrollY: window.scrollY }
  })

  await page.locator('[data-image-viewer-viewport]').hover()
  await page.mouse.wheel(0, 240)
  await expect(viewer.getByLabel('缩放比例')).not.toHaveValue('100')

  const after = await row.evaluate((element) => {
    const rect = element.getBoundingClientRect()
    return { y: rect.y, scrollY: window.scrollY }
  })
  expect(after).toEqual(before)
})

test('manages quote columns as a persistent, keyboard-accessible field list', async ({ page }) => {
  await mockAuthenticatedList(page, async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quotePayload) }))

  await page.goto('/quotes')

  const trigger = page.getByRole('button', { name: '字段配置' })
  await trigger.click()
  const dialog = page.getByRole('dialog', { name: '报价字段配置' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('textbox', { name: '搜索字段' })).toBeFocused()

  await dialog.getByRole('button', { name: '隐藏材质·款式' }).click()
  await expect(page.locator('thead th').filter({ hasText: '材质·款式' })).toHaveCount(0)
  await expect(dialog.getByRole('button', { name: '显示材质·款式' })).toBeVisible()

  await dialog.getByRole('button', { name: '显示材质·款式' }).click()
  await dialog.getByRole('button', { name: /调整材质·款式顺序/ }).press('ArrowUp')
  await expect.poll(async () => page.locator('thead th').allTextContents()).toEqual(expect.arrayContaining(['材质·款式']))
  const headings = await page.locator('thead th').allTextContents()
  expect(headings.indexOf('材质·款式')).toBeLessThan(headings.indexOf('产品图'))

  await dialog.getByRole('textbox', { name: '搜索字段' }).fill('报价员')
  await expect(dialog.locator('[data-quote-column-row]')).toHaveCount(1)
  await expect(dialog.getByText('报价员', { exact: true })).toBeVisible()
  await dialog.getByRole('textbox', { name: '搜索字段' }).fill('识别状态')
  await expect(dialog.locator('[data-quote-column-row]')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(trigger).toBeFocused()
})

test('uses a custom date-range picker for submitted-time filtering', async ({ page }) => {
  const quoteRequests: string[] = []
  await mockAuthenticatedList(page, async (route) => {
    quoteRequests.push(route.request().url())
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quotePayload) })
  })

  await page.goto('/quotes')

  const opened = await openWorkspaceFieldFilter(page, '创建时间')
  const filter = opened.row
  await expect(filter).toBeVisible()
  await expect(filter.getByText('日期范围', { exact: true })).toBeVisible()
  await expect(filter.locator('input[type="date"]')).toHaveCount(0)
  await filter.getByRole('button', { name: '选择开始日期' }).click()
  await expect(filter.locator('[data-quote-date-picker]')).toBeVisible()
  await filter.getByRole('button', { name: '今天', exact: true }).click()
  await filter.getByRole('button', { name: '应用' }).click()
  await opened.panel.getByRole('button', { name: '应用', exact: true }).last().click()

  await expect.poll(() => quoteRequests.length).toBeGreaterThan(1)
  const filters = JSON.parse(new URL(quoteRequests.at(-1)!).searchParams.get('columnFilters') ?? '[]')
  expect(filters).toEqual([expect.objectContaining({ field: 'submittedAt', operator: 'between' })])
})

test('filters product images by empty or not empty only', async ({ page }) => {
  const quoteRequests: string[] = []
  await mockAuthenticatedList(page, async (route) => {
    quoteRequests.push(route.request().url())
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quotePayload) })
  })

  await page.goto('/quotes')
  const opened = await openWorkspaceFieldFilter(page, '产品图')
  const filter = opened.row
  await expect(filter.getByRole('button', { name: '为空', exact: true })).toBeVisible()
  await expect(filter.getByRole('button', { name: '不为空', exact: true })).toBeVisible()
  await expect(filter.getByRole('button', { name: '包含文本' })).toHaveCount(0)
  await expect(filter.getByText('包含内容')).toHaveCount(0)
  await filter.getByRole('button', { name: '不为空', exact: true }).click()
  await filter.getByRole('button', { name: '应用' }).click()
  await opened.panel.getByRole('button', { name: '应用', exact: true }).last().click()

  await expect.poll(() => quoteRequests.length).toBeGreaterThan(1)
  const filters = JSON.parse(new URL(quoteRequests.at(-1)!).searchParams.get('columnFilters') ?? '[]')
  expect(filters).toEqual([expect.objectContaining({ field: 'image', empty: 'not_empty', values: [] })])
})

test('shows full quote list headers and rounds purchase cost to two decimals', async ({ page }) => {
  await mockAuthenticatedList(page, async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      ...quotePayload,
      quotes: [{
        ...quotePayload.quotes[0],
        purchaseCost: '105.211616',
        reviewSubmittedAt: '2026-09-02T04:00:00.000Z',
        approvedAt: '2026-09-03T02:20:22.000Z',
        metalPrice: { silverPrice: '16', goldPrice: null },
        designFees: { plateFee: '0', drawingFee: null },
        totalWeight: '5.98',
      }],
    }),
  }), quoterPayload)

  await page.goto('/quotes')

  await expect(page.getByText('¥105.21')).toBeVisible()
  await expect(page.getByText('105.211616')).toHaveCount(0)
  await expect(page.getByRole('region', { name: '报价工作台分类筛选' }).getByText('流程状态', { exact: true })).toBeVisible()
  await expect(page.getByText('¥16.00')).toBeVisible()
  await expect(page.getByText('¥0.00').first()).toBeVisible()

  for (const name of ['流程进度', '创建时间', '业务提交时间', '审核通过时间', '采购成本', '材质·款式', 'SKU', '旧报价ID', '状态', '业务员', '报价员', '总重', '版费/画图费']) {
    const header = page.getByRole('columnheader', { name })
    await header.scrollIntoViewIfNeeded()
    await expect(header.getByText(name, { exact: true })).toBeVisible()
    expect(await header.evaluate((el) => {
      const inner = el.firstElementChild as HTMLElement | null
      if (!inner) return false
      return inner.getBoundingClientRect().right <= el.getBoundingClientRect().right + 1
    })).toBe(true)
  }
  await expect(page.getByText('2026-09-02 12:00:00')).toBeVisible()
})

test('shows a quote workflow progress column without replacing datetime columns', async ({ page }) => {
  await mockAuthenticatedList(page, async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      ...quotePayload,
      quotes: [
        { ...quotePayload.quotes[0], status: '业务确认' },
        {
          ...quotePayload.quotes[0],
          feishuRecordId: 'e2e-quote-002',
          localId: 'e2e-local-002',
          item: 'E2E 审核中',
          status: '报价审核',
          reviewSubmittedAt: '2026-09-02T04:00:00.000Z',
          submittedByName: '测试业务员',
          submittedByUnionId: 'e2e-sales-union',
        },
        {
          ...quotePayload.quotes[0],
          feishuRecordId: 'e2e-quote-003',
          localId: 'e2e-local-003',
          item: 'E2E 已通过',
          status: '审核通过',
          reviewSubmittedAt: '2026-09-02T04:00:00.000Z',
          approvedAt: '2026-09-03T02:20:22.000Z',
          submittedByName: '测试业务员',
          submittedByUnionId: 'e2e-sales-union',
          approvedByName: '测试报价员',
          approvedByUnionId: 'e2e-quoter-union',
        },
        {
          ...quotePayload.quotes[0],
          feishuRecordId: 'e2e-quote-004',
          localId: 'e2e-local-004',
          item: 'E2E 已退回',
          status: '退回业务',
          reviewSubmittedAt: '2026-09-02T04:00:00.000Z',
          returnedAt: '2026-09-04T03:00:00.000Z',
          submittedByName: '测试业务员',
          submittedByUnionId: 'e2e-sales-union',
          returnedByName: '测试报价员',
          returnedByUnionId: 'e2e-quoter-union',
        },
        {
          ...quotePayload.quotes[0],
          feishuRecordId: 'e2e-quote-005',
          localId: 'e2e-local-005',
          item: 'E2E 通过无审计',
          status: '审核通过',
        },
      ],
      total: 5,
      summary: { all: 5, businessConfirmation: 1, quoteReview: 1, approved: 2, returned: 1 },
    }),
  }))
  await page.route('**/api/users/*/avatar', async (route) => route.fulfill({
    status: 200,
    contentType: 'image/png',
    body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'),
  }))

  await page.goto('/quotes')

  const progressHeader = page.getByRole('columnheader', { name: '流程进度' })
  await progressHeader.scrollIntoViewIfNeeded()
  await expect(progressHeader.getByText('流程进度', { exact: true })).toBeVisible()
  await expect(progressHeader.getByRole('button', { name: '筛选流程进度' })).toHaveCount(0)

  for (const name of ['创建时间', '业务提交时间', '审核通过时间']) {
    const header = page.getByRole('columnheader', { name })
    await header.scrollIntoViewIfNeeded()
    await expect(header.getByText(name, { exact: true })).toBeVisible()
  }

  const confirmation = page.locator('[data-quote-workflow-progress="业务确认"]')
  const review = page.locator('[data-quote-workflow-progress="报价审核"]')
  const approved = page.locator('[data-quote-workflow-progress="审核通过"]').nth(0)
  const returned = page.locator('[data-quote-workflow-progress="退回业务"]')
  await expect(confirmation).toBeVisible()
  await expect(review).toBeVisible()
  await expect(approved).toBeVisible()
  await expect(returned).toBeVisible()
  await expect(confirmation.locator('[data-quote-workflow-step="created"]')).toHaveAttribute('data-quote-workflow-step-time', '09-01 17:00')
  await expect(confirmation.locator('[data-quote-workflow-step="created"]')).toHaveAttribute('data-quote-workflow-step-actor', '测试业务员')
  await expect(confirmation.locator('[data-quote-workflow-step="created"]')).toHaveAttribute('data-quote-workflow-avatar', 'true')
  await expect(confirmation.locator('[data-quote-workflow-step="created"]').getByRole('img', { name: '测试业务员头像' })).toBeVisible()
  await expect(confirmation.locator('[data-quote-workflow-step="created"]')).toContainText('测试业务员')
  await expect(confirmation.locator('[data-quote-workflow-step="created"]')).toContainText('创建 09-01 17:00')
  await expect(confirmation.locator('[data-quote-workflow-step="submitted"]')).toHaveAttribute('data-quote-workflow-step-time', '')
  await expect(confirmation.locator('[data-quote-workflow-step="submitted"]')).toHaveAttribute('data-quote-workflow-avatar', 'false')
  await expect(confirmation.locator('[data-quote-workflow-step="submitted"]')).toContainText('提交')
  await expect(confirmation.locator('[data-quote-workflow-step="submitted"]')).not.toContainText('—')
  await expect(confirmation.locator('[data-quote-workflow-step="approved"]')).toHaveAttribute('data-quote-workflow-step-time', '')
  await expect(confirmation.locator('[data-quote-workflow-step="approved"]')).toContainText('通过')
  await expect(confirmation.locator('[data-quote-workflow-step="approved"]')).not.toContainText('—')
  await expect(review.locator('[data-quote-workflow-step="submitted"]')).toHaveAttribute('data-quote-workflow-step-time', '09-02 12:00')
  await expect(review.locator('[data-quote-workflow-step="submitted"]')).toHaveAttribute('data-quote-workflow-step-actor', '测试业务员')
  await expect(review.locator('[data-quote-workflow-step="submitted"]')).toHaveAttribute('data-quote-workflow-avatar', 'true')
  await expect(review.locator('[data-quote-workflow-step="submitted"]').getByRole('img', { name: '测试业务员头像' })).toBeVisible()
  await expect(review.locator('[data-quote-workflow-step="submitted"]')).toContainText('测试业务员')
  await expect(review.locator('[data-quote-workflow-step="submitted"]')).toContainText('提交')
  await expect(review.locator('[data-quote-workflow-step="submitted"]')).toContainText('提交 09-02 12:00')
  await expect(approved.locator('[data-quote-workflow-step="submitted"]')).toHaveAttribute('data-quote-workflow-step-time', '09-02 12:00')
  await expect(approved.locator('[data-quote-workflow-step="submitted"]')).toContainText('提交 09-02 12:00')
  await expect(approved.locator('[data-quote-workflow-step="approved"]')).toHaveAttribute('data-quote-workflow-step-time', '09-03 10:20')
  await expect(approved.locator('[data-quote-workflow-step="approved"]')).toHaveAttribute('data-quote-workflow-step-actor', '测试报价员')
  await expect(approved.locator('[data-quote-workflow-step="approved"]')).toHaveAttribute('data-quote-workflow-avatar', 'true')
  await expect(approved.locator('[data-quote-workflow-step="approved"]').getByRole('img', { name: '测试报价员头像' })).toBeVisible()
  await expect(approved.locator('[data-quote-workflow-step="approved"]')).toContainText('测试报价员')
  await expect(approved.locator('[data-quote-workflow-step="approved"]')).toContainText('通过 09-03 10:20')
  await expect(returned.locator('[data-quote-workflow-step="returned"]')).toHaveAttribute('data-quote-workflow-step-state', 'returned')
  await expect(returned.locator('[data-quote-workflow-step="returned"]')).toHaveAttribute('data-quote-workflow-step-time', '09-04 11:00')
  await expect(returned.locator('[data-quote-workflow-step="returned"]')).toHaveAttribute('data-quote-workflow-step-actor', '测试报价员')
  await expect(returned.locator('[data-quote-workflow-step="returned"]')).toHaveAttribute('data-quote-workflow-avatar', 'true')
  await expect(returned.locator('[data-quote-workflow-step="returned"] .text-warning').first()).toBeVisible()
  await expect(returned.locator('[data-quote-workflow-step="returned"]').getByRole('img', { name: '测试报价员头像' })).toBeVisible()
  await expect(returned.locator('[data-quote-workflow-step="returned"]')).toContainText('测试报价员')
  await expect(returned.locator('[data-quote-workflow-step="returned"]')).toContainText('退回 09-04 11:00')
  const approvedFallback = page.locator('[data-quote-workflow-progress="审核通过"]').nth(1)
  await expect(approvedFallback.locator('[data-quote-workflow-step="submitted"]')).toHaveAttribute('data-quote-workflow-avatar', 'true')
  await expect(approvedFallback.locator('[data-quote-workflow-step="submitted"]')).toContainText('测试业务员')
  await expect(approvedFallback.locator('[data-quote-workflow-step="submitted"]')).toContainText('提交')
  await expect(approvedFallback.locator('[data-quote-workflow-step="approved"]')).toHaveAttribute('data-quote-workflow-avatar', 'true')
  await expect(approvedFallback.locator('[data-quote-workflow-step="approved"]').getByRole('img', { name: '测试报价员头像' })).toBeVisible()
  await expect(approvedFallback.locator('[data-quote-workflow-step="approved"]')).toContainText('测试报价员')
  await expect(approvedFallback.locator('[data-quote-workflow-step="approved"]')).toContainText('通过')
  await expect(page.getByText('2026-09-01 17:00:00').first()).toBeVisible()
  await expect(page.getByText('2026-09-02 12:00:00').first()).toBeVisible()
  await expect(page.getByText('2026-09-03 10:20:22')).toBeVisible()
})

test('filters and sorts fused progress fields from the workflow column', async ({ page }) => {
  const quoteRequests: string[] = []
  await mockAuthenticatedList(page, async (route) => {
    quoteRequests.push(route.request().url())
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ...quotePayload,
        columnFilterFields: [
          { field: 'status', type: 'select', options: ['业务确认', '报价审核', '审核通过', '退回业务'] },
          { field: 'salesperson', type: 'select', options: ['测试业务员'] },
          { field: 'quoter', type: 'select', options: ['测试报价员'] },
        ],
      }),
    })
  })

  await page.goto('/quotes')
  await expect(page.getByRole('columnheader', { name: '流程进度' })).toBeVisible()
  await expect(page.locator('tbody').getByText('测试客户', { exact: true })).toBeVisible()

  const opened = await openWorkspaceFilterSortPanel(page)
  await opened.getByRole('button', { name: '添加条件', exact: true }).click()
  const row = opened.locator('[data-workspace-filter-row]').first()
  const options = await row.locator('option').allTextContents()
  for (const label of ['业务员', '报价员', '流程状态', '创建时间', '业务提交时间', '审核通过时间']) expect(options).toContain(label)
  await row.getByRole('combobox').selectOption({ label: '流程状态' })
  for (const status of ['业务确认', '报价审核', '审核通过', '退回业务']) {
    await expect(row.getByRole('checkbox', { name: status, exact: true })).toBeVisible()
  }
  await row.getByRole('combobox').selectOption({ label: '业务员' })
  const salesperson = row.getByRole('checkbox', { name: '测试业务员', exact: true })
  await expect(salesperson).toBeVisible()
  await salesperson.evaluate((el: HTMLInputElement) => { if (!el.checked) el.click() })
  await expect(salesperson).toBeChecked()
  await row.getByRole('button', { name: '应用' }).click()
  await opened.getByRole('button', { name: '应用', exact: true }).last().click()

  await expect.poll(() => quoteRequests.length).toBeGreaterThan(1)
  const filters = JSON.parse(new URL(quoteRequests.at(-1)!).searchParams.get('columnFilters') ?? '[]')
  expect(filters).toEqual([expect.objectContaining({ field: 'salesperson', values: ['测试业务员'] })])
  await expectWorkspaceCondition(page, '业务员：测试业务员')

  const sortPanel = await openWorkspaceFilterSortPanel(page)
  await sortPanel.getByLabel('排序字段').selectOption({ label: '创建时间' })
  await sortPanel.getByRole('button', { name: '降序' }).click()
  await sortPanel.getByRole('button', { name: '应用', exact: true }).last().click()

  await expect.poll(() => {
    const url = quoteRequests.at(-1)
    return url ? new URL(url).searchParams.get('sortField') : null
  }).toBe('submittedAt')
  expect(new URL(quoteRequests.at(-1)!).searchParams.get('sortDirection')).toBe('desc')
  await expectWorkspaceCondition(page, '创建时间')
})

test('quoter list leaves the default shared order to the server', async ({ page }) => {
  const quoteRequests: string[] = []
  await mockAuthenticatedList(page, async (route) => {
    quoteRequests.push(route.request().url())
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quotePayload) })
  }, quoterPayload)

  await page.goto('/quotes')
  await expect.poll(() => quoteRequests.some((item) => item.includes('/api/quotes?'))).toBe(true)
  const url = new URL(quoteRequests.find((item) => item.includes('/api/quotes?'))!)
  expect(url.searchParams.get('sortField')).toBeNull()
  expect(url.searchParams.get('afterCreatedAt')).toBeNull()
})

test('filters material and style together from one column control', async ({ page }) => {
  const quoteRequests: string[] = []
  await mockAuthenticatedList(page, async (route) => {
    quoteRequests.push(route.request().url())
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quotePayload) })
  })

  await page.goto('/quotes')
  await expectMaterialStyleCell(page)

  const opened = await openWorkspaceFieldFilter(page, '材质·款式')
  const filter = opened.row
  await expect(filter.getByRole('button', { name: '按选项' })).toBeVisible()
  await expect(filter.getByText('包含文本')).toHaveCount(0)
  await filter.getByRole('button', { name: '材质', exact: true }).click()
  await filter.getByRole('checkbox', { name: 'S925', exact: true }).check()
  await filter.getByRole('button', { name: '款式', exact: true }).click()
  await filter.getByRole('checkbox', { name: '戒指', exact: true }).check()
  await filter.getByRole('button', { name: '应用' }).click()
  await opened.panel.getByRole('button', { name: '应用', exact: true }).last().click()

  await expect.poll(() => quoteRequests.length).toBeGreaterThan(1)
  const filters = JSON.parse(new URL(quoteRequests.at(-1)!).searchParams.get('columnFilters') ?? '[]')
  expect(filters).toEqual([expect.objectContaining({ field: 'materialStyle', values: ['S925'], secondaryValues: ['戒指'] })])
  await expectWorkspaceCondition(page, '材质·款式：S925 · 戒指')
})

test('searches, filters and sorts jewelry quote SKU', async ({ page }) => {
  const quoteRequests: string[] = []
  await mockAuthenticatedList(page, async (route) => {
    quoteRequests.push(route.request().url())
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quotePayload) })
  })

  await page.goto('/quotes')
  await expect(page.getByRole('columnheader', { name: /SKU/ })).toBeVisible()
  await expect(page.getByText('GZR-E2E-1', { exact: true })).toBeVisible()

  const search = page.getByPlaceholder(quoteSearchPlaceholder)
  await search.fill('GZR-E2E-1')
  await expect.poll(() => quoteRequests.some((url) => new URL(url).searchParams.get('query') === 'GZR-E2E-1')).toBe(true)

  const opened = await openWorkspaceFieldFilter(page, 'SKU')
  const filter = opened.row
  await expect(filter.getByRole('button', { name: '包含文本' })).toBeVisible()
  await filter.getByPlaceholder('输入要查找的内容').fill('GZR')
  await filter.getByRole('button', { name: '应用' }).click()
  await opened.panel.getByRole('button', { name: '应用', exact: true }).last().click()

  await expect.poll(() => quoteRequests.length).toBeGreaterThan(1)
  const filters = JSON.parse(new URL(quoteRequests.at(-1)!).searchParams.get('columnFilters') ?? '[]')
  expect(filters).toEqual([expect.objectContaining({ field: 'sku', values: ['GZR'] })])
  await expectWorkspaceCondition(page, 'SKU：GZR')

  const sortPanel = await openWorkspaceFilterSortPanel(page)
  await sortPanel.getByLabel('排序字段').selectOption({ label: 'SKU' })
  await sortPanel.getByRole('button', { name: '升序' }).click()
  await sortPanel.getByRole('button', { name: '应用', exact: true }).last().click()
  await expectWorkspaceCondition(page, 'SKU：升序')
  await expect.poll(() => new URL(quoteRequests.at(-1)!).searchParams.get('sortField')).toBe('sku')
})

test('filters and sorts jewelry quote quoter like salesperson', async ({ page }) => {
  const quoteRequests: string[] = []
  const payload = {
    ...quotePayload,
    quotes: [
      quotePayload.quotes[0],
      { ...quotePayload.quotes[0], feishuRecordId: 'e2e-quote-002', localId: 'e2e-local-002', sku: 'GZR-E2E-2', quoter: null, quoterUnionId: null },
    ],
    total: 2,
    summary: { ...quotePayload.summary, all: 2, businessConfirmation: 2 },
    columnFilterFields: [
      { field: 'salesperson', type: 'select', options: ['测试业务员'] },
      { field: 'quoter', type: 'select', options: ['测试报价员'] },
    ],
  }
  await mockAuthenticatedList(page, async (route) => {
    quoteRequests.push(route.request().url())
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(payload) })
  })

  await page.goto('/quotes')
  await expect(page.getByRole('columnheader', { name: '报价员' })).toBeVisible()
  await expect(page.locator('tbody').getByText('测试报价员', { exact: true })).toBeVisible()
  await expect(page.locator('tbody').getByText('未分配', { exact: true })).toBeVisible()

  const opened = await openWorkspaceFieldFilter(page, '报价员')
  const filter = opened.row
  await expect(filter.getByRole('button', { name: '候选值' })).toBeVisible()
  await expect(filter.getByRole('button', { name: '为空', exact: true })).toBeVisible()
  await expect(filter.getByRole('button', { name: '不为空', exact: true })).toBeVisible()
  await filter.getByRole('checkbox', { name: '测试报价员', exact: true }).check()
  await filter.getByRole('button', { name: '应用' }).click()
  await opened.panel.getByRole('button', { name: '应用', exact: true }).last().click()

  await expect.poll(() => quoteRequests.length).toBeGreaterThan(1)
  const filters = JSON.parse(new URL(quoteRequests.at(-1)!).searchParams.get('columnFilters') ?? '[]')
  expect(filters).toEqual([expect.objectContaining({ field: 'quoter', values: ['测试报价员'] })])
  await expectWorkspaceCondition(page, '报价员：测试报价员')

  const sortPanel = await openWorkspaceFilterSortPanel(page)
  await sortPanel.getByLabel('排序字段').selectOption({ label: '报价员' })
  await sortPanel.getByRole('button', { name: '升序' }).click()
  await sortPanel.getByRole('button', { name: '应用', exact: true }).last().click()
  await expectWorkspaceCondition(page, '报价员：升序')
  await expect.poll(() => new URL(quoteRequests.at(-1)!).searchParams.get('sortField')).toBe('quoter')
})

test('opens the old-system quote in a large scrollable dialog by default', async ({ page }) => {
  const legacyPayload = {
    ...quotePayload,
    quotes: [{
      ...quotePayload.quotes[0],
      legacySystemId: 'recLegacyE2E01',
      legacyQuoteUrl: 'https://www.u622068.nyat.app:43428/?recordId=recLegacyE2E01',
    }],
  }
  await mockAuthenticatedList(page, async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(legacyPayload) })
  })
  await page.route('https://www.u622068.nyat.app:43428/**', async (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>Legacy quote</title>' }))

  await page.goto('/quotes')
  const legacyLink = page.getByRole('link', { name: 'recLegacyE2E01' })
  await expect(legacyLink).toBeVisible()
  await expect(legacyLink).toHaveAttribute('href', 'https://www.u622068.nyat.app:43428/?recordId=recLegacyE2E01')
  await legacyLink.click()
  const dialog = page.getByRole('dialog', { name: '旧系统报价 · recLegacyE2E01' })
  await expect(dialog).toBeVisible()
  await expect(dialog).toHaveClass(/max-w-\[1500px\]/)
  await expect(dialog.locator('iframe')).toHaveAttribute('src', 'https://www.u622068.nyat.app:43428/?recordId=recLegacyE2E01')
  await expect(dialog.locator('iframe')).toHaveCSS('min-width', '1100px')
  await page.getByRole('button', { name: '关闭旧系统记录' }).click()
  await expect(dialog).toHaveCount(0)
})

test('copies jewelry quote SKU into the production order form', async ({ page }) => {
  const approvedPayload = {
    ...quotePayload,
    quotes: [{ ...quotePayload.quotes[0], status: '审核通过' }],
    summary: { all: 1, businessConfirmation: 0, quoteReview: 0, approved: 1, returned: 0 },
  }
  await mockAuthenticatedList(page, async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(approvedPayload) }))
  await page.route('**/api/production-orders/handlers', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ users: [] }),
  }))
  await page.route('**/api/production-orders/defaults**', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ quoteDetails: '银价：16', productionRequirements: '报价列表交互测试记录', sku: 'GZR-E2E-1' }),
  }))

  await page.goto('/quotes')
  await expect(page.getByText('GZR-E2E-1', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '创建生产单' }).click()
  await expect(page.getByRole('heading', { name: '创建生产单' })).toBeVisible()
  await expect(page.getByLabel('报价明细')).toHaveValue('银价：16')
  await expect(page.getByLabel('业务 SKU')).toHaveValue('GZR-E2E-1')
})

test('gray-enabled quote production order uses the production grid fields and required rules', async ({ page }) => {
  const approvedPayload = {
    ...quotePayload,
    quotes: [{ ...quotePayload.quotes[0], status: '审核通过' }],
    summary: { all: 1, businessConfirmation: 0, quoteReview: 0, approved: 1, returned: 0 },
  }
  let creates = 0
  await page.route('**/api/auth/me', (route) => route.fulfill({ json: { user: { ...userPayload.user, grayEnabled: true } } }))
  await mockAuthenticatedList(page, async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(approvedPayload) }))
  await page.route('**/api/production-orders/defaults**', (route) => route.fulfill({ json: { quoteDetails: '银价：16', productionRequirements: '报价列表交互测试记录', sku: 'GZR-E2E-1' } }))
  await page.route('**/api/quotes/*/production-orders', async (route) => {
    creates++
    await route.fulfill({ status: 201, json: { orderId: 'gray-quote-order' } })
  })

  await page.goto('/quotes')
  await page.getByRole('button', { name: '创建生产单' }).click()
  const form = page.getByRole('dialog', { name: '创建生产单' })
  await expect(form.getByLabel('款式')).toHaveValue('戒指')
  await expect(form.getByLabel('材质')).toHaveValue('S925')
  await expect(form.getByLabel('业务 SKU')).toHaveValue('GZR-E2E-1')
  await form.getByRole('button', { name: '创建生产单', exact: true }).click()
  await expect(form.getByRole('alert')).toContainText('请选择是否需要确认CAD图')
  await form.getByRole('radiogroup', { name: '需要确认CAD图', exact: true }).getByRole('radio', { name: '需要', exact: true }).click()
  await form.getByRole('button', { name: '创建生产单', exact: true }).click()
  await expect(form.getByRole('alert')).toContainText('请选择订单类型')
  await expect(form.getByRole('alert')).toContainText('请选择紧急程度')
  await expect(form.getByRole('alert')).toContainText('请填写下单数量')
  expect(creates).toBe(0)
})

test('removes selected original quote images from the production order', async ({ page }) => {
  const approvedPayload = {
    ...quotePayload,
    quotes: [{ ...quotePayload.quotes[0], status: '审核通过', images: [
      { id: 'asset:quote-image-1', url: '/quote-image-1.png', name: 'one.png' },
      { id: 'asset:quote-image-2', url: '/quote-image-2.png', name: 'two.png' },
    ] }],
    summary: { all: 1, businessConfirmation: 0, quoteReview: 0, approved: 1, returned: 0 },
  }
  let submittedPayload: Record<string, unknown> | null = null
  await mockAuthenticatedList(page, async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(approvedPayload) }))
  await page.route('**/api/production-orders/handlers', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ users: [] }) }))
  await page.route('**/api/production-orders/defaults**', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ productImages: [
    { asset_id: 'quote-image-1', name: 'one.png' },
    { asset_id: 'quote-image-2', name: 'two.png' },
  ] }) }))
  await page.route('**/api/quotes/*/production-orders', async (route) => {
    submittedPayload = route.request().postDataJSON() as Record<string, unknown>
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ orderId: 'e2e-order-1' }) })
  })

  await page.goto('/quotes')
  await page.getByRole('button', { name: '创建生产单' }).click()
  const form = page.locator('form.ui-dialog')
  await expect(form.getByRole('button', { name: '删除one.png' })).toBeVisible()
  await form.getByRole('button', { name: '删除one.png' }).click()
  await expect(form.getByRole('button', { name: '恢复one.png' })).toBeVisible()
  await form.getByRole('radiogroup', { name: '订单类型', exact: true }).getByRole('radio', { name: '样品', exact: true }).click()
  await form.getByRole('radiogroup', { name: '需要确认CAD图', exact: true }).getByRole('radio', { name: '需要', exact: true }).click()
  await form.getByRole('button', { name: '创建生产单' }).click()
  await expect.poll(() => submittedPayload).not.toBeNull()
  expect(submittedPayload?.productImageKeepIds).toEqual(['asset:quote-image-2'])
})

test('does not submit the production order form with Enter', async ({ page }) => {
  const approvedPayload = {
    ...quotePayload,
    quotes: [{ ...quotePayload.quotes[0], status: '审核通过' }],
    summary: { all: 1, businessConfirmation: 0, quoteReview: 0, approved: 1, returned: 0 },
  }
  const createRequests: string[] = []
  const createContentTypes: string[] = []
  await mockAuthenticatedList(page, async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(approvedPayload) }))
  await page.route('**/api/production-orders/handlers', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ users: [{ unionId: 'e2e-follower-union', name: '测试跟单员' }] }),
  }))
  await page.route('**/api/production-orders/defaults**', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ quoteDetails: '银价：16', productionRequirements: '报价列表交互测试记录' }),
  }))
  await page.route('**/api/quotes/*/production-orders', async (route) => {
    createRequests.push(route.request().method())
    createContentTypes.push((await route.request().headerValue('content-type')) ?? '')
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: 'e2e-order-1' }) })
  })

  await page.goto('/quotes')
  await page.getByRole('button', { name: '创建生产单' }).click()
  const form = page.locator('form.ui-dialog')
  await expect(form.getByRole('heading', { name: '创建生产单' })).toBeVisible()
  await expect(form.getByLabel('报价明细')).toHaveValue('银价：16')

  const formBody = form.locator(':scope > div.min-h-0')
  const header = form.locator(':scope > header')
  const footer = form.locator(':scope > footer')
  await form.getByText('附件', { exact: true }).scrollIntoViewIfNeeded()
  expect(await formBody.evaluate((element) => element.scrollTop)).toBeGreaterThan(0)
  await expect(header).toBeVisible()
  await expect(footer).toBeVisible()
  const layout = await form.evaluate((element) => {
    const dialog = element.getBoundingClientRect()
    const headerRect = element.querySelector('header')!.getBoundingClientRect()
    const footerRect = element.querySelector('footer')!.getBoundingClientRect()
    return { dialogTop: dialog.top, dialogBottom: dialog.bottom, headerTop: headerRect.top, footerBottom: footerRect.bottom, viewportHeight: window.innerHeight }
  })
  expect(layout.headerTop - layout.dialogTop).toBeLessThan(2)
  expect(layout.dialogBottom - layout.footerBottom).toBeLessThan(2)
  expect(layout.dialogTop).toBeGreaterThanOrEqual(15)
  expect(layout.dialogBottom).toBeLessThanOrEqual(layout.viewportHeight - 15)

  const quantity = form.getByLabel('预计大货数量')
  await quantity.fill('10')
  await quantity.press('Enter')
  await expect(form.getByRole('heading', { name: '创建生产单' })).toBeVisible()
  expect(createRequests).toEqual([])

  const requirements = form.getByLabel('生产要求（业务填写）')
  await requirements.click()
  await requirements.press('End')
  await requirements.press('Enter')
  await expect(requirements).toHaveValue('报价列表交互测试记录\n')
  await expect(form.getByRole('heading', { name: '创建生产单' })).toBeVisible()
  expect(createRequests).toEqual([])

  expect(createRequests).toEqual([])
  expect(createContentTypes).toEqual([])
})

test('sample hides mold confirmation while bulk requires an explicit choice', async ({ page }, testInfo) => {
  const createRequests: string[] = []
  const approvedPayload = {
    ...quotePayload,
    quotes: [{ ...quotePayload.quotes[0], status: '审核通过' }],
    summary: { all: 1, businessConfirmation: 0, quoteReview: 0, approved: 1, returned: 0 },
  }
  await mockAuthenticatedList(page, async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(approvedPayload) }))
  await page.route('**/api/production-orders/handlers', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ users: [{ unionId: 'e2e-follower-union', name: '测试跟单员' }] }),
  }))
  await page.route('**/api/production-orders/defaults**', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ quoteDetails: '银价：16', productionRequirements: '报价列表交互测试记录' }),
  }))
  await page.route('**/api/quotes/*/production-orders', async (route) => {
    createRequests.push(route.request().url())
    await route.fulfill({ status: 201, json: { orderId: 'po-mold-choice' } })
  })

  await page.goto('/quotes')
  await page.getByRole('button', { name: '创建生产单' }).click()
  const form = page.locator('form.ui-dialog')
  const sample = form.getByRole('radio', { name: '样品' })
  const bulk = form.getByRole('radio', { name: '大货' })
  await sample.click()
  await expect(sample).toHaveAttribute('aria-checked', 'true')
  await expect(bulk).toHaveAttribute('aria-checked', 'false')
  await expect(form.getByRole('radiogroup', { name: '需要确认版种', exact: true })).toHaveCount(0)
  const cadChoice = form.getByRole('radiogroup', { name: '需要确认CAD图', exact: true })
  const needsCad = cadChoice.getByRole('radio', { name: '需要', exact: true })
  const doesNotNeedCad = cadChoice.getByRole('radio', { name: '不需要', exact: true })
  await expect(needsCad).toHaveAttribute('aria-checked', 'false')
  await expect(doesNotNeedCad).toHaveAttribute('aria-checked', 'false')
  await bulk.click()
  await expect(bulk).toHaveAttribute('aria-checked', 'true')
  await expect(sample).toHaveAttribute('aria-checked', 'false')
  const moldChoice = form.getByRole('radiogroup', { name: '需要确认版种', exact: true })
  const needsMold = moldChoice.getByRole('radio', { name: '需要', exact: true })
  const doesNotNeedMold = moldChoice.getByRole('radio', { name: '不需要', exact: true })
  await expect(needsMold).toHaveAttribute('aria-checked', 'false')
  await expect(doesNotNeedMold).toHaveAttribute('aria-checked', 'false')
  await form.getByRole('button', { name: '创建生产单', exact: true }).click()
  await expect(form.getByRole('alert')).toContainText('请选择是否需要确认CAD图')
  await needsCad.click()
  await expect(needsCad).toHaveAttribute('aria-checked', 'true')
  await form.getByRole('button', { name: '创建生产单', exact: true }).click()
  await expect(form.getByRole('alert')).toContainText('请选择是否需要确认版种')
  expect(createRequests).toEqual([])

  const urgent = form.getByRole('radio', { name: '紧急', exact: true })
  const normalDelivery = form.getByRole('radio', { name: '正常交期', exact: true })
  await expect(urgent).toHaveAttribute('aria-checked', 'false')
  await expect(normalDelivery).toHaveAttribute('aria-checked', 'false')
  await urgent.click()
  await expect(urgent).toHaveAttribute('aria-checked', 'true')
  await expect(urgent).toHaveClass(/bg-\[#eef8f5\]/)
  await normalDelivery.click()
  await expect(urgent).toHaveAttribute('aria-checked', 'false')
  await expect(normalDelivery).toHaveAttribute('aria-checked', 'true')
  await expect(normalDelivery).toHaveClass(/bg-\[#eef8f5\]/)

  await page.screenshot({ path: testInfo.outputPath('mold-confirmation-unselected.png'), fullPage: true })
  await needsMold.click()
  await expect(needsMold).toHaveAttribute('aria-checked', 'true')
  await expect(doesNotNeedMold).toHaveAttribute('aria-checked', 'false')
  await page.screenshot({ path: testInfo.outputPath('mold-confirmation-on.png'), fullPage: true })
  await doesNotNeedMold.click()
  await expect(needsMold).toHaveAttribute('aria-checked', 'false')
  await expect(doesNotNeedMold).toHaveAttribute('aria-checked', 'true')
  await sample.click()
  await expect(form.getByRole('radiogroup', { name: '需要确认版种', exact: true })).toHaveCount(0)
  await expect(form.getByRole('radiogroup', { name: '需要确认CAD图', exact: true })).toBeVisible()
})

test('filters purchase cost with numeric compare instead of text contains', async ({ page }) => {
  const quoteRequests: string[] = []
  await mockAuthenticatedList(page, async (route) => {
    quoteRequests.push(route.request().url())
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quotePayload) })
  }, quoterPayload)

  await page.goto('/quotes')
  const opened = await openWorkspaceFieldFilter(page, '采购成本')
  const filter = opened.row
  await expect(filter.getByRole('button', { name: '按数值' })).toBeVisible()
  await expect(filter.getByText('包含内容')).toHaveCount(0)
  await expect(filter.getByText('包含文本')).toHaveCount(0)
  await filter.locator('select').selectOption('greaterThan')
  await filter.getByPlaceholder('输入数值').fill('100')
  await filter.getByRole('button', { name: '应用' }).click()
  await opened.panel.getByRole('button', { name: '应用', exact: true }).last().click()

  await expect.poll(() => quoteRequests.length).toBeGreaterThan(1)
  const filters = JSON.parse(new URL(quoteRequests.at(-1)!).searchParams.get('columnFilters') ?? '[]')
  expect(filters).toEqual([expect.objectContaining({ field: 'purchaseCost', operator: 'greaterThan', values: ['100'] })])
})

test('batch submit previews only eligible quotes and confirms each original action', async ({ page }) => {
  const batchPayload = {
    ...quotePayload,
    quotes: [
      quotePayload.quotes[0],
      { ...quotePayload.quotes[0], feishuRecordId: 'e2e-quote-002', localId: 'e2e-local-002', item: 'E2E 已审核手链', status: '报价审核' },
    ],
    total: 2,
    summary: { all: 2, businessConfirmation: 1, quoteReview: 1, approved: 0, returned: 0 },
  }
  const actionRequests: string[] = []
  await mockAuthenticatedList(page, async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(batchPayload) }))
  await page.route('**/api/quotes/batch-submit-review/preview', async (route) => {
    expect(route.request().postDataJSON()).toEqual({ recordIds: ['e2e-quote-001', 'e2e-quote-002'] })
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
      eligible: [{ recordId: 'e2e-quote-001', item: 'E2E 测试戒指', customer: '测试客户', style: '戒指', material: 'S925', status: '业务确认', targetUnionId: 'e2e-quoter', targetName: '测试报价员' }],
      excludedCount: 1,
    }) })
  })
  await page.route('**/api/quote-assignees*', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ users: [{ unionId: 'e2e-quoter', name: '测试报价员', quoteReviewCount: 2 }, { unionId: 'e2e-quoter-2', name: '第二报价员', quoteReviewCount: 0 }] }) })
  })
  await page.route('**/api/quotes/e2e-quote-001/actions', async (route) => {
    actionRequests.push(route.request().url())
    expect(route.request().postDataJSON()).toEqual({ action: 'submit_review', targetUnionId: 'e2e-quoter-2' })
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) })
  })

  await page.goto('/quotes')
  await page.getByRole('checkbox', { name: '选择当前页报价' }).check()
  await page.getByRole('button', { name: '提交审核' }).click()

  const dialog = page.getByRole('dialog', { name: '确认批量提交审核' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByText('E2E 测试戒指')).toBeVisible()
  await expect(dialog.getByText('E2E 已审核手链')).toHaveCount(0)
  await expect(dialog.getByText('已排除 1 条：识别未完成、状态不符、当前无权操作，或没有可用报价员。')).toBeVisible()
  await expect(dialog.getByText('测试报价员', { exact: true })).toHaveCount(2)
  await expect(dialog.getByRole('button', { name: '统一接收报价员' }).getByText('审核中 2')).toBeVisible()
  await dialog.getByRole('button', { name: '统一接收报价员' }).click()
  await expect(dialog.getByRole('option', { name: '第二报价员 审核中 0' })).toBeVisible()
  await dialog.getByRole('option', { name: '第二报价员' }).click()
  await expect(dialog.getByText('第二报价员', { exact: true })).toHaveCount(2)
  await dialog.getByRole('button', { name: '确认提交 1 条' }).click()

  await expect(page.getByRole('dialog', { name: '批量提交结果' })).toContainText('已成功提交 1 条。')
  expect(actionRequests).toHaveLength(1)
})

for (const count of [30, 100]) {
  test(`batch submit queues ${count} quotes and retries only the ones not submitted`, async ({ page }) => {
    const quotes = Array.from({ length: count }, (_, i) => ({
      ...quotePayload.quotes[0], feishuRecordId: `e2e-batch-${i + 1}`, localId: `e2e-batch-local-${i + 1}`,
    }))
    const allIds = quotes.map((quote) => quote.feishuRecordId)
    const failures = count === 100 ? [allIds[3], allIds[96]] : []
    const saved = new Set<string>()
    const attempts = new Map<string, number>()
    let active = 0
    let peak = 0
    let readsAfterGatewayTimeout = 0
    await mockAuthenticatedList(page, async (route) => {
      const params = new URL(route.request().url()).searchParams
      if (params.get('idsOnly') === '1') return route.fulfill({ json: { ids: allIds, total: count } })
      const size = Number(params.get('pageSize')) || 10
      const start = ((Number(params.get('page')) || 1) - 1) * size
      await route.fulfill({ json: {
        quotes: quotes.slice(start, start + size).map((quote) => ({ ...quote, status: saved.has(quote.feishuRecordId) ? '报价审核' : '业务确认' })),
        total: count,
        summary: { all: count, businessConfirmation: count - saved.size, quoteReview: saved.size, approved: 0, returned: 0 },
      } })
    })
    await page.route('**/api/quote-assignees*', (route) => route.fulfill({ json: { users: [{ unionId: 'e2e-quoter-union', name: '测试报价员' }] } }))
    await page.route('**/api/quotes/batch-submit-review/preview', async (route) => {
      const { recordIds } = route.request().postDataJSON()
      expect(recordIds).toEqual(saved.size ? failures : allIds)
      await route.fulfill({ json: {
        eligible: quotes.filter((quote) => recordIds.includes(quote.feishuRecordId) && !saved.has(quote.feishuRecordId)).map((quote) => ({
          ...quote, recordId: quote.feishuRecordId, targetUnionId: quote.quoterUnionId, targetName: quote.quoter,
        })),
        excludedCount: 0,
      } })
    })
    await page.route(`**/api/quotes/${allIds[0]}`, async (route) => {
      readsAfterGatewayTimeout++
      await route.fulfill({ json: { status: saved.has(allIds[0]) ? '报价审核' : '业务确认' } })
    })
    await page.route('**/api/quotes/e2e-batch-*/actions', async (route) => {
      const recordId = new URL(route.request().url()).pathname.split('/').at(-2)!
      const attempt = (attempts.get(recordId) ?? 0) + 1
      attempts.set(recordId, attempt)
      const overloaded = ++active > 3
      peak = Math.max(peak, active)
      try {
        expect(route.request().postDataJSON()).toEqual({ action: 'submit_review', targetUnionId: 'e2e-quoter-union' })
        await new Promise((resolve) => setTimeout(resolve, 100))
        if (overloaded || (attempt === 1 && failures.includes(recordId))) {
          await route.fulfill({ status: 500, json: { error: 'internal_error' } })
          return
        }
        expect(saved.has(recordId)).toBe(false)
        saved.add(recordId)
        const lostResponse = count === 100 && recordId === allIds[0]
        await route.fulfill({ status: lostResponse ? 504 : 200, json: lostResponse ? { error: 'gateway_timeout' } : { ok: true } })
      } finally { active-- }
    })

    await page.goto('/quotes')
    const pageCount = Math.ceil(count / 10)
    for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
      const rowCheckboxes = page.locator('tbody input[type="checkbox"]')
      await expect(rowCheckboxes).toHaveCount(Math.min(10, count - (pageNumber - 1) * 10))
      for (let rowIndex = 0; rowIndex < Math.min(10, count - (pageNumber - 1) * 10); rowIndex += 1) {
        await rowCheckboxes.nth(rowIndex).check()
      }
      if (pageNumber < pageCount) {
        await page.getByRole('button', { name: '下一页', exact: true }).click()
        await expect(page.getByRole('textbox', { name: '页码', exact: true })).toHaveValue(String(pageNumber + 1))
      }
    }
    await expect(page.getByText(new RegExp(`^已选择 ${count} 条`))).toBeVisible()
    const confirm = page.getByRole('dialog', { name: '确认批量提交审核' })
    const result = page.getByRole('dialog', { name: '批量提交结果' })
    await page.getByRole('button', { name: '提交审核', exact: true }).click()
    await confirm.getByRole('button', { name: `确认提交 ${count} 条` }).click()
    await expect(confirm.getByRole('button', { name: '提交中...' })).toBeDisabled()
    await expect(result).toBeVisible({ timeout: 15_000 })
    expect(peak).toBeLessThanOrEqual(3)
    expect(attempts.size).toBe(count)
    if (failures.length) {
      await expect(result).toContainText('已成功提交 98 条，2 条未提交。')
      expect(readsAfterGatewayTimeout).toBe(1)
      for (const id of failures) await expect(result.getByRole('alert')).toContainText(id)
      await page.screenshot({ path: `.tmp/batch-submit-${count}-${test.info().project.name}.png` })
      await result.getByRole('button', { name: '完成' }).click()
      await expect(page.getByText(/^已选择 2 条/)).toBeVisible()
      await page.getByRole('button', { name: '提交审核', exact: true }).click()
      await confirm.getByRole('button', { name: '确认提交 2 条' }).click()
      await expect(result).toContainText('已成功提交 2 条。')
    } else {
      await expect(result).toContainText('已成功提交 30 条。')
    }
    expect(saved.size).toBe(count)
    for (const id of allIds) expect(attempts.get(id)).toBe(failures.includes(id) ? 2 : 1)
  })
}

for (const sourceType of ['quote', 'labor'] as const) {
test(`batch sync selects one matching ${sourceType} source and applies the existing draft flow to every target`, async ({ page }) => {
  const batchPayload = {
    ...quotePayload,
    quotes: [
      quotePayload.quotes[0],
      { ...quotePayload.quotes[0], feishuRecordId: 'e2e-quote-002', localId: 'e2e-local-002', item: 'E2E 测试戒指二号', customer: '第二位客户' },
    ],
    total: 2,
    summary: { all: 2, businessConfirmation: 2, quoteReview: 0, approved: 0, returned: 0 },
  }
  const draftRequests: string[] = []
  const applyRequests: string[] = []
  await mockAuthenticatedList(page, async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(batchPayload) }), quoterPayload)
  await page.route('**/api/quotes/batch-sync/preview', async (route) => {
    expect(route.request().postDataJSON()).toEqual({ recordIds: ['e2e-quote-001', 'e2e-quote-002'] })
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
      candidateQuoteId: 'e2e-quote-001', material: 'S925', style: '戒指',
      targets: [
        { recordId: 'e2e-quote-001', item: 'E2E 测试戒指', customer: '测试客户', material: 'S925', style: '戒指' },
        { recordId: 'e2e-quote-002', item: 'E2E 测试戒指二号', customer: '第二位客户', material: 'S925', style: '戒指' },
      ],
    }) })
  })
  await page.route('**/api/quotes/e2e-quote-001/sync-candidates**', async (route) => {
    const excluded = JSON.parse(new URL(route.request().url()).searchParams.get('excludedRecordIds') ?? '[]')
    expect(excluded).toEqual(['e2e-quote-001', 'e2e-quote-002'])
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ candidates: [{ recordId: 'e2e-source-001', feishuRecordId: 'rec-source-001', businessId: 'BJ202609140018', customer: '来源客户', status: '审核通过', description: '同步来源报价', updatedAt: '2026-09-01T09:00:00.000Z' }], page: 1, pageSize: 20, total: 1 }) })
  })
  for (const recordId of ['e2e-quote-001', 'e2e-quote-002']) {
    await page.route(`**/api/quotes/${recordId}/sync-drafts`, async (route) => {
      draftRequests.push(recordId)
      expect(route.request().postDataJSON()).toEqual({ sourceRecordId: 'e2e-source-001', sourceType })
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ draftId: `draft-${recordId}` }) })
    })
    await page.route(`**/api/quotes/${recordId}/sync-drafts/apply`, async (route) => {
      applyRequests.push(recordId)
      expect(route.request().postDataJSON()).toEqual({ draftId: `draft-${recordId}` })
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ applied: true }) })
    })
  }

  await page.goto('/quotes')
  await page.getByRole('checkbox', { name: '选择当前页报价' }).check()
  await page.getByRole('button', { name: '同步报价' }).click()

  const sourceDialog = page.getByRole('dialog', { name: '选择批量同步来源' })
  await expect(sourceDialog).toBeVisible()
  await expect(sourceDialog).toContainText('仅显示同一款式且材质为 S925、合金、铜或不锈钢的报价')
  if (sourceType === 'labor') {
    const fetched = page.waitForRequest((request) => request.url().includes('/sync-candidates?sourceType=labor&'))
    await sourceDialog.getByRole('button', { name: '工费审核', exact: true }).click()
    await fetched
    await expect(sourceDialog).toContainText('全部报价员、所有状态')
  }
  await expect(sourceDialog.getByRole('columnheader', { name: /系统 ID/ })).toBeVisible()
  await expect(sourceDialog.getByRole('columnheader', { name: /多维表格记录 ID/ })).toBeVisible()
  await expect(sourceDialog.getByText('BJ202609140018')).toBeVisible()
  await expect(sourceDialog.getByText('rec-source-001')).toBeVisible()
  await sourceDialog.getByRole('button', { name: '选择BJ202609140018' }).click()
  const confirmDialog = page.getByRole('dialog', { name: '确认批量同步报价' })
  await expect(confirmDialog).toContainText('e2e-source-001')
  if (sourceType === 'labor') await expect(confirmDialog).toContainText('来源确认工费')
  await expect(confirmDialog).toContainText('倒模重量、适用明细（含倒模费）')
  await expect(confirmDialog).toContainText('报价员备注和有权查看的私密备注')
  await expect(confirmDialog).toContainText('E2E 测试戒指二号')
  await confirmDialog.getByRole('button', { name: '确认同步 2 条' }).click()

  await expect(page.getByRole('dialog', { name: '批量同步结果' })).toContainText('已成功同步 2 条。')
  expect(draftRequests).toEqual(['e2e-quote-001', 'e2e-quote-002'])
  expect(applyRequests).toEqual(['e2e-quote-001', 'e2e-quote-002'])
})
}

test('shows SSE reconnect status and clears it after the connection recovers', async ({ page }) => {
  await mockAuthenticatedList(page, async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quotePayload) }))

  await page.goto('/quotes')
  await expectMaterialStyleCell(page)

  await emitSseError(page)
  await expect(page.getByRole('status')).toContainText('实时更新连接中断，正在重连。')
  await expectMaterialStyleCell(page)
  await expect(page.getByRole('status')).toHaveCount(0)
})

test('re-reads a visible quote after SSE to verify its current record scope', async ({ page }) => {
  const quoteRequests: string[] = []
  let refreshed = false
  await mockAuthenticatedList(page, async (route) => {
    quoteRequests.push(route.request().url())
    await route.fulfill({ json: refreshed ? {
      ...quotePayload, quotes: [{ ...quotePayload.quotes[0], customer: 'SSE服务端客户', recognitionStatus: '识别中' }],
    } : quotePayload })
  })

  await page.goto('/quotes')
  await expect(page.getByText('测试客户')).toBeVisible()
  const before = quoteRequests.length
  refreshed = true

  await emitQuoteUpdated(page, {
    recordId: 'e2e-quote-001',
    localId: 'e2e-local-001',
    action: 'updated',
    quote: { ...quotePayload.quotes[0], customer: 'SSE增量客户', recognitionStatus: '识别中' },
  })

  await expect(page.getByText('SSE服务端客户')).toBeVisible()
  await expect(page.getByText('SSE增量客户')).toHaveCount(0)
  await expect(page.getByText('测试客户')).toHaveCount(0)
  expect(quoteRequests.length).toBe(before + 1)
})

test('reloads the quote list when SSE reports a created record', async ({ page }) => {
  const quoteRequests: string[] = []
  await mockAuthenticatedList(page, async (route) => {
    quoteRequests.push(route.request().url())
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quotePayload) })
  })

  await page.goto('/quotes')
  await expect(page.getByText('测试客户')).toBeVisible()
  const before = quoteRequests.length

  await emitQuoteUpdated(page, {
    recordId: 'e2e-quote-new',
    localId: 'e2e-local-new',
    action: 'created',
    quote: { ...quotePayload.quotes[0], feishuRecordId: 'e2e-quote-new', localId: 'e2e-local-new', customer: '新建客户' },
  })

  await expect.poll(() => quoteRequests.length).toBeGreaterThan(before)
  await expect(page.getByText('测试客户')).toBeVisible()
})

test('refreshes the selected status card and totals after an SSE status change', async ({ page }) => {
  const quoteRequests: string[] = []
  let reviewed = false
  await mockAuthenticatedList(page, async (route) => {
    quoteRequests.push(route.request().url())
    await route.fulfill({ json: reviewed ? {
      ...quotePayload, quotes: [], total: 0,
      summary: { ...quotePayload.summary, businessConfirmation: 0, quoteReview: 1 },
    } : quotePayload })
  })

  await page.goto('/quotes')
  await expect(page.getByText('测试客户')).toBeVisible()
  const statusBar = page.getByRole('region', { name: '报价工作台分类筛选' })
  await expect(statusBar.getByRole('button', { name: /全部/ })).toBeVisible()
  await expect(statusBar.getByRole('button', { name: /识别中/ })).toBeVisible()
  await expect(statusBar.getByRole('button', { name: /已下发/ })).toBeVisible()
  await expect(statusBar.getByRole('button', { name: /旧系统导入/ })).toBeVisible()
  await expect(statusBar.getByRole('button', { name: /已下生产单/ })).toBeVisible()
  await Promise.all([
    page.waitForResponse((response) => new URL(response.url()).searchParams.get('status') === '业务确认'),
    statusBar.getByRole('button', { name: /业务确认/ }).click(),
  ])
  const before = quoteRequests.length

  reviewed = true
  await emitQuoteUpdated(page, {
    recordId: 'e2e-quote-001',
    localId: 'e2e-local-001',
    action: 'updated',
    quote: { ...quotePayload.quotes[0], status: '报价审核' },
  })

  await expect(page.getByText('当前没有符合条件的报价记录。')).toBeVisible()
  expect(quoteRequests.length).toBeGreaterThan(before)
  await expect(statusBar.getByRole('button', { name: '报价审核 1' })).toBeVisible()
})

const recognizingPixel = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

function recognizingListPayload() {
  return {
    ...quotePayload,
    quotes: [{
      ...quotePayload.quotes[0],
      image: recognizingPixel,
      recognitionStatus: '识别中',
      recognitionStartedAt: null,
      recognitionCompletedAt: null,
      canCopy: true,
      canDelete: true,
    }],
  }
}

test('blocks opening a recognizing quote and shows duration on the thumbnail', async ({ page }) => {
  await mockAuthenticatedList(page, async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(recognizingListPayload()) }))
  await page.context().route('**/api/quotes/e2e-quote-001', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...quotePayload.quotes[0], feishuRecordId: 'e2e-quote-001' }) }))

  await page.goto('/quotes')
  await expect(page.locator('[data-quote-recognition-banner]')).toHaveText('本页 1 条正在识别')
  await expect(page.locator('[data-quote-recognition-overlay]')).toContainText('排队')

  const row = page.locator('tbody tr').first()
  await row.click()
  await expect(page).toHaveURL(/\/quotes$/)
  await expect(row).toHaveAttribute('title', '正在识别，完成后可打开')
  await expect(row.getByRole('checkbox')).toBeDisabled()

  await row.focus()
  await row.press('Enter')
  await expect(page).toHaveURL(/\/quotes$/)

  await page.getByRole('button', { name: '放大查看 E2E 测试戒指 产品图' }).click()
  await expect(page.getByRole('dialog', { name: '图片预览' })).toBeVisible()
  await page.keyboard.press('Escape')

  await page.getByRole('button', { name: /复制 e2e-quote-001/ }).click()
  await expect(page.getByRole('dialog', { name: '请确认操作' })).toContainText('确认复制这条报价吗？')
  await expect(page).toHaveURL(/\/quotes$/)
})

test('opens a quote after SSE reports recognition success', async ({ page }) => {
  let recognized = false
  await mockAuthenticatedList(page, async (route) => route.fulfill({ json: recognized ? quotePayload : recognizingListPayload() }))
  await page.context().route('**/api/quotes/e2e-quote-001', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...quotePayload.quotes[0], feishuRecordId: 'e2e-quote-001' }) }))

  await page.goto('/quotes')
  await expect(page.locator('[data-quote-recognition-overlay]')).toContainText('排队')
  recognized = true

  await emitQuoteUpdated(page, {
    recordId: 'e2e-quote-001',
    localId: 'e2e-local-001',
    action: 'updated',
    quote: { ...quotePayload.quotes[0], image: recognizingPixel, recognitionStatus: '识别成功', recognitionViewedAt: null },
  })

  await expect(page.locator('[data-quote-recognition-banner]')).toHaveCount(0)
  await expect(page.locator('[data-quote-recognition-overlay]')).toHaveCount(0)
  const popup = await clickOpensNewTab(page, page.locator('tbody tr').first())
  await expect(popup).toHaveURL(/\/quotes\/e2e-quote-001$/)
  await expect(page).toHaveURL(/\/quotes$/)
})

test('keeps quote checkbox, product image and material-style columns frozen while scrolling', async ({ page }) => {
  await mockAuthenticatedList(page, async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quotePayload) }))
  await page.goto('/quotes')
  await expectMaterialStyleCell(page)
  await expectWorkspaceIdentityColumnsFrozen(page, { checkboxName: '选择当前页报价', imageHeader: '产品图' })
})

test('restores list slice, page, filters and sort when returning home from a quote', async ({ page }) => {
  const quoteRequests: string[] = []
  const listPayload = {
    ...quotePayload,
    quotes: [{ ...quotePayload.quotes[0], status: '报价审核' }],
    total: 25,
    summary: { all: 25, businessConfirmation: 0, quoteReview: 25, approved: 0, returned: 0 },
  }
  await mockAuthenticatedList(page, async (route) => {
    quoteRequests.push(route.request().url())
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(listPayload) })
  })
  await page.context().route('**/api/quotes/e2e-quote-001', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ ...quotePayload.quotes[0], feishuRecordId: 'e2e-quote-001', status: '报价审核' }),
  }))

  await page.goto('/quotes')
  await expectMaterialStyleCell(page)

  await page.getByRole('button', { name: /报价审核/ }).click()
  await expect.poll(() => quoteRequests.at(-1) ?? '').toContain('status=%E6%8A%A5%E4%BB%B7%E5%AE%A1%E6%A0%B8')

  let opened = await openWorkspaceFieldFilter(page, '材质·款式')
  let filter = opened.row
  await filter.getByRole('button', { name: '材质', exact: true }).click()
  await filter.getByRole('checkbox', { name: 'S925', exact: true }).check()
  await filter.getByRole('button', { name: '应用' }).click()
  await opened.panel.getByRole('button', { name: '应用', exact: true }).last().click()
  await expectWorkspaceCondition(page, '材质·款式：S925')

  const sortPanel = await openWorkspaceFilterSortPanel(page)
  await sortPanel.getByLabel('排序字段').selectOption({ label: '材质·款式' })
  await sortPanel.getByRole('button', { name: '降序' }).click()
  await sortPanel.getByRole('button', { name: '应用', exact: true }).last().click()
  await expectWorkspaceCondition(page, '材质·款式：降序')

  await page.getByRole('button', { name: '下一页' }).click()
  await expect.poll(() => new URL(quoteRequests.at(-1)!).searchParams.get('page')).toBe('2')

  const table = page.locator('[data-workspace-table-scroll]')
  await table.evaluate((el) => { el.scrollLeft = 280 })
  await expect.poll(() => table.evaluate((el) => el.scrollLeft)).toBeGreaterThan(100)

  const popup = await clickOpensNewTab(page, page.locator('tbody tr').first())
  await expect(popup).toHaveURL(/\/quotes\/e2e-quote-001/)
  await expect(page).toHaveURL(/\/quotes/)

  await expect(page.getByRole('button', { name: /报价审核/ })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('group', { name: '第 2 / 3 页' })).toBeVisible()
  await expect(page.getByRole('textbox', { name: '页码' })).toHaveValue('2')
  await expectWorkspaceCondition(page, '材质·款式：S925')
  await expectWorkspaceCondition(page, '材质·款式：降序')
  await expect.poll(() => {
    const url = [...quoteRequests].reverse().find((item) => item.includes('/api/quotes?'))
    return url ? new URL(url).searchParams.get('page') : null
  }).toBe('2')
  await expect.poll(() => {
    const url = [...quoteRequests].reverse().find((item) => item.includes('/api/quotes?'))
    return url ? new URL(url).searchParams.get('sortField') : null
  }).toBe('materialStyle')
  await expect.poll(() => table.evaluate((el) => el.scrollLeft)).toBeGreaterThan(100)
})

test('header checkbox only toggles the current page and keeps off-page ids separate', async ({ page }) => {
  const page1 = Array.from({ length: 10 }, (_, index) => ({
    ...quotePayload.quotes[0],
    feishuRecordId: `e2e-quote-${String(index + 1).padStart(3, '0')}`,
    localId: `e2e-local-${String(index + 1).padStart(3, '0')}`,
    sku: `GZR-E2E-${index + 1}`,
    description: `报价列表交互测试记录 ${index + 1}`,
  }))
  const page2 = [{
    ...quotePayload.quotes[0],
    feishuRecordId: 'e2e-quote-011',
    localId: 'e2e-local-011',
    sku: 'GZR-E2E-11',
    description: '报价列表交互测试记录 11',
  }]
  const allIds = [...page1, ...page2].map((quote) => quote.feishuRecordId)
  let idsRequestCount = 0
  await mockAuthenticatedList(page, async (route) => {
    const url = new URL(route.request().url())
    if (url.searchParams.get('idsOnly') === '1') {
      idsRequestCount += 1
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ids: allIds, total: 11 }) })
      return
    }
    const pageNo = Number(url.searchParams.get('page') || '1')
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        quotes: pageNo === 2 ? page2 : page1,
        total: 11,
        summary: { all: 11, businessConfirmation: 11, quoteReview: 0, approved: 0, returned: 0 },
      }),
    })
  })

  await page.goto('/quotes')
  const header = page.locator('[data-workspace-select-all="quote"]')
  await expect(header).toHaveAttribute('data-select-state', 'none')
  await expect(header).toHaveCSS('background-color', 'rgb(255, 255, 255)')
  await header.click()
  await expect(header).toHaveAttribute('data-select-state', 'page')
  await expect(header).toHaveCSS('background-color', 'rgb(255, 255, 255)')
  await expect(page.getByText('已选择 10 条（当前页）')).toBeVisible()
  await expect(page.getByRole('button', { name: '取消选择' })).toBeVisible()
  await header.click()
  await expect(header).toHaveAttribute('data-select-state', 'none')
  await expect(header).toHaveCSS('background-color', 'rgb(255, 255, 255)')
  await expect(page.getByText('已选择', { exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '取消选择' })).toHaveCount(0)
  expect(idsRequestCount).toBe(0)

  await page.getByRole('checkbox', { name: '选择报价 e2e-quote-001' }).check()
  await page.getByRole('button', { name: '下一页' }).click()
  await expect(page.getByRole('group', { name: '第 2 / 2 页' })).toBeVisible()
  await expect(page.getByRole('textbox', { name: '页码' })).toHaveValue('2')
  await expect(page.getByText('GZR-E2E-11')).toBeVisible()
  await expect(header).toHaveAttribute('data-select-state', 'none')
  await expect(header).toHaveAttribute('aria-label', '选择当前页报价，已选其他页')
  await expect(page.getByText('已选择 1 条（含其他页）')).toBeVisible()
  await expect(page.getByRole('checkbox', { name: '选择报价 e2e-quote-011' })).not.toBeChecked()
  await page.getByRole('button', { name: '复制报价' }).click()
  await expect(page.getByRole('dialog', { name: '请确认操作' })).toContainText('其中 1 条在其他页。')
  await page.getByRole('button', { name: '取消', exact: true }).click()
  await page.getByRole('button', { name: '取消选择' }).click()
  await expect(header).toHaveAttribute('data-select-state', 'none')
  await expect(page.getByRole('button', { name: '取消选择' })).toHaveCount(0)
})

test('quote list page input jumps to a numbered page', async ({ page }) => {
  const quoteRequests: string[] = []
  await mockAuthenticatedList(page, async (route) => {
    quoteRequests.push(route.request().url())
    const pageNo = Number(new URL(route.request().url()).searchParams.get('page') || '1')
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ...quotePayload,
        quotes: [{ ...quotePayload.quotes[0], sku: pageNo === 3 ? 'GZR-E2E-PAGE-3' : 'GZR-E2E-1' }],
        total: 25,
      }),
    })
  })

  await page.goto('/quotes')
  const pageInput = page.getByRole('textbox', { name: '页码' })
  await expect(pageInput).toHaveValue('1')
  await pageInput.fill('3')
  await pageInput.press('Enter')
  await expect.poll(() => {
    const url = [...quoteRequests].reverse().find((item) => item.includes('/api/quotes?'))
    return url ? new URL(url).searchParams.get('page') : null
  }).toBe('3')
  await expect(pageInput).toHaveValue('3')
  await expect(page.getByRole('group', { name: '第 3 / 3 页' })).toBeVisible()
  await expect(page.getByText('GZR-E2E-PAGE-3')).toBeVisible()
})
