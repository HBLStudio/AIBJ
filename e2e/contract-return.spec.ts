import { expect, test, type Page } from '@playwright/test'
import { WPS_HELPER_VERSION } from '../shared/wps-image-helper-version'
import { fixture } from './production-table-fixture'
import { clickWorkspaceOperation } from './workspace-operation-menu'

const returnContractLabel = '退回给跟单员修改资料'

const record = {
  id: 'e2e-return-contract',
  feishuRecordId: 'e2e-return-contract',
  sku: 'SC-RETURN-01',
  quantity: '1',
  material: 'S925',
  style: '戒指',
  productionRequirements: '退回修改测试',
  image: null,
  supplierName: '测试供应商',
  laborType: '原始工费',
  laborStatus: '审核通过',
  contractStatus: '未下发',
  quoter: { unionId: 'e2e-quoter', name: '测试报价员' },
  purchaser: { unionId: 'e2e-purchaser', name: '测试采购员' },
  finalPrice: 10,
  finalPlateFee: 0,
  ownerConfirmedAt: null,
  exportedAt: null,
  syncStatus: 'synced',
  updatedAt: '2026-12-07T01:00:00.000Z',
}

async function mockFollowerContract(page: Page) {
  await page.route('http://127.0.0.1:8794/**', (route) => route.fulfill({
    headers: { 'Access-Control-Allow-Origin': route.request().headers().origin ?? '*' },
    json: { app: 'aibj-wps-images', version: WPS_HELPER_VERSION },
  }))
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url())
    if (url.pathname === '/api/auth/me') return route.fulfill({ json: { user: {
      unionId: 'e2e-follower', name: '测试跟单员', enName: null, email: null, avatarUrl: null,
      roles: [{ code: 'order_follower', name: '跟单员' }],
    } } })
    if (url.pathname === '/api/quotes/events') return route.fulfill({ contentType: 'text/event-stream', body: '' })
    if (url.pathname === '/api/supplier-contracts') {
      return route.fulfill({ json: {
        records: [record],
        total: 1,
        page: 1,
        pageSize: 10,
        canIssueContracts: false,
        canReturnContracts: true,
        summary: { total: 1, byStatus: { 未下发: 1 }, byCategory: { changed: 0, voided: 0, closed: 0, unassignedPurchaser: 0 } },
        columnFilterFields: [],
      } })
    }
    return route.fulfill({ json: { users: [], notifications: [], unreadCount: 0, records: [] } })
  })
}

test('follower cannot return or issue from the contract list', async ({ page }) => {
  await mockFollowerContract(page)
  await page.goto('/supplier-contracts')
  await expect(page.getByRole('checkbox', { name: `选择合同记录 ${record.feishuRecordId}`, exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '提交', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '退回', exact: true })).toHaveCount(0)
  const exportMenu = page.getByRole('button', { name: '导出', exact: true })
  await exportMenu.click()
  const exportMenuItems = page.getByRole('menu', { name: '导出', exact: true })
  const exportItems = exportMenuItems.getByRole('menuitem')
  await expect(exportItems).toHaveCount(1)
  await expect(exportMenuItems.getByRole('menuitem', { name: '自定义导出', exact: true })).toBeDisabled()
  await page.keyboard.press('Escape')
  const rowActions = page.locator('tr[data-production-record="' + record.id + '"] [data-production-actions]')
  await expect(rowActions.getByRole('button')).toHaveCount(1)
  await expect(rowActions.getByRole('button', { name: '单据关系与历史 ' + record.sku, exact: true })).toBeVisible()
})

