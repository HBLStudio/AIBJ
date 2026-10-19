import { expect, type Locator, type Page, test } from '@playwright/test'
import { clickOpensNewTab, dblclickOpensNewTab, pressOpensNewTab } from './newTab'

test.describe.configure({ timeout: 45_000 })

const userPayload = {
  user: {
    unionId: 'e2e-admin-union',
    name: '测试管理员',
    enName: null,
    email: 'admin@example.com',
    avatarUrl: null,
    roles: [{ code: 'super_admin', name: '超级管理员' }],
  },
}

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
    recognitionStatus: '识别成功',
    recognitionStartedAt: '2026-09-01T08:59:00.000Z',
    recognitionCompletedAt: '2026-09-01T09:00:00.000Z',
  }],
  total: 1,
  summary: { all: 1, businessConfirmation: 1, quoteReview: 0, approved: 0, returned: 0 },
}

const laborRecord = {
  id: 'labor-1',
  feishuRecordId: 'recvLabor1',
  productionRecordId: 'prod-1',
  relatedQuoteId: 'recvQuoteLinked',
  sku: 'GZR1127-14K-50-2.5U',
  quantity: '15',
  material: 'S925',
  style: '戒指',
  supplierName: '自营纯银',
  laborType: '原始工费',
  laborStatus: '报价处理',
  quoter: null,
  finalAmount: 0,
  purchaseCost: 81.5,
  plateFee: 30,
  finalPlateFee: null,
  syncStatus: 'synced',
  updatedAt: '2026-09-08T06:54:00.000Z',
}

async function mockAuth(page: Page) {
  await page.addInitScript(() => {
    class MockEventSource extends EventTarget {
      constructor(url) {
        super()
        this.url = url
        queueMicrotask(() => this.dispatchEvent(new Event('open')))
      }
      close() {}
    }
    window.EventSource = MockEventSource
  })
  const context = page.context()
  await context.route('**/api/auth/me', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(userPayload),
  }))
  await context.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await context.route('**/api/quotes?*', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(quotePayload),
  }))
  await context.route('**/api/quotes/e2e-quote-001', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ ...quotePayload.quotes[0] }),
  }))
  await context.route('**/api/quotes/recvQuoteLinked', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ ...quotePayload.quotes[0], feishuRecordId: 'recvQuoteLinked' }),
  }))
  await context.route('**/api/labor-fee-confirmations**', async (route) => {
    if (route.request().url().includes('/recvLabor1')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ...laborRecord, productionQuoteId: 'pq-1' }),
      })
    }
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ records: [laborRecord], summary: { total: 1, byStatus: { 报价处理: 1 } }, total: 1 }),
    })
  })
}

async function setOperationSetting(page: Page, name: '新标签页打开记录' | '弹窗内打开旧系统记录' | '仅勾选列切换选中' | '列表页面竖向滚动' | '详情自动保存', checked: boolean) {
  await page.getByRole('button', { name: '操作设置' }).click()
  const dialog = page.getByRole('dialog', { name: '操作设置' })
  await expect(dialog).toBeVisible()
  const checkbox = dialog.getByRole('checkbox', { name })
  if (checked) await checkbox.check()
  else await checkbox.uncheck()
  await expect(checkbox).toHaveJSProperty('checked', checked)
  await page.getByRole('button', { name: '关闭操作设置' }).click()
  await expect(dialog).toHaveCount(0)
}

async function setOpenRecordsInNewTab(page: Page, checked: boolean) {
  await setOperationSetting(page, '新标签页打开记录', checked)
}

async function waitForQuoteList(page: Page) {
  await expect(page.getByRole('checkbox', { name: '选择报价 e2e-quote-001' })).toBeVisible()
}

async function waitForLaborList(page: Page) {
  await expect(page.getByRole('checkbox', { name: '选择工费记录 recvLabor1' })).toBeVisible()
}

async function clickRowToToggle(row: Locator) {
  await row.dispatchEvent('click', { bubbles: true, cancelable: true, composed: true, detail: 1 })
}

function tableScroller(page: Page) {
  return page.locator('[data-workspace-table-scroll]')
}

