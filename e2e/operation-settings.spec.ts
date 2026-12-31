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

async function mockAuth(page: Page, roles = userPayload.user.roles) {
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
    body: JSON.stringify({ ...userPayload, user: { ...userPayload.user, roles } }),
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

async function setOperationSetting(page: Page, name: '新标签页打开记录' | '弹窗内打开旧系统记录' | '仅勾选列切换选中' | '详情自动保存' | '使用新版表格创建报价', checked: boolean) {
  const returnPath = new URL(page.url()).pathname
  await page.goto('/settings')
  const checkbox = page.getByRole('checkbox', { name })
  if (checked) await checkbox.check()
  else await checkbox.uncheck()
  await expect(checkbox).toHaveJSProperty('checked', checked)
  await page.goto(returnPath)
}

async function setOpenRecordsInNewTab(page: Page, checked: boolean) {
  await setOperationSetting(page, '新标签页打开记录', checked)
}

async function waitForQuoteList(page: Page) {
  await expect(page.getByRole('checkbox', { name: '选择报价 e2e-quote-001' })).toBeVisible({ timeout: 20_000 })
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
  await page.goto('/settings')
  const dialog = page.getByRole('main')
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('checkbox', { name: '新标签页打开记录' })).toBeChecked()
  await expect(dialog.getByRole('checkbox', { name: '仅勾选列切换选中' })).toBeChecked()
  await expect(dialog.getByRole('checkbox', { name: '列表页面竖向滚动' })).toHaveCount(0)
  await expect(dialog.getByText('列表显示', { exact: true })).toHaveCount(0)
  await expect(dialog.getByRole('checkbox', { name: '详情自动保存' })).not.toBeChecked()
  await expect(dialog.getByRole('checkbox', { name: '弹窗内打开旧系统记录' })).toBeChecked()
  await expect(dialog.getByRole('radio', { name: '点击按钮', exact: true })).toBeChecked()
  await expect(dialog.getByRole('radio', { name: '右键菜单', exact: true })).not.toBeChecked()
  await page.goto('/quotes')
  await page.getByRole('button', { name: '显示设置' }).click()
  await expect(page.getByRole('radio', { name: '中', exact: true })).toBeChecked()
  await expect(page.getByRole('radio', { name: '整页', exact: true })).toBeChecked()
  await expect(page.getByRole('radio', { name: '顶部', exact: true })).toBeChecked()
  await page.keyboard.press('Escape')
  await expect(tableScroller(page)).toHaveAttribute('data-page-vertical-scroll', 'true')
  await expect(tableScroller(page)).toHaveAttribute('data-h-scroll-position', 'top')
  await expect(page.locator('[data-workspace-table-top-scroll]')).toHaveCount(1)

  const popup = await clickOpensNewTab(page, page.locator('tbody tr').first())
  await expect(popup).toHaveURL(/\/quotes\/e2e-quote-001$/)
  await expect(page).toHaveURL(/\/quotes$/)
})