test('follower returns the selected production order with the confirmed reason', async ({ page }) => {
  const production = await fixture(page, 'order_follower', true)
  const selected = production.records[0]
  const returns: unknown[] = []
  await page.route('**/api/supplier-contracts/return-modification', route => {
    returns.push(route.request().postDataJSON())
    return route.fulfill({ json: { ok: true, returned: [{ recordId: record.id }] } })
  })
  const checkbox = page.getByRole('checkbox', { name: `选择生产单 ${selected.businessId}`, exact: true })
  await checkbox.check()
  const reads = production.reads()
  await clickWorkspaceOperation(page, '退回', returnContractLabel)
  const dialog = page.getByRole('dialog', { name: returnContractLabel, exact: true })
  await expect(dialog).toBeVisible()
  await expect(dialog).toContainText('所选 1 条生产单')
  await expect(dialog).toContainText('待提交变更')
  await expect(dialog).toContainText('通知采购员与报价员')
  const confirm = dialog.getByRole('button', { name: '确认退回', exact: true })
  await expect(confirm).toBeDisabled()
  await dialog.getByRole('textbox', { name: '退回原因', exact: true }).fill('生产要求变更')
  expect(returns).toHaveLength(0)
  await confirm.click()

  await expect.poll(() => returns).toEqual([{ recordIds: [selected.id], fromProduction: true, reason: '生产要求变更' }])
  await expect.poll(() => production.reads()).toBeGreaterThan(reads)
  await expect(checkbox).not.toBeChecked()
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('administrator preview hides issue controls for a follower', async ({ page }) => {
  await page.route('http://127.0.0.1:8794/**', (route) => route.fulfill({
    headers: { 'Access-Control-Allow-Origin': route.request().headers().origin ?? '*' },
    json: { app: 'aibj-wps-images', version: WPS_HELPER_VERSION },
  }))
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url())
    if (url.pathname === '/api/auth/me') return route.fulfill({ json: { user: {
      unionId: 'e2e-admin', name: '测试管理员', enName: null, email: null, avatarUrl: null,
      roles: [{ code: 'super_admin', name: '超级管理员' }],
      permissions: [
        { workspace: 'contract', actionKey: 'workspace.access', fieldKey: null, effect: 'allow' },
        { workspace: 'contract', actionKey: 'contract.export', fieldKey: null, effect: 'allow' },
        { workspace: 'contract', actionKey: 'contract.return_modification', fieldKey: null, effect: 'allow' },
      ],
    } } })
    if (url.pathname === '/api/auth/acting-role') return route.fulfill({ json: { actingRoleCode: null } })
    if (url.pathname === '/api/admin/users') return route.fulfill({ json: { users: [{
      unionId: 'e2e-follower', name: '测试跟单员', avatarUrl: null, isActive: true,
      roles: [{ code: 'order_follower', name: '跟单员' }],
      permissions: [
        { workspace: 'contract', actionKey: 'workspace.access', fieldKey: null, effect: 'allow' },
        { workspace: 'contract', actionKey: 'contract.return_modification', fieldKey: null, effect: 'allow' },
      ],
    }] } })
    if (url.pathname === '/api/quotes/events') return route.fulfill({ contentType: 'text/event-stream', body: '' })
    if (url.pathname === '/api/supplier-contracts') return route.fulfill({ json: {
      records: [record],
      total: 1,
      page: 1,
      pageSize: 10,
      canIssueContracts: true,
      canReturnContracts: true,
      summary: { total: 1, byStatus: { 未下发: 1 }, byCategory: { changed: 0, voided: 0, closed: 0, unassignedPurchaser: 0 } },
      columnFilterFields: [],
    } })
    return route.fulfill({ json: { users: [], notifications: [], unreadCount: 0, records: [] } })
  })

  await page.goto('/supplier-contracts')
  await page.getByRole('button', { name: '身份切换', exact: true }).click()
  const panel = page.locator('[data-floating-window]')
  await panel.getByRole('button', { name: /测试跟单员/ }).click()

  await expect(page.getByRole('button', { name: '预览：测试跟单员 · 跟单员', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '提交', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '退回', exact: true })).toHaveCount(0)
  const exportMenu = page.getByRole('button', { name: '导出', exact: true })
  await exportMenu.click()
  const exportMenuItems = page.getByRole('menu', { name: '导出', exact: true })
  const exportItems = exportMenuItems.getByRole('menuitem')
  await expect(exportItems).toHaveCount(1)
  await expect(exportMenuItems.getByRole('menuitem', { name: '自定义导出', exact: true })).toBeDisabled()
  await page.keyboard.press('Escape')
  const rowActions = page.locator('tr[data-production-record="' + record.id + '"] [data-production-actions]')
  await expect(rowActions.getByRole('button')).toHaveCount(1)
  await expect(rowActions.getByRole('button', { name: '单据关系与历史 ' + record.sku, exact: true })).toBeVisible()
})
