import { expect, test, type Page } from '@playwright/test'
import { WPS_HELPER_VERSION } from '../shared/wps-image-helper-version'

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
  contractStatus: '已下发',
  quoter: { unionId: 'e2e-quoter', name: '测试报价员' },
  purchaser: { unionId: 'e2e-purchaser', name: '测试采购员' },
  finalPrice: 10,
  finalPlateFee: 0,
  ownerConfirmedAt: null,
  exportedAt: '2026-12-07T01:00:00.000Z',
  syncStatus: 'synced',
  updatedAt: '2026-12-07T01:00:00.000Z',
}

async function mockFollowerContract(page: Page) {
  const returns: Array<{ recordIds: string[] }> = []
  let listRequests = 0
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
    if (url.pathname === '/api/supplier-contracts/return-modification' && route.request().method() === 'POST') {
      returns.push(route.request().postDataJSON() as { recordIds: string[] })
      return route.fulfill({ json: { ok: true, returned: [{ recordId: record.id }] } })
    }
    if (url.pathname === '/api/supplier-contracts') {
      listRequests += 1
      return route.fulfill({ json: {
        records: [record],
        total: 1,
        page: 1,
        pageSize: 10,
        canIssueContracts: false,
        canReturnContracts: true,
        summary: { total: 1, byStatus: { 已下发: 1 }, byCategory: { changed: 0, voided: 0, closed: 0, unassignedPurchaser: 0 } },
        columnFilterFields: [],
      } })
    }
    return route.fulfill({ json: { users: [], notifications: [], unreadCount: 0, records: [] } })
  })
  return { returns, listRequests: () => listRequests }
}

test('follower returns a contract after confirmation without issue controls', async ({ page }) => {
  const mock = await mockFollowerContract(page)
  await page.goto('/supplier-contracts')
  await expect(page.getByRole('button', { name: '退回修改', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: /下发供应商/ })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /导出合同/ })).toHaveCount(0)

  await page.getByRole('checkbox', { name: `选择合同记录 ${record.feishuRecordId}`, exact: true }).check()
  await page.getByRole('button', { name: '退回修改', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await expect(dialog).toContainText('待提交变更')
  await expect(dialog).toContainText('采购员、报价员收到飞书通知')
  await dialog.getByRole('button', { name: '确认退回修改', exact: true }).click()

  await expect.poll(() => mock.returns.length).toBe(1)
  expect(mock.returns[0]?.recordIds).toEqual([record.id])
  await expect.poll(() => mock.listRequests()).toBeGreaterThan(1)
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
      summary: { total: 1, byStatus: { 已下发: 1 }, byCategory: { changed: 0, voided: 0, closed: 0, unassignedPurchaser: 0 } },
      columnFilterFields: [],
    } })
    return route.fulfill({ json: { users: [], notifications: [], unreadCount: 0, records: [] } })
  })

  await page.goto('/supplier-contracts')
  await page.getByRole('button', { name: '身份切换', exact: true }).click()
  const panel = page.locator('[data-floating-window]')
  await panel.getByRole('button', { name: /测试跟单员/ }).click()

  await expect(page.getByRole('button', { name: '预览：测试跟单员 · 跟单员', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '退回修改', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: /下发供应商/ })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /导出合同/ })).toHaveCount(0)
})