test('quote creation switches to the pasteable grid only after enabling the setting', async ({ page }) => {
  await mockAuth(page, [...userPayload.user.roles, { code: 'sales', name: '业务员' }])
  await page.goto('/quotes')
  await waitForQuoteList(page)
  await expect(page.getByRole('link', { name: '个人设置' })).toHaveAttribute('href', '/settings')
  const quoteCreateButton = page.getByRole('button', { name: '新建报价', exact: true })
  const batchBar = page.locator('[data-workspace-batch-bar]')
  const quoteCreateEnd = batchBar.locator('[data-workspace-action-end]')
  await expect(quoteCreateEnd.getByRole('button', { name: '新建报价', exact: true })).toBeVisible()
  await expect(batchBar.locator(':scope > :last-child')).toHaveAttribute('data-workspace-action-end', 'true')

  await page.goto('/settings')
  const gridToggle = page.getByRole('checkbox', { name: '使用新版表格创建报价' })
  await expect(gridToggle).not.toBeChecked()
  await gridToggle.check()
  await page.goto('/quotes')
  await quoteCreateButton.click()
  await expect(page.getByRole('dialog', { name: '新建报价' })).toBeVisible()
  await expect(page.getByText('每行一款产品，单款与批量统一填写。')).toBeVisible()
  await expect(page.getByRole('textbox', { name: '第1行 SKU' })).toBeVisible()
  await expect(page.getByLabel('自定义行高')).toHaveAttribute('max', '200')
  await page.getByLabel('第1行 SKU', { exact: true }).evaluate((target) => {
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', 'MAT-PASTE-01\t描述一\tS925\t戒指\t客户一\nMAT-PASTE-02\t描述二\t14K\t耳钉\t客户二')
    target.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
  })
  await expect(page.getByLabel('第2行 SKU', { exact: true })).toHaveValue('MAT-PASTE-02')
  const firstMaterial = page.getByRole('combobox', { name: '第1行 材质', exact: true })
  await expect(firstMaterial).toHaveText('S925')
  await firstMaterial.click()
  await page.getByRole('listbox', { name: '第1行 材质', exact: true }).getByRole('option', { name: '14K', exact: true }).click()
  await expect(firstMaterial).toHaveText('14K')
  await page.getByLabel('第1行产品图片，点击后可粘贴图片').evaluate((target) => {
    const clipboardData = new DataTransfer()
    clipboardData.items.add(new File(['test image'], 'clipboard.png', { type: 'image/png' }))
    target.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
  })
  await expect(page.getByRole('img', { name: 'clipboard.png' })).toHaveCount(1)
})

test('quote grid images scale with row height and support hover preview, modal view, and single-image deletion', async ({ page }) => {
  await mockAuth(page, [...userPayload.user.roles, { code: 'sales', name: '业务员' }])
  await page.goto('/settings')
  await page.getByRole('checkbox', { name: '使用新版表格创建报价' }).check()
  await page.goto('/quotes')
  await waitForQuoteList(page)
  await page.getByRole('button', { name: '新建报价', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '新建报价' })
  const imageCell = page.getByLabel('第1行产品图片，点击后可粘贴图片')
  await imageCell.evaluate((target) => {
    const clipboardData = new DataTransfer()
    clipboardData.items.add(new File(['first'], 'first.png', { type: 'image/png' }))
    clipboardData.items.add(new File(['second'], 'second.png', { type: 'image/png' }))
    target.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
  })
  await expect(dialog.getByRole('img', { name: 'first.png' })).toHaveCount(1)
  await expect(dialog.getByRole('img', { name: 'second.png' })).toHaveCount(1)
  const first = dialog.getByRole('button', { name: '查看第1行图片 first.png' })
  await first.hover()
  await expect(page.locator('[data-image-hover-preview]')).toBeVisible()
  await first.click()
  await expect(page.getByRole('dialog', { name: 'first.png' })).toBeVisible()
  await page.getByRole('button', { name: '关闭图片预览' }).click()
  await expect(page.getByRole('dialog', { name: 'first.png' })).toHaveCount(0)
  const row = dialog.getByRole('img', { name: 'first.png' }).locator('..').locator('..')
  await row.getByRole('button', { name: '删除第1行图片 first.png' }).click()
  await expect(dialog.getByRole('img', { name: 'first.png' })).toHaveCount(0)
  await expect(dialog.getByRole('img', { name: 'second.png' })).toHaveCount(1)
  await dialog.getByLabel('自定义行高').fill('121')
  await expect(dialog.getByRole('img', { name: 'second.png' })).toHaveCSS('width', '107px')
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
  await page.getByRole('button', { name: '定位单据编号列' }).click()
  await expect(page.getByRole('dialog', { name: '字段配置' })).toHaveCount(0)

  const laborRecordLink = page.getByRole('link', { name: 'recvLabor1' })
  await expect(laborRecordLink).toBeVisible()
  await laborRecordLink.click()
  await expect(page).toHaveURL(/\/labor-fee\/recvLabor1$/)
  await expect(page.getByRole('button', { name: '返回列表' })).toBeVisible()

  await page.goto('/labor-fee')
  await waitForLaborList(page)
  await page.getByRole('button', { name: '字段配置' }).click()
  await page.getByRole('button', { name: '定位关联报价列' }).click()
  await expect(page.getByRole('dialog', { name: '字段配置' })).toHaveCount(0)
  const relatedQuote = page.getByRole('link', { name: 'recvQuoteLinked' })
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
  await page.goto('/settings')
  await expect(page.getByRole('checkbox', { name: '新标签页打开记录' })).not.toBeChecked()
  await expect(page.getByRole('checkbox', { name: '仅勾选列切换选中' })).toBeChecked()
  await expect(page.getByRole('checkbox', { name: '详情自动保存' })).not.toBeChecked()
})

