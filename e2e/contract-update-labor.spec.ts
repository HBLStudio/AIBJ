import { expect, test, type Page } from '@playwright/test'
import { WPS_HELPER_VERSION } from '../shared/wps-image-helper-version'

const approvedContract = {
  id: 'e2e-update-labor-contract',
  businessId: 'HT202612080001',
  feishuRecordId: 'e2e-update-labor-contract',
  sku: 'SC-UPDATE-01',
  quantity: '50',
  material: 'S925',
  style: '戒指',
  productionRequirements: '更新工费测试',
  image: null,
  supplierName: '测试供应商',
  laborType: '原始工费',
  laborStatus: '审核通过',
  contractStatus: '已下发',
  hasLaborRecord: true,
  quoter: { unionId: 'e2e-quoter', name: '测试报价员' },
  purchaser: { unionId: 'e2e-purchaser', name: '测试采购员' },
  finalPrice: 12.5,
  finalPlateFee: 80,
  ownerConfirmedAt: '2026-12-08T01:00:00.000Z',
  exportedAt: '2026-12-08T02:00:00.000Z',
  syncStatus: 'synced',
  updatedAt: '2026-12-08T02:00:00.000Z',
}

const withdrawnContract = {
  ...approvedContract,
  id: 'e2e-withdrawn-contract',
  businessId: 'HT202612080002',
  feishuRecordId: 'e2e-withdrawn-contract',
  sku: 'SC-WITHDRAWN-02',
  laborStatus: '报价处理',
  contractStatus: '已撤回',
}

async function mockPurchaserContractWorkspace(page: Page) {
  const requests: Array<{ recordIds: string[]; reason?: string }> = []
  let listRequests = 0
  await page.route('http://127.0.0.1:8794/**', (route) => route.fulfill({
    headers: { 'Access-Control-Allow-Origin': route.request().headers().origin ?? '*' },
    json: { app: 'aibj-wps-images', version: WPS_HELPER_VERSION },
  }))
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url())
    if (url.pathname === '/api/auth/me') return route.fulfill({ json: { user: {
      unionId: 'e2e-purchaser', name: '测试采购员', enName: null, email: null, avatarUrl: null,
      roles: [{ code: 'purchaser', name: '采购员' }],
    } } })
    if (url.pathname === '/api/quotes/events') return route.fulfill({ contentType: 'text/event-stream', body: '' })
    if (url.pathname === '/api/batch-preflight') {
      expect(route.request().method()).toBe('POST')
      const body = route.request().postDataJSON()
      const contract = body.ids[0] === withdrawnContract.id ? withdrawnContract : approvedContract
      expect(body).toEqual({ action: 'contract.update_labor', ids: [contract.id] })
      const item = { id: contract.id, businessNo: contract.businessId, sku: contract.sku }
      return route.fulfill({ json: {
        action: 'contract.update_labor', total: 1,
        eligible: contract === approvedContract ? [item] : [],
        ineligible: contract === withdrawnContract ? [{ ...item, reason: '该合同已撤回，无法重复更新工费。' }] : [],
      } })
    }
    if (url.pathname === '/api/supplier-contracts/update-labor' && route.request().method() === 'POST') {
      requests.push(route.request().postDataJSON() as { recordIds: string[]; reason?: string })
      return route.fulfill({ json: { ok: true, updated: [{ recordId: approvedContract.id, contractStatus: '已撤回', status: '报价处理', laborType: '更新工费' }] } })
    }
    if (url.pathname === '/api/supplier-contracts') {
      listRequests += 1
      return route.fulfill({ json: {
        records: [approvedContract, withdrawnContract],
        total: 2,
        page: 1,
        pageSize: 10,
        canIssueContracts: true,
        canUpdateLabor: true,
        canReturnContracts: false,
        summary: { total: 2, byStatus: { 已下发: 1, 已撤回: 1 }, byCategory: { changed: 0, voided: 0, closed: 0, unassignedPurchaser: 0 } },
        columnFilterFields: [],
      } })
    }
    if (url.pathname === `/api/supplier-contracts/${approvedContract.businessId}`) {
      return route.fulfill({ json: {
        ...approvedContract,
        finalPrice: '12.5',
        finalPlateFee: '80',
        canUpdateLabor: requests.length === 0,
        editableFields: [],
        salesperson: null,
        follower: null,
        salesPrice: null,
        customerPlateFee: null,
        laborFee: '12.5',
        supplierPlateFee: '80',
        expectedWarehouseTime: null,
        orderType: '大货',
        followerNote: null,
        businessNote: null,
        quoteInfo: null,
        productImages: [],
        packagingImages: [],
        logoImages: [],
        cadImages: [],
        recognitionResult: null,
        recognitionDetails: [],
      } })
    }
    if (url.pathname.endsWith('/detail-rows')) return route.fulfill({ json: { rows: [] } })
    if (url.pathname.endsWith('/operation-records')) return route.fulfill({ json: { records: [], total: 0, page: 1, pageSize: 20 } })
    if (url.pathname.endsWith('/comments')) return route.fulfill({ json: { comments: [] } })
    return route.fulfill({ json: { users: [], notifications: [], unreadCount: 0, records: [] } })
  })
  return { requests, listRequests: () => listRequests }
}

