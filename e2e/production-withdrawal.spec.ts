import { expect, type Page } from '@playwright/test'
import { test } from './wps-helper-fixture'

test.use({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1' })

const withdrawalTitle = '退回给跟单员重新确认供应商'
const confirmWithdrawal = '确认退回'

async function fixture(page: Page, status: string, allowed = true) {
  const detail = {
    id: 'po-withdrawal', feishuRecordId: null, sku: 'DRAFT-KEEP', image: null,
    createMethod: 'manual', createMethodLabel: '人工创建', orderType: '大货', status,
    cadResult: '可生产', sampleResult: null, remakeResult: null, shipped: null, voidStatus: null,
    cadConfirmedAt: null, sampleConfirmedAt: null, sampleReturnedAt: null, voided: false, complete: false,
    handler: { unionId: 'on-follower', name: '测试跟单员' }, salesperson: { unionId: 'on-sales', name: '测试业务员' },
    urgency: '正常交期', remark: '保留备注', productionRequirements: '保留生产要求', quoteDetails: null,
    syncStatus: 'local_only', payload: { needsCadConfirmation: true, supplier: '草稿供应商' },
    actions: allowed ? ['withdraw_submission'] : [] as string[], canEditSalesFields: false, canEditFollowerFields: false,
    productImages: [], cadImages: [], sampleImages: [], moldImages: [], workflowEvents: [],
  }
  const bodies: Record<string, unknown>[] = []
  const control = { error: false, patches: 0 }
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/auth/me') return route.fulfill({ json: { user: { unionId: 'on-follower', name: '测试跟单员', grayEnabled: true, roles: [{ code: 'order_follower', name: '跟单员' }] } } })
    if (path === '/api/production-workspace') return route.fulfill({ json: { records: [detail], total: 1 } })
    if (path.endsWith('/po-withdrawal/actions')) {
      bodies.push(route.request().postDataJSON())
      if (control.error) return route.fulfill({ status: 503, json: { error: 'production_order_notification_failed' } })
      detail.status = '待确认供应商'
      detail.actions = []
      return route.fulfill({ json: { id: detail.id, workflow_status: detail.status } })
    }
    if (path.endsWith('/po-withdrawal')) {
      if (route.request().method() === 'PATCH') control.patches++
      return route.fulfill({ json: detail })
    }
    return route.fulfill({ json: { users: [], records: [], notifications: [], unreadCount: 0, fields: [], policies: [], comments: [] } })
  })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/production-orders/po-withdrawal')
  await expect(page.getByLabel('生产流程进度')).toBeVisible()
  return { detail, bodies, control }
}

test('follower withdraws before boss review only after entering a reason', async ({ page }, info) => {
  const status = '工费确认中'
  const state = await fixture(page, status)
  await page.getByRole('button', { name: withdrawalTitle, exact: true }).click()
  let dialog = page.getByRole('dialog', { name: withdrawalTitle, exact: true })
  await expect(dialog).toContainText('回到「跟单确认供应商」')
  await expect(dialog).toContainText('原工费审核记录保留')
  await expect(dialog).toContainText('继续使用原合同')
  await expect(dialog).toContainText('只有一张关联工费单、工费仍由报价员处理、合同从未下发')
  const confirm = dialog.getByRole('button', { name: confirmWithdrawal, exact: true })
  await expect(confirm).toBeDisabled()
  await dialog.getByLabel('退回原因').fill('供应商信息需更正')
  await expect(confirm).toBeEnabled()
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  expect(state.bodies).toHaveLength(0)
  await page.getByRole('button', { name: withdrawalTitle, exact: true }).click()
  dialog = page.getByRole('dialog', { name: withdrawalTitle, exact: true })
  await expect(dialog).toHaveCSS('opacity', '1')
  await page.screenshot({ path: info.outputPath('withdrawal-confirmation.png'), animations: 'disabled' })
  await expect(dialog.getByRole('button', { name: confirmWithdrawal, exact: true })).toBeDisabled()
  await dialog.getByLabel('退回原因').fill('供应商信息需更正')
  await dialog.getByRole('button', { name: confirmWithdrawal, exact: true }).click()
  await expect.poll(() => state.bodies).toEqual([{ action: 'withdraw_submission', reason: '供应商信息需更正' }])
  await expect(page.getByRole('button', { name: withdrawalTitle, exact: true })).toHaveCount(0)
  await expect(page.getByLabel('生产流程进度')).toContainText('跟单确认供应商')
  expect(state.detail.status).toBe('待确认供应商')
  expect(state.detail.payload.supplier).toBe('草稿供应商')
  expect(state.control.patches).toBe(0)
})

test('withdrawal persistence failure keeps the dialog and supports retry', async ({ page }) => {
  const state = await fixture(page, '工费确认中')
  state.control.error = true
  await page.getByRole('button', { name: withdrawalTitle, exact: true }).click()
  const dialog = page.getByRole('dialog', { name: withdrawalTitle, exact: true })
  await expect(dialog).toContainText('回到「跟单确认供应商」')
  await expect(dialog).toContainText('原工费审核记录保留')
  await expect(dialog).toContainText('继续使用原合同')
  await dialog.getByLabel('退回原因').fill('供应商信息需更正')
  await dialog.getByRole('button', { name: confirmWithdrawal, exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('本次未退回')
  expect(state.detail.status).toBe('工费确认中')
  state.control.error = false
  await dialog.getByRole('button', { name: confirmWithdrawal, exact: true }).click()
  await expect(dialog).toHaveCount(0)
  expect(state.bodies).toEqual([{ action: 'withdraw_submission', reason: '供应商信息需更正' }, { action: 'withdraw_submission', reason: '供应商信息需更正' }])
})

for (const status of ['工费确认中', '待合同下单']) test('server action permissions hide withdrawal at ' + status, async ({ page }) => {
  const state = await fixture(page, status, false)
  await expect(page.getByRole('button', { name: withdrawalTitle, exact: true })).toHaveCount(0)
  expect(state.bodies).toHaveLength(0)
})