test('operation settings default to opening records in a new tab, checkbox-only selection and page vertical scroll', async ({ page }) => {
  await mockAuth(page)
  await page.goto('/quotes')
  await waitForQuoteList(page)
  await page.getByRole('button', { name: '操作设置' }).click()
  const dialog = page.getByRole('dialog', { name: '操作设置' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('checkbox', { name: '新标签页打开记录' })).toBeChecked()
  await expect(dialog.getByRole('checkbox', { name: '仅勾选列切换选中' })).toBeChecked()
  await expect(dialog.getByRole('checkbox', { name: '列表页面竖向滚动' })).toBeChecked()
  await expect(dialog.getByRole('checkbox', { name: '详情自动保存' })).not.toBeChecked()
  await expect(dialog.getByRole('checkbox', { name: '弹窗内打开旧系统记录' })).toBeChecked()
  await expect(dialog.getByRole('radio', { name: '顶部' })).toBeChecked()
  await expect(dialog.getByRole('radio', { name: '底部' })).not.toBeChecked()
  await page.getByRole('button', { name: '关闭操作设置' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(tableScroller(page)).toHaveAttribute('data-page-vertical-scroll', 'true')
  await expect(tableScroller(page)).toHaveAttribute('data-h-scroll-position', 'top')
  await expect(page.locator('[data-workspace-table-top-scroll]')).toHaveCount(1)

  const popup = await clickOpensNewTab(page, page.locator('tbody tr').first())
  await expect(popup).toHaveURL(/\/quotes\/e2e-quote-001$/)
  await expect(page).toHaveURL(/\/quotes$/)
})

test('unchecking new-tab setting opens quote, labor record ID and related quote in the current tab', async ({ page }) => {
  await mockAuth(page)
  await page.goto('/quotes')
  await waitForQuoteList(page)
  await setOpenRecordsInNewTab(page, false)

  await page.locator('tbody tr').first().click()
  await expect(page).toHaveURL(/\/quotes\/e2e-quote-001$/)
  await expect(page.getByRole('button', { name: '返回列表' })).toBeVisible()

  await page.goto('/labor-fee')
  await waitForLaborList(page)
  await page.getByRole('button', { name: '字段配置' }).click()
  await page.getByRole('button', { name: '显示记录 ID' }).click()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: '字段配置' })).toHaveCount(0)

  await page.getByRole('link', { name: 'recvLabor1' }).click()
  await expect(page).toHaveURL(/\/labor-fee\/recvLabor1$/)
  await expect(page.getByRole('button', { name: '返回列表' })).toBeVisible()

  await page.goto('/labor-fee')
  await waitForLaborList(page)
  const relatedQuote = page.getByRole('link', { name: 'recvQuoteLinked' })
  await relatedQuote.evaluate((el) => el.scrollIntoView({ inline: 'center', block: 'nearest' }))
  await relatedQuote.click()
  await expect(page).toHaveURL(/\/quotes\/recvQuoteLinked$/)
})

test('keeps the new-tab setting after reload', async ({ page }) => {
  await mockAuth(page)
  await page.goto('/quotes')
  await waitForQuoteList(page)
  await setOpenRecordsInNewTab(page, false)
  await page.reload()
  await waitForQuoteList(page)
  await page.getByRole('button', { name: '操作设置' }).click()
  const dialog = page.getByRole('dialog', { name: '操作设置' })
  await expect(dialog.getByRole('checkbox', { name: '新标签页打开记录' })).not.toBeChecked()
  await expect(dialog.getByRole('checkbox', { name: '仅勾选列切换选中' })).toBeChecked()
  await expect(dialog.getByRole('checkbox', { name: '详情自动保存' })).not.toBeChecked()
})

test('keeps quote auto-save after reload', async ({ page }) => {
  await mockAuth(page)
  await page.goto('/quotes')
  await waitForQuoteList(page)
  await setOperationSetting(page, '详情自动保存', true)
  await page.reload()
  await waitForQuoteList(page)
  await page.getByRole('button', { name: '操作设置' }).click()
  await expect(page.getByRole('dialog', { name: '操作设置' }).getByRole('checkbox', { name: '详情自动保存' })).toBeChecked()
})

test('unchecking checkbox-only selection lets a row click toggle instead of opening', async ({ page }) => {
  await mockAuth(page)
  await page.goto('/quotes')
  await waitForQuoteList(page)
  await setOperationSetting(page, '仅勾选列切换选中', false)

  const row = page.locator('tbody tr').first()
  const checkbox = row.getByRole('checkbox', { name: '选择报价 e2e-quote-001' })
  await expect(checkbox).not.toBeChecked()

  await clickRowToToggle(row)
  await expect(page).toHaveURL(/\/quotes$/)
  await expect(checkbox).toBeChecked()
  await expect(page.getByText('已选择 1 条')).toBeVisible()

  await clickRowToToggle(row)
  await expect(page).toHaveURL(/\/quotes$/)
  await expect(checkbox).not.toBeChecked()
  await expect(page.getByText('已选择 1 条')).toHaveCount(0)

  await row.focus()
  const popup = await pressOpensNewTab(page, row, 'Enter')
  await expect(popup).toHaveURL(/\/quotes\/e2e-quote-001$/)
  await expect(page).toHaveURL(/\/quotes$/)
  await popup.close()

  const dblPopup = await dblclickOpensNewTab(page, row)
  await expect(dblPopup).toHaveURL(/\/quotes\/e2e-quote-001$/)
  await expect(page).toHaveURL(/\/quotes$/)
})