test('purchaser initiates update_labor from contract list batch bar and context menu', async ({ page }) => {
  const mock = await mockPurchaserContractWorkspace(page)
  await page.goto('/supplier-contracts')

  const batchButton = page.getByLabel('批量供应商合同操作').getByRole('button', { name: '更新工费', exact: true })
  await expect(batchButton).toBeVisible({ timeout: 15000 })
  await expect(batchButton).toBeDisabled()

  // Action column hides inline 更新工费 and 查看详情 buttons in button mode.
  await expect(page.getByRole('button', { name: `更新工费 ${approvedContract.sku}`, exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: `查看合同详情 ${approvedContract.sku}`, exact: true })).toHaveCount(0)

  await page.getByRole('checkbox', { name: `选择合同记录 ${withdrawnContract.businessId}`, exact: true }).check()
  await batchButton.click()
  await expect(page.getByRole('button', { name: '暂无可办理单据' })).toBeDisabled()
  await expect(page.getByRole('dialog')).toContainText(withdrawnContract.businessId)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(mock.requests).toHaveLength(0)
  await page.getByRole('checkbox', { name: `选择合同记录 ${withdrawnContract.businessId}`, exact: true }).uncheck()

  // Batch initiation with optional reason.
  await page.getByRole('checkbox', { name: `选择合同记录 ${approvedContract.businessId}`, exact: true }).check()
  await expect(batchButton).toBeEnabled()
  await batchButton.click()
  const dialog = page.getByRole('dialog', { name: '更新工费' })
  await expect(dialog).toBeVisible()
  await expect(dialog).toContainText('待提交变更')
  await expect(dialog).toContainText('本单报价员收到飞书通知')
  await dialog.getByRole('textbox', { name: '更新说明（选填）' }).fill('改工艺需要重新核价')
  await dialog.getByRole('button', { name: '确认更新工费', exact: true }).click()

  await expect.poll(() => mock.requests.length).toBe(1)
  expect(mock.requests[0]).toEqual({ recordIds: [approvedContract.id], reason: '改工艺需要重新核价' })
  await expect.poll(() => mock.listRequests()).toBeGreaterThan(1)
  await expect(page.getByRole('dialog')).toHaveCount(0)

  // Context menu single-row initiation without selecting checkbox.
  await page.evaluate(() => {
    window.localStorage.setItem('aibj.operation-settings.v1', JSON.stringify({ workspaceActionMode: 'context-menu' }))
  })
  await page.reload()
  await page.getByRole('checkbox', { name: `选择合同记录 ${approvedContract.businessId}`, exact: true }).uncheck()
  await page.locator(`tr[data-production-record="${approvedContract.id}"]`).click({ button: 'right' })
  const menu = page.getByRole('menu')
  await expect(menu.getByRole('menuitem', { name: '查看详情', exact: true })).toHaveCount(0)
  await menu.getByRole('menuitem', { name: '更新工费', exact: true }).click()
  const rowDialog = page.getByRole('dialog', { name: '更新工费' })
  await expect(rowDialog).toBeVisible()
  await rowDialog.getByRole('button', { name: '确认更新工费', exact: true }).click()
  await expect.poll(() => mock.requests.length).toBe(2)
  expect(mock.requests[1]).toEqual({ recordIds: [approvedContract.id] })
})

test('purchaser can initiate update_labor from contract detail page', async ({ page }) => {
  const mock = await mockPurchaserContractWorkspace(page)
  await page.goto(`/supplier-contracts/${approvedContract.businessId}`)

  const actionButton = page.getByRole('button', { name: '更新工费', exact: true })
  await expect(actionButton).toBeVisible()
  await actionButton.click()

  const dialog = page.getByRole('dialog', { name: '更新工费' })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('textbox', { name: '更新说明（选填）' }).fill('详情页发起重核')
  await dialog.getByRole('button', { name: '确认更新工费', exact: true }).click()

  await expect.poll(() => mock.requests.length).toBe(1)
  expect(mock.requests[0]).toEqual({ recordIds: [approvedContract.id], reason: '详情页发起重核' })
  await expect(actionButton).toHaveCount(0)
})
