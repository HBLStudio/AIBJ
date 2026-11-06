import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import JSZip from 'jszip'
import { clickOpensNewTab } from './newTab'
import { expectMaterialStyleCell, expectWorkspaceIdentityColumnsFrozen, scrollWorkspaceFilterTriggerIntoView } from './workspaceFreeze'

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

const quoterPayload = {
  user: {
    unionId: 'e2e-quoter-union',
    name: '测试报价员',
    enName: null,
    email: 'quoter@example.com',
    avatarUrl: null,
    roles: [{ code: 'quoter', name: '报价员' }],
  },
}

const bossPayload = {
  user: {
    unionId: 'e2e-boss-union',
    name: '测试老板',
    enName: null,
    email: 'boss@example.com',
    avatarUrl: null,
    roles: [{ code: 'boss', name: '老板' }],
  },
}

const readerPayload = {
  user: {
    unionId: 'e2e-reader-union',
    name: '确认工费只读',
    enName: null,
    email: 'reader@example.com',
    avatarUrl: null,
    roles: [{ code: 'labor_fee_reader', name: '确认工费只读' }],
  },
}

const processingRecord = {
  id: 'labor-processing',
  feishuRecordId: 'recvLaborProcessing',
  productionRecordId: 'prod-processing',
  sku: 'SKU-PROCESSING',
  quantity: '10',
  supplierName: '自营纯银',
  laborType: '原始工费',
  laborStatus: '报价处理',
  quoter: { unionId: 'e2e-quoter-union', name: '测试报价员' },
  finalAmount: 0,
  purchaseCost: 81.5,
  plateFee: 80,
  finalPlateFee: null,
  syncStatus: 'synced',
  updatedAt: '2026-09-08T06:54:00.000Z',
}

const approvedRecord = {
  id: 'labor-approved',
  feishuRecordId: 'recvLaborApproved',
  productionRecordId: 'prod-approved',
  sku: 'SKU-APPROVED',
  quantity: '8',
  supplierName: '自营纯银',
  laborType: '原始工费',
  laborStatus: '审核通过',
  quoter: { unionId: 'e2e-quoter-union', name: '测试报价员' },
  finalAmount: 120,
  purchaseCost: 81.5,
  plateFee: 80,
  finalPlateFee: 50,
  syncStatus: 'synced',
  updatedAt: '2026-09-08T07:00:00.000Z',
}

const pendingReviewRecord = {
  id: 'labor-pending',
  feishuRecordId: 'recvLaborPending',
  productionRecordId: 'prod-pending',
  sku: 'SKU-PENDING',
  quantity: '6',
  supplierName: '自营纯银',
  laborType: '原始工费',
  laborStatus: '老板审核',
  quoter: { unionId: 'e2e-quoter-union', name: '测试报价员' },
  finalAmount: 80,
  purchaseCost: 60,
  plateFee: 40,
  finalPlateFee: 20,
  syncStatus: 'synced',
  updatedAt: '2026-09-08T07:10:00.000Z',
}

const laborPayload = {
  records: [{
    id: 'labor-1',
    feishuRecordId: 'recvLabor1',
    productionRecordId: 'prod-1',
    sku: 'GZR1127-14K-50-2.5U',
    quantity: '15',
    material: 'S925',
    style: '戒指',
    supplierName: '自营纯银',
    laborType: null,
    laborStatus: null,
    quoter: null,
    finalAmount: 0,
    purchaseCost: 81.5,
    plateFee: 30,
    finalPlateFee: null,
    syncStatus: 'synced',
    updatedAt: '2026-09-08T06:54:00.000Z',
  }],
  summary: { total: 1, byStatus: {} },
}

const mixedSummary = { total: 2, byStatus: { 报价处理: 1, 审核通过: 1 } }

test('opens labor details from a selected row and only toggles from the checkbox column', async ({ page }) => {
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(userPayload) }))
  await page.route('**/api/labor-fee-confirmations**', async (route) => {
    if (route.request().url().includes('/actions')) return route.fallback()
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ records: [processingRecord, approvedRecord], summary: mixedSummary, total: 2 }),
    })
  })

  await page.goto('/labor-fee')
  const firstRow = page.locator('tbody tr').nth(0)
  const secondRow = page.locator('tbody tr').nth(1)
  const firstCheckbox = firstRow.getByRole('checkbox', { name: '选择工费记录 recvLaborProcessing' })
  const secondCheckbox = secondRow.getByRole('checkbox', { name: '选择工费记录 recvLaborApproved' })

  await firstCheckbox.check()
  await expect(page.getByText('已选择 1 条')).toBeVisible()
  await secondRow.locator('td').first().click({ position: { x: 4, y: 8 } })
  await expect(secondCheckbox).toBeChecked()
  await expect(page.getByText('已选择 2 条')).toBeVisible()
  await expect(page).toHaveURL(/\/labor-fee$/)

  const popup = await clickOpensNewTab(page, firstRow)
  await expect(popup).toHaveURL(/\/labor-fee\/recvLaborProcessing$/)
  await expect(page).toHaveURL(/\/labor-fee$/)
  await expect(firstCheckbox).toBeChecked()
  await expect(secondCheckbox).toBeChecked()
  await expect(page.getByText('已选择 2 条')).toBeVisible()
})

test('keeps labor column filters next to the header like the quote list', async ({ page }) => {
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(userPayload) }))
  await page.route('**/api/labor-fee-confirmations**', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(laborPayload) }))

  await page.goto('/labor-fee')

  await expect(page.getByText('GZR1127-14K-50-2.5U')).toBeVisible()
  await expect(page.getByText(/"type": "text"/)).toHaveCount(0)
  await expect(page.getByText('自营纯银', { exact: true })).toBeVisible()

  const trigger = page.getByRole('button', { name: '筛选工费类型' })
  await scrollWorkspaceFilterTriggerIntoView(trigger)
  await trigger.click()
  const dialog = page.getByRole('dialog', { name: '列筛选' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('button', { name: '候选值' })).toBeVisible()
  await expect(dialog.getByText('原始工费')).toBeVisible()

  const triggerBox = await trigger.boundingBox()
  const dialogBox = await dialog.boundingBox()
  expect(triggerBox).toBeTruthy()
  expect(dialogBox).toBeTruthy()
  expect(dialogBox!.y).toBeGreaterThan((triggerBox!.y) - 8)
  expect(dialogBox!.y).toBeLessThan(triggerBox!.y + triggerBox!.height + 24)
  expect(Math.abs(dialogBox!.x - triggerBox!.x)).toBeLessThan(160)
})