test('keeps the checkbox-only selection setting after reload and lets a labor row click toggle', async ({ page }) => {
  await mockAuth(page)
  await page.goto('/quotes')
  await waitForQuoteList(page)
  await setOperationSetting(page, '仅勾选列切换选中', false)
  await page.reload()
  await waitForQuoteList(page)
  await page.getByRole('button', { name: '操作设置' }).click()
  await expect(page.getByRole('dialog', { name: '操作设置' }).getByRole('checkbox', { name: '仅勾选列切换选中' })).not.toBeChecked()
  await page.getByRole('button', { name: '关闭操作设置' }).click()

  await page.goto('/labor-fee')
  await waitForLaborList(page)
  const laborRow = page.locator('tbody tr').first()
  const laborCheckbox = laborRow.getByRole('checkbox', { name: '选择工费记录 recvLabor1' })
  await expect(laborCheckbox).not.toBeChecked()
  await clickRowToToggle(laborRow)
  await expect(page).toHaveURL(/\/labor-fee$/)
  await expect(laborCheckbox).toBeChecked()
  await expect(page.getByText('已选择 1 条')).toBeVisible()
  await clickRowToToggle(laborRow)
  await expect(page).toHaveURL(/\/labor-fee$/)
  await expect(laborCheckbox).not.toBeChecked()

  const laborPopup = await dblclickOpensNewTab(page, laborRow)
  await expect(laborPopup).toHaveURL(/\/labor-fee\/recvLabor1$/)
  await expect(page).toHaveURL(/\/labor-fee$/)
})

test('unchecking list page vertical scroll keeps the table scrolling inside the viewport', async ({ page }) => {
  await mockAuth(page)
  await page.goto('/quotes')
  await waitForQuoteList(page)
  const table = tableScroller(page)
  await expect(table).toHaveAttribute('data-page-vertical-scroll', 'true')
  await setOperationSetting(page, '列表页面竖向滚动', false)
  await expect(table).toHaveAttribute('data-page-vertical-scroll', 'false')
  await expect(table).toHaveAttribute('data-h-scroll-position', 'none')
  await expect(page.locator('[data-workspace-table-top-scroll]')).toHaveCount(0)
  await expect(page.locator('[data-workspace-table-bottom-scroll]')).toHaveCount(0)
  await expect.poll(() => table.evaluate((el) => getComputedStyle(el).overflowY)).toBe('auto')
  await expect.poll(() => table.evaluate((el) => getComputedStyle(el).overflowX)).toBe('auto')
  await expect(page.locator('[data-app-page-shell]')).toHaveClass(/overflow-hidden/)
  await page.getByRole('button', { name: '操作设置' }).click()
  const dialog = page.getByRole('dialog', { name: '操作设置' })
  await expect(dialog.getByRole('checkbox', { name: '列表页面竖向滚动' })).not.toBeChecked()
  await expect(dialog.getByRole('radio', { name: '顶部' })).toHaveCount(0)
  await page.getByRole('button', { name: '关闭操作设置' }).click()
  await page.reload()
  await waitForQuoteList(page)
  await page.getByRole('button', { name: '操作设置' }).click()
  await expect(page.getByRole('dialog', { name: '操作设置' }).getByRole('checkbox', { name: '列表页面竖向滚动' })).not.toBeChecked()
  await page.getByRole('button', { name: '关闭操作设置' }).click()
  await expect(tableScroller(page)).toHaveAttribute('data-page-vertical-scroll', 'false')
  await expect(page.locator('[data-workspace-table-top-scroll]')).toHaveCount(0)
})

test('horizontal scrollbar can move from the table top to the bottom while page scroll is on', async ({ page }) => {
  await mockAuth(page)
  await page.goto('/quotes')
  await waitForQuoteList(page)
  const table = tableScroller(page)
  await expect(table).toHaveAttribute('data-h-scroll-position', 'top')
  const topBar = page.locator('[data-workspace-table-top-scroll]')
  await expect(topBar).toHaveCount(1)

  await page.getByRole('button', { name: '操作设置' }).click()
  const dialog = page.getByRole('dialog', { name: '操作设置' })
  await dialog.getByRole('radio', { name: '底部' }).check()
  await expect(dialog.getByRole('radio', { name: '底部' })).toBeChecked()
  await page.getByRole('button', { name: '关闭操作设置' }).click()

  await expect(table).toHaveAttribute('data-h-scroll-position', 'bottom')
  await expect(page.locator('[data-workspace-table-top-scroll]')).toHaveCount(0)
  const bottomBar = page.locator('[data-workspace-table-bottom-scroll]')
  await expect(bottomBar).toHaveCount(1)
  const tableBox = await table.boundingBox()
  const bottomBox = await bottomBar.boundingBox()
  if (tableBox && bottomBox && bottomBox.height > 0) {
    expect(bottomBox.y).toBeGreaterThanOrEqual(tableBox.y + tableBox.height - 2)
  }

  await page.reload()
  await waitForQuoteList(page)
  await expect(tableScroller(page)).toHaveAttribute('data-h-scroll-position', 'bottom')
  await page.getByRole('button', { name: '操作设置' }).click()
  await expect(page.getByRole('dialog', { name: '操作设置' }).getByRole('radio', { name: '底部' })).toBeChecked()
})
