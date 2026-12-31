import { expect, test, type Page } from '@playwright/test'
import { WPS_HELPER_VERSION } from '../shared/wps-image-helper-version'
import { fixture } from './production-table-fixture'
import { openWorkspaceOperationMenu } from './workspace-operation-menu'

const updateLaborLabel = '退回给报价员重新核算'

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
    if (url.pathname === '/api/supplier-contracts') {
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
        canUpdateLabor: true,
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
}

test('purchaser cannot update labor from contract list, row menu or detail even with stale permissions', async ({ page }) => {
  await mockPurchaserContractWorkspace(page)
  await page.goto('/supplier-contracts')
  await page.getByRole('checkbox', { name: `选择合同记录 ${approvedContract.businessId}`, exact: true }).check()
  await expect(page.getByRole('button', { name: '退回', exact: true })).toHaveCount(0)
  await page.evaluate(() => {
    window.localStorage.setItem('aibj.operation-settings.v1', JSON.stringify({ workspaceActionMode: 'context-menu' }))
  })
  await page.reload()
  await page.getByRole('checkbox', { name: `选择合同记录 ${approvedContract.businessId}`, exact: true }).uncheck()
  await page.locator(`tr[data-production-record="${approvedContract.id}"]`).click({ button: 'right' })
  const menu = page.getByRole('menu')
  await expect(menu).toBeVisible()
  await expect(menu.getByRole('menuitem', { name: '退回', exact: true })).toHaveCount(0)
  await expect(menu.getByRole('menuitem', { name: updateLaborLabel, exact: true })).toHaveCount(0)
  await page.goto(`/supplier-contracts/${approvedContract.businessId}`)
  await expect(page.locator('[data-detail-page] fieldset').first()).toBeVisible()
  await expect(page.getByRole('button', { name: updateLaborLabel, exact: true })).toHaveCount(0)
})

async function productionFixture(page: Page, menu = false) {
  const production = await fixture(page, 'order_follower', false, false, ['status', 'sku'])
  const [first, second, invalid] = production.records
  const requests: unknown[] = []
  production.permissions.actions.push('update_labor')
  for (const record of [first, second]) Object.assign(record, { status: '待合同下单', laborStatus: '审核通过' })
  invalid.handler = { unionId: 'other', name: '其他跟单员' }
  await page.route('**/api/batch-preflight', route => {
    const { action, ids } = route.request().postDataJSON() as { action: string; ids: string[] }
    expect(action).toBe('production.update_labor')
    const items = ids.map(id => {
      const record = production.records.find(row => row.id === id)!
      return { id, businessNo: record.businessId, sku: record.sku }
    })
    return route.fulfill({ json: { action, total: ids.length, eligible: items.filter(item => item.id !== invalid.id),
      ineligible: items.filter(item => item.id === invalid.id).map(item => ({ ...item, reason: '不是本人跟单的生产单' })) } })
  })
  await page.route('**/api/production-orders/update-labor', route => {
    requests.push(route.request().postDataJSON())
    return route.fulfill({ json: { ok: true } })
  })
  if (menu) await page.evaluate(() => localStorage.setItem('aibj.operation-settings.v1', JSON.stringify({ workspaceActionMode: 'context-menu' })))
  await page.reload()
  const checkbox = (record: typeof first) => page.getByRole('checkbox', { name: `选择生产单 ${record.businessId}`, exact: true })
  await expect(checkbox(first)).toBeVisible({ timeout: 10_000 })
  return { first, second, invalid, checkbox, requests, dialog: page.getByRole('dialog', { name: updateLaborLabel, exact: true }) }
}