test('opens the old-system labor record in the shared large dialog by default', async ({ page }) => {
  const legacyLaborPayload = {
    ...laborPayload,
    records: [{
      ...laborPayload.records[0],
      legacyLaborId: 'recLegacyLaborE2E01',
      legacyLaborUrl: 'https://www.u622068.nyat.app:43428/?laborFeeRecordId=recLegacyLaborE2E01',
    }],
  }
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(userPayload) }))
  await page.route('**/api/labor-fee-confirmations**', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(legacyLaborPayload) }))
  await page.route('https://www.u622068.nyat.app:43428/**', async (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>Legacy labor</title>' }))

  await page.goto('/labor-fee')
  const legacyLink = page.getByRole('link', { name: 'recLegacyLaborE2E01' })
  await expect(legacyLink).toBeVisible()
  await legacyLink.click()

  const dialog = page.getByRole('dialog', { name: '旧系统工费 · recLegacyLaborE2E01' })
  await expect(dialog).toBeVisible()
  await expect(dialog.locator('iframe')).toHaveAttribute('src', 'https://www.u622068.nyat.app:43428/?laborFeeRecordId=recLegacyLaborE2E01')
  await expect(dialog.getByText('旧系统若显示拒绝连接')).toHaveCount(0)
  await expect(dialog.getByRole('link', { name: '在新标签页打开旧系统记录' })).toHaveAttribute('href', 'https://www.u622068.nyat.app:43428/?laborFeeRecordId=recLegacyLaborE2E01')
})

test('filters labor images by empty or not empty and amounts by number', async ({ page }) => {
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(userPayload) }))
  await page.route('**/api/labor-fee-confirmations**', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(laborPayload) }))

  await page.goto('/labor-fee')
  await expect(page.getByText('GZR1127-14K-50-2.5U')).toBeVisible()

  await page.getByRole('button', { name: '筛选产品图' }).click()
  const imageFilter = page.getByRole('dialog', { name: '列筛选' })
  await expect(imageFilter.getByRole('button', { name: '为空', exact: true })).toBeVisible()
  await expect(imageFilter.getByRole('button', { name: '不为空', exact: true })).toBeVisible()
  await expect(imageFilter.getByRole('button', { name: '包含文本' })).toHaveCount(0)
  await expect(imageFilter.getByText('包含内容')).toHaveCount(0)
  await imageFilter.getByRole('button', { name: '取消' }).click()
  await expect(imageFilter).toHaveCount(0)

  const amountTrigger = page.getByRole('button', { name: '筛选最终价格', exact: true })
  await scrollWorkspaceFilterTriggerIntoView(amountTrigger)
  await amountTrigger.click()
  const numberFilter = page.getByRole('dialog', { name: '列筛选' })
  await expect(numberFilter.getByRole('button', { name: '按数值' })).toBeVisible()
  await expect(numberFilter.getByText('包含内容')).toHaveCount(0)
  await expect(numberFilter.getByPlaceholder('输入数值')).toBeVisible()
  await numberFilter.getByRole('button', { name: '取消' }).click()
  await expect(numberFilter).toHaveCount(0)

  const purchaseCostTrigger = page.getByRole('button', { name: '筛选采购成本', exact: true })
  await scrollWorkspaceFilterTriggerIntoView(purchaseCostTrigger)
  await purchaseCostTrigger.click()
  const purchaseCostFilter = page.getByRole('dialog', { name: '列筛选' })
  await expect(purchaseCostFilter.getByRole('button', { name: '按数值' })).toBeVisible()
  await purchaseCostFilter.getByRole('button', { name: '取消' }).click()

  const customerPlateFeeHeader = page.locator('th[data-workspace-column="plateFee"]')
  await expect(customerPlateFeeHeader.getByText('业务报给客户的版费', { exact: true })).toBeAttached()
  await expect(page.getByRole('columnheader', { name: '版费', exact: true })).toHaveCount(0)
  const plateFeeTrigger = page.getByRole('button', { name: '筛选业务报给客户的版费', exact: true })
  await scrollWorkspaceFilterTriggerIntoView(plateFeeTrigger)
  await plateFeeTrigger.click()
  const plateFeeFilter = page.getByRole('dialog', { name: '列筛选' })
  await expect(plateFeeFilter.getByRole('button', { name: '按数值' })).toBeVisible()
  await plateFeeFilter.getByRole('button', { name: '取消' }).click()

  const finalPlateFeeTrigger = page.getByRole('button', { name: '筛选最终版费', exact: true })
  await scrollWorkspaceFilterTriggerIntoView(finalPlateFeeTrigger)
  await finalPlateFeeTrigger.click()
  const finalPlateFeeFilter = page.getByRole('dialog', { name: '列筛选' })
  await expect(finalPlateFeeFilter.getByRole('button', { name: '按数值' })).toBeVisible()
})

test('keeps labor status card totals after selecting a status', async ({ page }) => {
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(userPayload) }))
  await page.route('**/api/labor-fee-confirmations**', async (route) => {
    const url = new URL(route.request().url())
    const status = url.searchParams.get('status')
    const records = status === '审核通过' ? [approvedRecord] : status === '报价处理' ? [processingRecord] : [processingRecord, approvedRecord]
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ records, summary: mixedSummary }) })
  })

  await page.goto('/labor-fee')
  const stats = page.locator('.workspace-stats')
  await expect(stats.getByRole('button', { name: /全部工费/ })).toContainText('2')
  await expect(stats.getByRole('button', { name: /报价处理/ })).toContainText('1')
  await expect(stats.getByRole('button', { name: /审核通过/ })).toContainText('1')
  await expect(page.getByLabel('批量工费操作').getByRole('button', { name: '批量导出' })).toHaveCount(0)
  await expect(page.getByText('SKU-PROCESSING')).toBeVisible()
  await expect(page.getByText('SKU-APPROVED')).toBeVisible()
  await expect(page.getByRole('link', { name: 'SKU-PROCESSING' })).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'SKU-APPROVED' })).toHaveCount(0)
  const table = page.locator('table')
  await expect(table.getByText('报价处理', { exact: true })).toHaveClass(/#2d6a7e/)
  await expect(table.getByText('审核通过', { exact: true })).toHaveClass(/#087f68/)

  await stats.getByRole('button', { name: /审核通过/ }).click()
  await expect(page.getByText('SKU-APPROVED')).toBeVisible()
  await expect(page.getByText('SKU-PROCESSING')).toHaveCount(0)
  await expect(page.getByText('¥120.00')).toBeVisible()
  await expect(page.getByText('¥50.00')).toBeVisible()
  await expect(stats.getByRole('button', { name: /全部工费/ })).toContainText('2')
  await expect(stats.getByRole('button', { name: /报价处理/ })).toContainText('1')
  await expect(stats.getByRole('button', { name: /审核通过/ })).toContainText('1')
})