test('keeps quote auto-save after reload', async ({ page }) => {
  await mockAuth(page)
  await page.goto('/quotes')
  await waitForQuoteList(page)
  await setOperationSetting(page, '详情自动保存', true)
  await page.reload()
  await waitForQuoteList(page)
  await page.goto('/settings')
  await expect(page.getByRole('checkbox', { name: '详情自动保存' })).toBeChecked()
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
  await page.goto('/settings')
  await expect(page.getByRole('checkbox', { name: '仅勾选列切换选中' })).not.toBeChecked()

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

test('list scroll control keeps the table scrolling inside the viewport', async ({ page }) => {
  await mockAuth(page)
  await page.goto('/quotes')
  await waitForQuoteList(page)
  const table = tableScroller(page)
  await expect(table).toHaveAttribute('data-page-vertical-scroll', 'true')
  await page.getByRole('button', { name: '显示设置' }).click()
  await page.getByRole('radio', { name: '列表', exact: true }).check()
  await expect(page.getByRole('radio', { name: '顶部' })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(table).toHaveAttribute('data-page-vertical-scroll', 'false')
  await expect(table).toHaveAttribute('data-h-scroll-position', 'none')
  await expect(page.locator('[data-workspace-table-top-scroll]')).toHaveCount(0)
  await expect(page.locator('[data-workspace-table-bottom-scroll]')).toHaveCount(0)
  await expect.poll(() => table.evaluate((el) => getComputedStyle(el).overflowY)).toBe('auto')
  await expect.poll(() => table.evaluate((el) => getComputedStyle(el).overflowX)).toBe('auto')
  await expect(page.locator('[data-app-page-shell]')).toHaveClass(/overflow-hidden/)
  await page.reload()
  await waitForQuoteList(page)
  await expect(tableScroller(page)).toHaveAttribute('data-page-vertical-scroll', 'false')
  await expect(page.locator('[data-workspace-table-top-scroll]')).toHaveCount(0)
  await page.getByRole('button', { name: '显示设置' }).click()
  await expect(page.getByRole('radio', { name: '列表', exact: true })).toBeChecked()
  await page.getByRole('radio', { name: '整页', exact: true }).check()
  await expect(tableScroller(page)).toHaveAttribute('data-page-vertical-scroll', 'true')
  await expect(page.getByRole('radio', { name: '顶部' })).toBeChecked()
})

test('horizontal scrollbar can move from the table top to the bottom while page scroll is on', async ({ page }) => {
  await mockAuth(page)
  await page.goto('/quotes')
  await waitForQuoteList(page)
  const table = tableScroller(page)
  await expect(table).toHaveAttribute('data-h-scroll-position', 'top')
  const topBar = page.locator('[data-workspace-table-top-scroll]')
  await expect(topBar).toHaveCount(1)

  await page.getByRole('button', { name: '显示设置' }).click()
  await page.getByRole('radio', { name: '底部' }).check()
  await expect(page.getByRole('radio', { name: '底部' })).toBeChecked()
  await page.keyboard.press('Escape')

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
  await page.getByRole('button', { name: '显示设置' }).click()
  await expect(page.getByRole('radio', { name: '底部' })).toBeChecked()
})

test('display settings change row height immediately and persist across lists that support it', async ({ page }, testInfo) => {
  await mockAuth(page)
  await page.route('**/api/production-workspace?*', (route) => route.fulfill({ json: {
    records: [], total: 0, summary: { all: 0, todo: 0, assign: 0, cad_submit: 0, cad: 0, supplier: 0, sample: 0, follow: 0, done: 0, void: 0 },
  } }))
  await page.route('**/api/supplier-contracts?*', (route) => route.fulfill({ json: { records: [], total: 0, summary: { total: 0, byStatus: {} } } }))
  await page.goto('/quotes')
  await waitForQuoteList(page)
  const trigger = page.getByRole('button', { name: '显示设置' })
  const fields = page.getByRole('button', { name: '字段配置' })
  const triggerBox = await trigger.boundingBox()
  const fieldsBox = await fields.boundingBox()
  expect(fieldsBox!.x + fieldsBox!.width).toBeLessThanOrEqual(triggerBox!.x)
  expect(triggerBox!.y).toBe(fieldsBox!.y)
  await trigger.click()
  const display = page.getByRole('dialog', { name: '列表显示设置' })
  const firstCell = page.locator('tbody tr').first().locator('td').first()
  for (const [label, height] of [['低', 64], ['高', 120], ['中', 80]] as const) {
    await display.getByRole('radio', { name: label, exact: true }).check()
    await expect(firstCell).toHaveClass(new RegExp(`h-\\[${height}px\\]`))
    if (height > 64) await expect.poll(() => firstCell.evaluate((el) => Math.round(el.getBoundingClientRect().height))).toBe(height)
  }
  await display.getByRole('radio', { name: '高', exact: true }).check()
  await display.getByRole('radio', { name: '列表', exact: true }).check()
  await page.screenshot({ path: `logs/list-display-${testInfo.project.name}-20261028.png` })
  await page.keyboard.press('Escape')
  await expect(display).toHaveCount(0)
  await expect(trigger).toBeFocused()
  await fields.click()
  await expect(page.getByRole('dialog', { name: '报价字段配置' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: '重置筛选' })).toHaveCount(0)
  await page.reload()
  await waitForQuoteList(page)
  await expect(tableScroller(page)).toHaveAttribute('data-page-vertical-scroll', 'false')
  await expect.poll(() => firstCell.evaluate((el) => Math.round(el.getBoundingClientRect().height))).toBe(120)

  for (const path of ['/production-orders', '/labor-fee', '/supplier-contracts']) {
    await page.goto(path)
    await trigger.click()
    await expect(display.getByRole('radio', { name: '列表', exact: true })).toBeChecked()
    if (path === '/production-orders') {
      await expect(display.getByRole('radio', { name: '高', exact: true })).toHaveCount(0)
    } else {
      await expect(display.getByRole('radio', { name: '高', exact: true })).toBeChecked()
    }
    const box = await display.boundingBox()
    expect(box!.x).toBeGreaterThanOrEqual(0)
    expect(box!.x + box!.width).toBeLessThanOrEqual(page.viewportSize()!.width)
    await page.getByRole('button', { name: '字段配置' }).click()
    await expect(display).toHaveCount(0)
    await page.keyboard.press('Escape')
  }
  await trigger.click()
  await display.getByRole('radio', { name: '低', exact: true }).check()
  await display.getByRole('radio', { name: '整页', exact: true }).check()
  await page.goto('/quotes')
  await waitForQuoteList(page)
  await expect(tableScroller(page)).toHaveAttribute('data-page-vertical-scroll', 'true')
  await expect(firstCell).toHaveClass(/h-\[64px\]/)
})