test('follower submits selected production orders only after the whole batch passes', async ({ page }) => {
  const { first, second, invalid, checkbox, requests, dialog } = await productionFixture(page)
  const openBatch = async () => {
    const menu = await openWorkspaceOperationMenu(page, '退回')
    await menu.getByRole('menuitem', { name: updateLaborLabel, exact: true }).click()
  }
  await checkbox(first).check()
  await checkbox(invalid).check()
  await openBatch()
  await expect(dialog).toContainText('不是本人跟单的生产单')
  await expect(dialog.getByRole('button', { name: '确认退回', exact: true })).toBeDisabled()
  await page.keyboard.press('Escape')
  await expect(checkbox(first)).toBeChecked()
  await checkbox(invalid).uncheck()
  await checkbox(second).check()
  await openBatch()
  await expect(dialog).toContainText(first.businessId)
  await expect(dialog).toContainText(second.businessId)
  await expect(dialog).toContainText('待提交变更')
  await dialog.getByRole('textbox', { name: '重新核算说明（选填）' }).fill('  工艺调整  ')
  await dialog.getByRole('button', { name: '确认退回', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  expect(requests).toEqual([{ recordIds: [first.id, second.id], reason: '工艺调整' }])
  await expect(checkbox(first)).not.toBeChecked()
  await expect(checkbox(second)).not.toBeChecked()
})

for (const menu of [false, true]) {
  test(`follower submits only the selected production order for recalculation (${menu ? 'list menu' : 'toolbar'})`, async ({ page }) => {
    const { first, second, checkbox, requests, dialog } = await productionFixture(page, menu)
    await checkbox(second).check()
    if (menu) {
      await page.getByRole('button', { name: '菜单', exact: true }).click()
    } else {
      const firstRow = page.locator(`tr[data-production-record="${first.id}"]`)
      await expect(firstRow.getByRole('button', { name: updateLaborLabel, exact: true })).toHaveCount(0)
    }
    const actions = await openWorkspaceOperationMenu(page, '退回', menu ? 'context' : 'toolbar')
    await actions.getByRole('menuitem', { name: updateLaborLabel, exact: true }).click()
    await expect(dialog).toContainText(second.businessId)
    await expect(dialog).not.toContainText(first.businessId)
    await dialog.getByRole('button', { name: '确认退回', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    expect(requests).toEqual([{ recordIds: [second.id] }])
    await expect(checkbox(second)).not.toBeChecked()
  })
}

test('right-click update labor uses the unchecked current production order and preserves other selection', async ({ page }) => {
  const { first, second, checkbox, requests, dialog } = await productionFixture(page, true)
  await checkbox(second).check()
  await expect(checkbox(first)).not.toBeChecked()
  const currentStatus = page.locator(`tr[data-production-record="${first.id}"] [data-production-field="status"]`)
  await currentStatus.click({ button: 'right' })
  const rowMenu = page.getByRole('menu', { name: '单据操作', exact: true })
  await expect(rowMenu.getByRole('group', { name: '当前单据', exact: true })).toContainText(first.businessId)
  const actions = await openWorkspaceOperationMenu(page, '退回', 'context')
  await actions.getByRole('menuitem', { name: updateLaborLabel, exact: true }).click()

  const targets = dialog.getByRole('list', { name: '本次生产单', exact: true }).getByRole('listitem')
  await expect(targets).toHaveText([`${first.businessId} · SKU：${first.sku}`])
  await expect(checkbox(second)).toBeChecked()
  expect(requests).toEqual([])
  await dialog.getByRole('button', { name: '确认退回', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  expect(requests).toEqual([{ recordIds: [first.id] }])
  await expect(checkbox(first)).not.toBeChecked()
  await expect(checkbox(second)).toBeChecked()
})

test('quoter cannot submit an update from production', async ({ page }) => {
  const production = await fixture(page, 'quoter', true)
  production.permissions.actions.push('update_labor')
  await page.reload()
  await page.getByRole('checkbox', { name: `选择生产单 ${production.records[0].businessId}`, exact: true }).check()
  await expect(page.getByRole('menuitem', { name: updateLaborLabel, exact: true, includeHidden: true })).toHaveCount(0)
})