test('shows update and increase labor icons on approved rows for the assigned quoter', async ({ page }) => {
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quoterPayload) }))
  await page.route('**/api/labor-fee-confirmations**', async (route) => {
    if (route.request().url().includes('/actions')) return route.fallback()
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ records: [processingRecord, approvedRecord], summary: mixedSummary }),
    })
  })
  await page.route('**/api/labor-fee-confirmations/recvLaborApproved/actions', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, status: '报价处理', laborType: '更新工费' }) })
  })

  await page.goto('/labor-fee')
  await expect(page.getByRole('columnheader', { name: '操作' })).toBeVisible()
  await expect(page.getByRole('button', { name: '更新工费' })).toHaveCount(1)
  await expect(page.getByRole('button', { name: '涨价工费' })).toHaveCount(1)
  await page.getByRole('button', { name: '更新工费' }).click()
  const dialog = page.getByRole('dialog', { name: '更新工费' })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: '更新工费' }).click()
  await expect(page.getByRole('status').filter({ hasText: '更新工费已完成' })).toBeVisible()
})

test('cancelling 涨价工费 from a list row does not open the record', async ({ page }) => {
  const popups: string[] = []
  page.on('popup', (popup) => { popups.push(popup.url()) })
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quoterPayload) }))
  await page.route('**/api/labor-fee-confirmations**', async (route) => {
    if (route.request().url().includes('/actions')) return route.fallback()
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ records: [approvedRecord], summary: { total: 1, byStatus: { 审核通过: 1 } } }),
    })
  })

  await page.goto('/labor-fee')
  await page.getByRole('button', { name: '涨价工费' }).click()
  const dialog = page.getByRole('dialog', { name: '涨价工费' })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: '取消' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page).toHaveURL(/\/labor-fee\/?$/)
  await expect(page.getByText('SKU-APPROVED')).toBeVisible()
  expect(popups).toEqual([])

  await page.getByRole('button', { name: '涨价工费' }).click()
  await expect(dialog).toBeVisible()
  await page.locator('.ui-overlay').click({ position: { x: 8, y: 8 } })
  await expect(dialog).toHaveCount(0)
  await expect(page).toHaveURL(/\/labor-fee\/?$/)
  await expect(page.getByText('SKU-APPROVED')).toBeVisible()
  expect(popups).toEqual([])
})

test('hides labor row actions from boss', async ({ page }) => {
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(bossPayload) }))
  await page.route('**/api/labor-fee-confirmations**', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ records: [approvedRecord], summary: { total: 1, byStatus: { 审核通过: 1 } } }),
  }))
  await page.goto('/labor-fee')
  await expect(page.getByText('SKU-APPROVED')).toBeVisible()
  await expect(page.getByRole('columnheader', { name: '操作' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '更新工费' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '涨价工费' })).toHaveCount(0)
  await expect(page.getByLabel('批量工费操作').getByRole('button', { name: '提交审核' })).toHaveCount(0)
  await expect(page.getByLabel('批量工费操作').getByRole('button', { name: '退回跟单' })).toHaveCount(0)
  await expect(page.getByLabel('批量工费操作').getByRole('button', { name: '同步报价' })).toHaveCount(0)
  await expect(page.getByLabel('批量工费操作').getByRole('button', { name: '批量修改' })).toBeVisible()
  await expect(page.getByLabel('批量工费操作').getByRole('button', { name: '批量修改' })).toBeDisabled()
  const withdrawApproval = page.getByLabel('批量工费操作').getByRole('button', { name: '撤回审核' })
  await expect(withdrawApproval).toBeVisible()
  await expect(withdrawApproval).toBeDisabled()
  await expect(page.getByLabel('批量工费操作').getByRole('button', { name: '批量导出' })).toHaveCount(0)
  await expect(page.getByLabel('批量工费操作').getByRole('button')).toHaveText(['批量修改', '审核通过', '退回报价', '撤回审核'])
  await expect(page.getByLabel('批量工费操作').getByRole('button', { name: '审核通过' })).toHaveClass(/border-\[#b9d8cf\]/)
  await expect(page.getByLabel('批量工费操作').getByRole('button', { name: '退回报价' })).toHaveCSS('color', 'rgb(96, 112, 120)')
})

test('hides labor row actions from labor fee readers', async ({ page }) => {
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(readerPayload) }))
  await page.route('**/api/labor-fee-confirmations**', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ records: [approvedRecord], summary: { total: 1, byStatus: { 审核通过: 1 } } }),
  }))
  await page.goto('/labor-fee')
  await expect(page.getByText('SKU-APPROVED')).toBeVisible()
  await expect(page.getByRole('columnheader', { name: '操作' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '更新工费' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '涨价工费' })).toHaveCount(0)
  await expect(page.getByLabel('批量工费操作').getByRole('button', { name: '提交审核' })).toHaveCount(0)
  await expect(page.getByLabel('批量工费操作').getByRole('button', { name: '退回跟单' })).toHaveCount(0)
  await expect(page.getByLabel('批量工费操作').getByRole('button', { name: '同步报价' })).toHaveCount(0)
  await expect(page.getByLabel('批量工费操作').getByRole('button', { name: '批量修改' })).toHaveCount(0)
  await expect(page.getByLabel('批量工费操作').getByRole('button', { name: '撤回审核' })).toHaveCount(0)
  const exportButton = page.getByLabel('批量工费操作').getByRole('button', { name: '批量导出' })
  await expect(exportButton).toBeVisible()
  await expect(exportButton).toBeDisabled()
  await expect(page.getByLabel('批量工费操作').getByRole('button')).toHaveText(['批量导出'])
})

test('lets a labor fee reader export selected records with the confirmation template', async ({ page }) => {
  const exportBodies: unknown[] = []
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(readerPayload) }))
  await page.route('**/api/labor-fee-confirmations**', async (route) => {
    if (route.request().url().includes('/reader-export')) return route.fallback()
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ records: [approvedRecord], summary: { total: 1, byStatus: { 审核通过: 1 } } }),
    })
  })
  await page.route('**/api/labor-fee-confirmations/reader-export', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    exportBodies.push(route.request().postDataJSON())
    return route.fulfill({
      status: 200,
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      headers: {
        'content-disposition': `attachment; filename="labor-reader-export.xlsx"; filename*=UTF-8''${encodeURIComponent('确认工费_20260917.xlsx')}`,
      },
      body: Buffer.from('xlsx'),
    })
  })

  await page.goto('/labor-fee')
  const exportButton = page.getByLabel('批量工费操作').getByRole('button', { name: '批量导出' })
  await expect(exportButton).toBeDisabled()
  await page.getByRole('checkbox', { name: '选择工费记录 recvLaborApproved' }).check()
  await expect(page.getByText('已选择 1 条')).toBeVisible()
  await expect(exportButton).toBeEnabled()
  const downloadPromise = page.waitForEvent('download')
  await exportButton.click()
  const download = await downloadPromise
  expect(download.suggestedFilename()).toBe('确认工费_20260917.xlsx')
  await expect.poll(() => exportBodies.length).toBe(1)
  expect(exportBodies[0]).toEqual({ recordIds: ['labor-approved'] })
  await expect(page.getByRole('status').filter({ hasText: '批量导出确认工费' })).toBeVisible()
  await expect(page.getByText('已选择 1 条')).toBeVisible()
})

test('lets a labor fee reader export all cross-page records in one image-free workbook request', async ({ page }) => {
  const records = Array.from({ length: 101 }, (_, index) => ({
    ...approvedRecord,
    id: `labor-approved-${index + 1}`,
    feishuRecordId: `recvLaborApproved-${index + 1}`,
    sku: `SKU-APPROVED-${index + 1}`,
  }))
  const exportBodies: Array<{ recordIds?: string[] }> = []
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(readerPayload) }))
  await page.route('**/api/labor-fee-confirmations/reader-export', async (route) => {
    exportBodies.push(route.request().postDataJSON() as { recordIds?: string[] })
    return route.fulfill({
      status: 200,
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      headers: { 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent('确认工费_20260917.xlsx')}` },
      body: Buffer.from('xlsx'),
    })
  })
  await page.route('**/api/labor-fee-confirmations**', async (route) => {
    const url = new URL(route.request().url())
    if (url.searchParams.get('idsOnly')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ids: records.map((record) => record.id), total: records.length, nextAfterId: null }) })
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ records: records.slice(0, 10), summary: { total: records.length, byStatus: { 审核通过: records.length } }, total: records.length }) })
  })

  await page.goto('/labor-fee')
  const headerCheckbox = page.getByRole('checkbox', { name: '选择当前工费记录' })
  await headerCheckbox.click()
  await expect(page.getByText('已选择 10 条（当前页）')).toBeVisible()
  await headerCheckbox.click()
  await expect(page.getByText('已选择 101 条（全部）')).toBeVisible()
  const exportButton = page.getByLabel('批量工费操作').getByRole('button', { name: '批量导出' })
  await expect(exportButton).toBeEnabled()
  const downloadPromise = page.waitForEvent('download')
  await exportButton.click()
  await downloadPromise
  await expect.poll(() => exportBodies.length).toBe(1)
  expect(exportBodies[0]?.recordIds).toHaveLength(101)
})

test('labor list sends page, pageSize, sort and columnFilters to the server', async ({ page }) => {
  const listUrls: string[] = []
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(userPayload) }))
  await page.route('**/api/labor-fee-confirmations**', async (route) => {
    if (route.request().method() !== 'GET' || route.request().url().includes('/actions')) return route.fallback()
    listUrls.push(route.request().url())
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(laborPayload) })
  })
  await page.goto('/labor-fee')
  await expect(page.getByText('GZR1127-14K-50-2.5U')).toBeVisible()
  await expect.poll(() => listUrls.length).toBeGreaterThan(0)
  const first = new URL(listUrls[0]!)
  expect(first.searchParams.get('page')).toBe('1')
  expect(first.searchParams.get('pageSize')).toBe('10')
  const sortTrigger = page.getByRole('button', { name: '筛选更新时间' })
  await scrollWorkspaceFilterTriggerIntoView(sortTrigger)
  await sortTrigger.click()
  await page.getByRole('dialog', { name: '列筛选' }).getByRole('button', { name: '升序' }).click()
  await expect.poll(() => listUrls.some((url) => new URL(url).searchParams.get('sortField') === 'updatedAt')).toBe(true)
  expect(listUrls.some((url) => new URL(url).searchParams.get('sortDirection') === 'asc')).toBe(true)
  await expect(page.getByLabel('已应用筛选和排序')).toContainText('更新时间：升序')
  const typeTrigger = page.getByRole('button', { name: '筛选工费类型' })
  await scrollWorkspaceFilterTriggerIntoView(typeTrigger)
  await typeTrigger.click()
  const dialog = page.getByRole('dialog', { name: '列筛选' })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('checkbox', { name: '原始工费' }).click()
  await dialog.getByRole('button', { name: '应用' }).click()
  await expect.poll(() => listUrls.some((url) => {
    const filters = new URL(url).searchParams.get('columnFilters')
    return Boolean(filters && filters.includes('laborType') && filters.includes('原始工费'))
  })).toBe(true)
  await expect(page.getByLabel('已应用筛选和排序')).toContainText('工费类型：原始工费')
  await expect(page.getByLabel('已应用筛选和排序')).toContainText('更新时间：升序')
  await expect(page.getByRole('button', { name: '清除', exact: true })).toBeVisible()
})

test('shows full labor list headers and keeps the toolbar flush with the table', async ({ page }) => {
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quoterPayload) }))
  await page.route('**/api/labor-fee-confirmations**', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ records: [processingRecord, approvedRecord], summary: mixedSummary, total: 2 }),
  }))

  await page.goto('/labor-fee')
  await expect(page.getByText('SKU-PROCESSING')).toBeVisible()
  await expect(page.getByPlaceholder('搜索记录 ID、SKU、供应商、生产要求、款式或材质；多个关键词用空格分隔')).toBeVisible()
  await expect(page.getByRole('button', { name: '重置筛选' })).toBeVisible()

  for (const name of ['材质·款式', '工费类型', '工费状态', '下单状态', '最终价格', '采购成本', '版费', '最终版费', '更新时间', '关联报价']) {
    const header = page.getByRole('columnheader', { name: `${name} 筛选${name}`, exact: true })
    await header.scrollIntoViewIfNeeded()
    await expect(header.getByText(name, { exact: true })).toBeVisible()
    expect(await header.evaluate((el) => {
      const inner = el.firstElementChild as HTMLElement | null
      if (!inner) return false
      return inner.getBoundingClientRect().right <= el.getBoundingClientRect().right + 1
    })).toBe(true)
  }

  const batchBar = page.getByLabel('批量工费操作')
  const batch = batchBar.getByRole('button', { name: '提交审核' })
  const returnToFollower = batchBar.getByRole('button', { name: '退回跟单' })
  const tableTop = page.locator('[data-workspace-table-top-scroll]')
  const batchBox = await batch.boundingBox()
  const tableBox = await tableTop.boundingBox()
  expect(batchBox).toBeTruthy()
  expect(tableBox).toBeTruthy()
  expect(tableBox!.y - (batchBox!.y + batchBox!.height)).toBeLessThan(20)
  await expect(returnToFollower).toBeVisible()
  await expect(returnToFollower).toBeDisabled()
  await expect(batchBar.getByRole('button', { name: '同步报价' })).toBeVisible()
  await expect(batchBar.getByRole('button', { name: '同步报价' })).toBeDisabled()
  await expect(batchBar.getByRole('button', { name: '审核通过' })).toHaveCount(0)
  await expect(batchBar.getByRole('button', { name: '退回报价' })).toHaveCount(0)
  await expect(batchBar.getByRole('button', { name: '批量修改' })).toHaveCount(0)
  await expect(batchBar.getByRole('button', { name: '批量导出' })).toHaveCount(0)
  await expect(batchBar.getByRole('button')).toHaveText(['提交审核', '加急提交', '加急', '同步报价', '退回跟单', '撤回审核'])
  const listSection = page.getByPlaceholder('搜索记录 ID、SKU、供应商、生产要求、款式或材质；多个关键词用空格分隔').locator('xpath=ancestor::section[1]')
  expect(await listSection.evaluate((el) => getComputedStyle(el).backgroundColor)).toMatch(/rgba\(0,\s*0,\s*0,\s*0\)|transparent/)
})

test('batch sync selects one matching labor record and applies immediately to every labor target', async ({ page }) => {
  const processingRecord2 = {
    ...processingRecord,
    id: 'labor-processing-2',
    feishuRecordId: 'recvLaborProcessing2',
    sku: 'SKU-PROCESSING-2',
    material: 'S925',
    style: '戒指',
  }
  const applyRequests: string[] = []
  const candidateUrls: string[] = []
  let releaseFilteredCandidates: (() => void) | null = null
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quoterPayload) }))
  await page.route('**/api/labor-fee-confirmations**', async (route) => {
    const url = route.request().url()
    if (url.includes('/batch-sync') || url.includes('/sync-')) return route.fallback()
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        records: [{ ...processingRecord, material: 'S925', style: '戒指' }, processingRecord2],
        summary: { total: 2, byStatus: { 报价处理: 2 } },
        total: 2,
      }),
    })
  })
  await page.route('**/api/labor-fee-confirmations/batch-sync/preview', async (route) => {
    expect(route.request().postDataJSON()).toEqual({ recordIds: ['labor-processing', 'labor-processing-2'] })
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        candidateRecordId: 'labor-processing',
        material: 'S925',
        style: '戒指',
        targets: [
          { recordId: 'labor-processing', item: 'SKU-PROCESSING', customer: '测试客户', material: 'S925', style: '戒指' },
          { recordId: 'labor-processing-2', item: 'SKU-PROCESSING-2', customer: '第二位客户', material: 'S925', style: '戒指' },
        ],
      }),
    })
  })
  await page.route('**/api/labor-fee-confirmations/labor-processing/sync-candidates**', async (route) => {
    candidateUrls.push(route.request().url())
    expect(new URL(route.request().url()).searchParams.get('excludedRecordIds')).toBeNull()
    const query = new URL(route.request().url()).searchParams.get('query')
    if (query) await new Promise<void>((resolve) => { releaseFilteredCandidates = resolve })
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        candidates: [{ recordId: 'e2e-source-001', feishuRecordId: 'rec-source-001', businessId: 'GF202609140018', customer: 'APE158-14K', status: '审核通过', description: '同步来源工费', updatedAt: '2026-09-01T09:00:00.000Z' }],
        page: 1,
        pageSize: 20,
        total: 1,
      }),
    })
  })
  for (const recordId of ['labor-processing', 'labor-processing-2']) {
    await page.route(`**/api/labor-fee-confirmations/${recordId}/sync-apply`, async (route) => {
      applyRequests.push(recordId)
      expect(route.request().postDataJSON()).toEqual({ sourceRecordId: 'e2e-source-001' })
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) })
    })
  }

  await page.goto('/labor-fee')
  await page.getByRole('checkbox', { name: '选择当前工费记录' }).check()
  await page.getByLabel('批量工费操作').getByRole('button', { name: '同步报价' }).click()

  const sourceDialog = page.getByRole('dialog', { name: '选择批量同步来源' })
  await expect(sourceDialog).toBeVisible()
  await expect(sourceDialog).toContainText('仅显示相同材质和款式的工费审核记录')
  await expect(sourceDialog).toContainText('报价员备注和有权查看的私密备注')
  await expect(sourceDialog).toContainText('并立即保存到所选工费')
  await expect(sourceDialog).not.toContainText('珠宝报价')
  await expect(sourceDialog.getByRole('columnheader', { name: /系统 ID/ })).toBeVisible()
  await expect(sourceDialog.getByRole('columnheader', { name: /多维表格记录 ID/ })).toBeVisible()
  await expect(sourceDialog.getByText('GF202609140018')).toBeVisible()
  await expect(sourceDialog.getByText('rec-source-001')).toBeVisible()
  const filteredRequest = page.waitForRequest((request) => request.url().includes('/sync-candidates?') && new URL(request.url()).searchParams.get('query') === 'GF202609140018')
  await sourceDialog.getByRole('textbox', { name: '搜索候选报价' }).fill('GF202609140018')
  await filteredRequest
  await expect(sourceDialog.locator('[data-candidate-table-scroller] table')).toHaveCount(0)
  await expect(sourceDialog.getByRole('button', { name: '选择GF202609140018' })).toHaveCount(0)
  releaseFilteredCandidates?.()
  await expect(sourceDialog.locator('[data-candidate-table-scroller] table')).toBeVisible()
  await sourceDialog.getByRole('button', { name: '选择GF202609140018' }).click()
  const confirmDialog = page.getByRole('dialog', { name: '确认批量同步工费' })
  await expect(confirmDialog).toContainText('e2e-source-001')
  await expect(confirmDialog).toContainText('倒模重量（如有）和全部报价明细')
  await expect(confirmDialog).toContainText('保留原有备注')
  await expect(confirmDialog).toContainText('SKU-PROCESSING-2')
  await expect(confirmDialog).toContainText('目标工费')
  await confirmDialog.getByRole('button', { name: '确认同步 2 条' }).click()

  await expect(page.getByRole('dialog', { name: '批量同步结果' })).toContainText('已成功同步 2 条。')
  expect(applyRequests).toEqual(['labor-processing', 'labor-processing-2'])
  expect(candidateUrls.length).toBeGreaterThan(0)
})

test('boss batch approve names SKU and reason when mixed statuses fail', async ({ page }) => {
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(bossPayload) }))
  await page.route('**/api/labor-fee-confirmations**', async (route) => {
    if (route.request().method() !== 'GET' || route.request().url().includes('/actions') || route.request().url().includes('/batch')) return route.fallback()
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ records: [pendingReviewRecord, approvedRecord], summary: { total: 2, byStatus: { 老板审核: 1, 审核通过: 1 } }, total: 2 }),
    })
  })
  await page.route('**/api/labor-fee-confirmations/batch-actions', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: false,
        results: [
          { recordId: pendingReviewRecord.id, ok: true, sku: pendingReviewRecord.sku, laborStatus: '审核通过' },
          { recordId: approvedRecord.id, ok: false, error: 'labor_status_mismatch', sku: approvedRecord.sku, laborStatus: '审核通过' },
        ],
      }),
    })
  })

  await page.goto('/labor-fee')
  await expect(page.getByText('SKU-PENDING')).toBeVisible()
  await page.getByRole('checkbox', { name: '选择当前工费记录' }).check()
  await page.getByLabel('批量工费操作').getByRole('button', { name: '审核通过' }).click()
  const warning = page.getByRole('dialog', { name: '部分记录状态不允许此操作' })
  await expect(warning).toBeVisible()
  await expect(warning).toContainText('SKU-APPROVED（审核通过）')
  await warning.getByRole('button', { name: '仍要继续' }).click()
  await expect(page.getByRole('alert').filter({ hasText: 'SKU-APPROVED' })).toBeVisible()
  await expect(page.getByRole('alert')).toContainText('当前状态为「审核通过」，不允许执行此操作')
})

test('quoter can batch return to follower with a shared reason', async ({ page }) => {
  let posted: Record<string, unknown> | null = null
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quoterPayload) }))
  await page.route('**/api/labor-fee-confirmations**', async (route) => {
    if (route.request().method() !== 'GET' || route.request().url().includes('/actions')) return route.fallback()
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ records: [processingRecord], summary: { total: 1, byStatus: { 报价处理: 1 } }, total: 1 }),
    })
  })
  await page.route('**/api/labor-fee-confirmations/batch-actions', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    posted = route.request().postDataJSON() as Record<string, unknown>
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, results: [{ recordId: processingRecord.id, ok: true, status: '退回跟单' }] }),
    })
  })

  await page.goto('/labor-fee')
  await expect(page.getByText('SKU-PROCESSING')).toBeVisible()
  const returnButton = page.getByLabel('批量工费操作').getByRole('button', { name: '退回跟单' })
  await expect(returnButton).toBeDisabled()
  await page.getByRole('checkbox', { name: '选择当前工费记录' }).check()
  await returnButton.click()
  const dialog = page.getByRole('dialog', { name: '退回跟单' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('button', { name: '退回跟单' })).toBeDisabled()
  await dialog.getByLabel('原因').fill('跟单资料不全')
  await dialog.getByRole('button', { name: '退回跟单' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByRole('status').filter({ hasText: '批量退回跟单' })).toBeVisible()
  expect(posted).toEqual({ recordIds: [processingRecord.id], action: 'return_to_follower', reason: '跟单资料不全' })
})

test('quoter can batch withdraw review from 老板审核', async ({ page }) => {
  let posted: Record<string, unknown> | null = null
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quoterPayload) }))
  await page.route('**/api/labor-fee-confirmations**', async (route) => {
    if (route.request().method() !== 'GET' || route.request().url().includes('/actions') || route.request().url().includes('/batch')) return route.fallback()
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ records: [pendingReviewRecord], summary: { total: 1, byStatus: { 老板审核: 1 } }, total: 1 }),
    })
  })
  await page.route('**/api/labor-fee-confirmations/batch-actions', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    posted = route.request().postDataJSON() as Record<string, unknown>
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, results: [{ recordId: pendingReviewRecord.id, ok: true, status: '报价处理' }] }),
    })
  })

  await page.goto('/labor-fee')
  await expect(page.getByText('SKU-PENDING')).toBeVisible()
  const withdrawButton = page.getByLabel('批量工费操作').getByRole('button', { name: '撤回审核' })
  await expect(withdrawButton).toBeDisabled()
  await page.getByRole('checkbox', { name: '选择当前工费记录' }).check()
  await withdrawButton.click()
  await expect(page.getByRole('status').filter({ hasText: '批量撤回审核' })).toBeVisible()
  expect(posted).toEqual({ recordIds: [pendingReviewRecord.id], action: 'withdraw_review', reason: '' })
})

test('老板审核 list marks urgent rows with coral fill and batch 加急 posts urgent', async ({ page }) => {
  let posted: Record<string, unknown> | null = null
  const urgentRecord = { ...pendingReviewRecord, urgentAt: '2026-09-24T07:00:00.000Z' }
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quoterPayload) }))
  await page.route('**/api/labor-fee-confirmations**', async (route) => {
    if (route.request().method() !== 'GET' || route.request().url().includes('/actions') || route.request().url().includes('/batch')) return route.fallback()
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ records: [urgentRecord], summary: { total: 1, byStatus: { 老板审核: 1 } }, total: 1 }),
    })
  })
  await page.route('**/api/labor-fee-confirmations/batch-actions', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    posted = route.request().postDataJSON() as Record<string, unknown>
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, results: [{ recordId: urgentRecord.id, ok: true, status: '老板审核' }] }),
    })
  })

  await page.goto('/labor-fee')
  await expect(page.getByText('SKU-PENDING')).toBeVisible()
  const urgentRow = page.locator('tr[data-urgent="true"]')
  await expect(urgentRow).toHaveCount(1)
  await expect(urgentRow).toHaveCSS('background-color', 'rgb(255, 247, 245)')
  await expect(urgentRow).toHaveCSS('border-top-width', '0px')
  const urgentShadow = await urgentRow.evaluate((el) => getComputedStyle(el).boxShadow)
  expect(urgentShadow.replace(/\s/g, '')).not.toMatch(/232,180,168/)
  expect(urgentShadow.replace(/\s/g, '')).not.toMatch(/212,106,84/)
  const thumb = urgentRow.locator('[data-labor-list-thumb]')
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
  await expect(page.getByRole('table').getByText('【加急】')).toHaveCount(0)
  await page.getByRole('checkbox', { name: '选择当前工费记录' }).check()
  await page.getByLabel('批量工费操作').getByRole('button', { name: '加急', exact: true }).click()
  await expect(page.getByRole('status').filter({ hasText: '批量加急' })).toBeVisible()
  expect(posted).toEqual({ recordIds: [urgentRecord.id], action: 'urgent', reason: '' })
})

test('quoter batch 加急提交 posts submit_review with urgent', async ({ page }) => {
  let posted: Record<string, unknown> | null = null
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quoterPayload) }))
  await page.route('**/api/labor-fee-confirmations**', async (route) => {
    if (route.request().method() !== 'GET' || route.request().url().includes('/actions') || route.request().url().includes('/batch')) return route.fallback()
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ records: [processingRecord], summary: { total: 1, byStatus: { 报价处理: 1 } }, total: 1 }),
    })
  })
  await page.route('**/api/labor-fee-confirmations/batch-actions', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    posted = route.request().postDataJSON() as Record<string, unknown>
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, results: [{ recordId: processingRecord.id, ok: true, status: '老板审核' }] }),
    })
  })

  await page.goto('/labor-fee')
  await expect(page.getByText('SKU-PROCESSING')).toBeVisible()
  await page.getByRole('checkbox', { name: '选择当前工费记录' }).check()
  await page.getByLabel('批量工费操作').getByRole('button', { name: '加急提交' }).click()
  await page.getByRole('menuitem', { name: '加急提交' }).click()
  await expect(page.getByRole('status').filter({ hasText: '批量加急提交' })).toBeVisible()
  expect(posted).toEqual({ recordIds: [processingRecord.id], action: 'submit_review', reason: '', urgent: true })
})

test('quoter batch withdraw warns when mixed statuses are selected', async ({ page }) => {
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quoterPayload) }))
  await page.route('**/api/labor-fee-confirmations**', async (route) => {
    if (route.request().method() !== 'GET' || route.request().url().includes('/actions') || route.request().url().includes('/batch')) return route.fallback()
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ records: [pendingReviewRecord, processingRecord], summary: { total: 2, byStatus: { 老板审核: 1, 报价处理: 1 } }, total: 2 }),
    })
  })
  await page.route('**/api/labor-fee-confirmations/batch-actions', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: false,
        results: [
          { recordId: pendingReviewRecord.id, ok: true, sku: pendingReviewRecord.sku, laborStatus: '报价处理' },
          { recordId: processingRecord.id, ok: false, error: 'labor_status_mismatch', sku: processingRecord.sku, laborStatus: '报价处理' },
        ],
      }),
    })
  })

  await page.goto('/labor-fee')
  await expect(page.getByText('SKU-PENDING')).toBeVisible()
  await page.getByRole('checkbox', { name: '选择当前工费记录' }).check()
  await page.getByLabel('批量工费操作').getByRole('button', { name: '撤回审核' }).click()
  const warning = page.getByRole('dialog', { name: '部分记录状态不允许此操作' })
  await expect(warning).toBeVisible()
  await expect(warning).toContainText('SKU-PROCESSING（报价处理）')
  await warning.getByRole('button', { name: '仍要继续' }).click()
  await expect(page.getByRole('alert').filter({ hasText: 'SKU-PROCESSING' })).toBeVisible()
})

test('boss can batch withdraw approval from 审核通过', async ({ page }) => {
  let posted: Record<string, unknown> | null = null
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(bossPayload) }))
  await page.route('**/api/labor-fee-confirmations**', async (route) => {
    if (route.request().method() !== 'GET' || route.request().url().includes('/actions') || route.request().url().includes('/batch')) return route.fallback()
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ records: [approvedRecord], summary: { total: 1, byStatus: { 审核通过: 1 } }, total: 1 }),
    })
  })
  await page.route('**/api/labor-fee-confirmations/batch-actions', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    posted = route.request().postDataJSON() as Record<string, unknown>
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, results: [{ recordId: approvedRecord.id, ok: true, status: '老板审核' }] }),
    })
  })

  await page.goto('/labor-fee')
  await expect(page.getByText('SKU-APPROVED')).toBeVisible()
  await expect(page.getByRole('button', { name: '新建工费单' })).toHaveCount(0)
  const withdrawButton = page.getByLabel('批量工费操作').getByRole('button', { name: '撤回审核' })
  await expect(withdrawButton).toBeDisabled()
  await page.getByRole('checkbox', { name: '选择当前工费记录' }).check()
  await withdrawButton.click()
  await expect(page.getByRole('status').filter({ hasText: '批量撤回审核' })).toBeVisible()
  expect(posted).toEqual({ recordIds: [approvedRecord.id], action: 'withdraw_approval', reason: '' })
})

test('super admin batch withdraws approval as 撤回审核通过', async ({ page }) => {
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(userPayload) }))
  await page.route('**/api/labor-fee-confirmations**', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ records: [approvedRecord], summary: { total: 1, byStatus: { 审核通过: 1 } }, total: 1 }),
  }))
  await page.goto('/labor-fee')
  await expect(page.getByLabel('批量工费操作').getByRole('button', { name: '撤回审核', exact: true })).toBeVisible()
  await expect(page.getByLabel('批量工费操作').getByRole('button', { name: '撤回审核通过' })).toBeVisible()
})

test('withdrawn labor rows use a left accent until re-approved', async ({ page }) => {
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(bossPayload) }))
  await page.route('**/api/labor-fee-confirmations**', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      records: [
        { ...approvedRecord, id: 'labor-withdrawn', feishuRecordId: 'recvLaborWithdrawn', laborStatus: '老板审核', contractStatus: '已撤回', sku: 'SKU-WITHDRAWN' },
        approvedRecord,
      ],
      summary: { total: 2, byStatus: { 老板审核: 1, 审核通过: 1 } },
      total: 2,
    }),
  }))
  await page.goto('/labor-fee')
  await expect(page.getByText('SKU-WITHDRAWN')).toBeVisible()
  await expect(page.locator('tbody tr').filter({ hasText: 'SKU-WITHDRAWN' })).toHaveAttribute('data-withdrawn', 'true')
  await expect(page.locator('tbody tr').filter({ hasText: 'SKU-APPROVED' })).not.toHaveAttribute('data-withdrawn', 'true')
})

test('boss can batch update final price and plate fee', async ({ page }) => {
  let posted: Record<string, unknown> | null = null
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(bossPayload) }))
  await page.route('**/api/labor-fee-confirmations**', async (route) => {
    if (route.request().method() !== 'GET' || route.request().url().includes('/actions') || route.request().url().includes('/batch/')) return route.fallback()
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ records: [pendingReviewRecord, approvedRecord], summary: { total: 2, byStatus: { 老板审核: 1, 审核通过: 1 } }, total: 2 }),
    })
  })
  await page.route('**/api/labor-fee-confirmations/batch/final-results', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    posted = route.request().postDataJSON() as Record<string, unknown>
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true,
        results: [
          { recordId: pendingReviewRecord.id, ok: true },
          { recordId: approvedRecord.id, ok: true },
        ],
      }),
    })
  })

  await page.goto('/labor-fee')
  await expect(page.getByText('SKU-PENDING')).toBeVisible()
  const batchButton = page.getByLabel('批量工费操作').getByRole('button', { name: '批量修改' })
  await expect(batchButton).toBeDisabled()
  await page.getByRole('checkbox', { name: '选择当前工费记录' }).check()
  await batchButton.click()
  const dialog = page.getByRole('dialog', { name: '批量修改' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('button', { name: '确认修改' })).toBeDisabled()
  await expect(dialog.getByRole('button', { name: '最终价格增加' })).toBeEnabled()
  await expect(dialog.getByRole('button', { name: '最终价格减少' })).toBeEnabled()
  await dialog.getByRole('button', { name: '最终价格增加' }).click()
  await expect(dialog).toBeVisible()
  expect(posted).toBeNull()
  await dialog.getByRole('button', { name: '最终价格增加' }).click()
  await dialog.getByRole('spinbutton', { name: '最终价格' }).fill('88')
  await dialog.getByRole('button', { name: '确认修改' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByRole('status').filter({ hasText: '批量修改' })).toBeVisible()
  expect(posted).toEqual({ recordIds: [pendingReviewRecord.id, approvedRecord.id], finalPrice: 88, requestId: expect.any(String) })
})

test('boss can batch increase selected final prices', async ({ page }) => {
  let posted: Record<string, unknown> | null = null
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(bossPayload) }))
  await page.route('**/api/labor-fee-confirmations**', async (route) => {
    if (route.request().method() !== 'GET' || route.request().url().includes('/actions') || route.request().url().includes('/batch/')) return route.fallback()
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ records: [pendingReviewRecord, approvedRecord], summary: { total: 2, byStatus: { 老板审核: 1, 审核通过: 1 } }, total: 2 }),
    })
  })
  await page.route('**/api/labor-fee-confirmations/batch/final-results', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    posted = route.request().postDataJSON() as Record<string, unknown>
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true,
        results: [
          { recordId: pendingReviewRecord.id, ok: true },
          { recordId: approvedRecord.id, ok: true },
        ],
      }),
    })
  })

  await page.goto('/labor-fee')
  await expect(page.getByText('SKU-PENDING')).toBeVisible()
  await page.getByRole('checkbox', { name: '选择当前工费记录' }).check()
  await page.getByLabel('批量工费操作').getByRole('button', { name: '批量修改' }).click()
  const dialog = page.getByRole('dialog', { name: '批量修改' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('button', { name: '最终价格增加' })).toBeEnabled()
  await dialog.getByRole('button', { name: '最终价格增加' }).click()
  await expect(dialog.getByRole('button', { name: '最终价格增加' })).toHaveAttribute('aria-pressed', 'true')
  await expect(dialog).toBeVisible()
  expect(posted).toBeNull()
  await dialog.getByRole('spinbutton', { name: '最终价格' }).fill('0.5')
  await expect(dialog.getByRole('button', { name: '确认修改' })).toBeEnabled()
  await dialog.getByRole('button', { name: '确认修改' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByRole('status').filter({ hasText: '批量修改' })).toBeVisible()
  expect(posted).toEqual({ recordIds: [pendingReviewRecord.id, approvedRecord.id], finalPrice: 0.5, operation: 'add', requestId: expect.any(String) })
})

test('resets labor search and column filters from the toolbar', async ({ page }) => {
  const listUrls: string[] = []
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(userPayload) }))
  await page.route('**/api/labor-fee-confirmations**', async (route) => {
    if (route.request().method() !== 'GET' || route.request().url().includes('/actions')) return route.fallback()
    listUrls.push(route.request().url())
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(laborPayload) })
  })

  await page.goto('/labor-fee')
  await expect(page.getByText('GZR1127-14K-50-2.5U')).toBeVisible()
  const search = page.getByPlaceholder('搜索记录 ID、SKU、供应商、生产要求、款式或材质；多个关键词用空格分隔')
  await search.fill('SKU-1')
  await expect.poll(() => listUrls.some((url) => new URL(url).searchParams.get('query') === 'SKU-1')).toBe(true)
  const afterQueryCount = listUrls.length
  await page.getByRole('button', { name: '重置筛选' }).click()
  await expect(search).toHaveValue('')
  await expect.poll(() => listUrls.length).toBeGreaterThan(afterQueryCount)
  const last = new URL(listUrls[listUrls.length - 1]!)
  expect(last.searchParams.get('query')).toBeNull()
  expect(last.searchParams.get('columnFilters')).toBeNull()
  expect(last.searchParams.get('sortField')).toBeNull()
})

test('downloads the design-dev production order template without leaving the dialog', async ({ page }) => {
  const officeUrls: string[] = []
  page.on('request', (request) => {
    if (request.url().includes('officeapps.live.com')) officeUrls.push(request.url())
  })
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(userPayload) }))
  await page.route('**/api/labor-fee-confirmations**', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(laborPayload) }))
  await page.goto('/labor-fee')
  await page.getByRole('button', { name: '新建工费单' }).click()
  const dialog = page.getByRole('dialog', { name: '新建工费单' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByText('填写 SKU，添加产品图或包装图后直接提交老板审核；报价员为本人。其他字段选填。')).toBeVisible()
  await expect(dialog.getByText('不走珠宝报价')).toHaveCount(0)
  await expect(dialog.getByRole('button', { name: '下载 Excel 模板' })).toBeVisible()
  const downloadPromise = page.waitForEvent('download')
  await dialog.getByRole('button', { name: '下载 Excel 模板' }).click()
  const download = await downloadPromise
  expect(download.suggestedFilename()).toBe('设计开发工费单模板.xlsx')
  expect(officeUrls).toEqual([])
  await expect(dialog).toBeVisible()
  await expect(page).toHaveURL(/\/labor-fee\/?$/)
  await expect(dialog.getByRole('alert')).toHaveCount(0)
})

test('lets a quoter download the quoter production order template', async ({ page }) => {
  const officeUrls: string[] = []
  page.on('request', (request) => {
    if (request.url().includes('officeapps.live.com')) officeUrls.push(request.url())
  })
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quoterPayload) }))
  await page.route('**/api/labor-fee-confirmations**', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(laborPayload) }))
  await page.goto('/labor-fee')
  await page.getByRole('button', { name: '新建工费单' }).click()
  const dialog = page.getByRole('dialog', { name: '新建工费单' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByText('填写 SKU 后创建工费单，进入报价处理。其他字段选填。')).toBeVisible()
  await expect(dialog.getByText('倒模重量写入详情，供应商写入生产单')).toHaveCount(0)
  await expect(dialog.getByText('不走珠宝报价')).toHaveCount(0)
  await expect(dialog.getByRole('button', { name: '下载设计开发模板' })).toHaveCount(0)
  const downloadPromise = page.waitForEvent('download')
  await dialog.getByRole('button', { name: '下载 Excel 模板' }).click()
  const download = await downloadPromise
  expect(download.suggestedFilename()).toBe('报价员工费单模板.xlsx')
  const savedPath = await download.path()
  expect(savedPath).toBeTruthy()
  const sharedStrings = await (await JSZip.loadAsync(await readFile(savedPath!))).file('xl/sharedStrings.xml')?.async('string')
  expect(sharedStrings).toContain('倒模重量')
  expect(sharedStrings).toContain('供应商')
  expect(officeUrls).toEqual([])
  await expect(dialog).toBeVisible()
  await expect(page).toHaveURL(/\/labor-fee\/?$/)
})

test('keeps labor checkbox, product image and material-style columns frozen while scrolling', async ({ page }) => {
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(userPayload) }))
  await page.route('**/api/labor-fee-confirmations**', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(laborPayload) }))
  await page.goto('/labor-fee')
  await expectMaterialStyleCell(page)
  await expectWorkspaceIdentityColumnsFrozen(page, { checkboxName: '选择当前工费记录', imageHeader: '产品图' })
})
