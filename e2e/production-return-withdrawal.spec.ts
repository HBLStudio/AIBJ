import { expect, test } from '@playwright/test'
import { collapseComments, fixture } from './production-table-fixture'
import { clickWorkspaceOperation, openWorkspaceOperationMenu } from './workspace-operation-menu'

const withdrawalTitle = '退回给跟单员重新确认供应商'
const withdrawalDialogTitle = '列表办理：' + withdrawalTitle
const confirmWithdrawal = '确认退回'
const reassignmentTitle = '退回给业务员重新指派跟单'

test('labor control only withdraws even when stale actions also advertise a generic return', async ({ page }, info) => {
  const f = await fixture(page, 'order_follower')
  f.permissions.actions.push('update_labor')
  const record = Object.assign(f.records[0], { status: '工费确认中', actions: ['return_to_step', 'withdraw_submission'] })
  const writes: Record<string, unknown>[] = []
  await page.route(new RegExp('/api/production-workspace/' + record.id + '(/actions)?$'), async (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { ...record, payload: {}, cadImages: [], sampleImages: [], moldImages: [] } })
    const body = route.request().postDataJSON() as Record<string, unknown>
    writes.push(body)
    Object.assign(record, { status: '待确认供应商', actions: ['confirm_supplier'] })
    return route.fulfill({ json: { ok: true } })
  })
  await page.reload()
  await collapseComments(page)
  await expect(page.locator('[data-production-actions]').first().getByRole('button')).toHaveCount(1)
  await page.getByRole('checkbox', { name: '选择生产单 ' + record.businessId, exact: true }).check()
  const returnMenu = await openWorkspaceOperationMenu(page, '退回')
  await expect(returnMenu.getByRole('menuitem')).toHaveText([
    '退回给报价员重新核算', '退回给跟单员修改资料', reassignmentTitle, withdrawalTitle,
  ])
  await page.screenshot({ path: info.outputPath('production-return-category-labels.png'), animations: 'disabled' })
  await returnMenu.getByRole('menuitem', { name: reassignmentTitle, exact: true }).click()
  const returnQueue = page.getByRole('dialog', { name: reassignmentTitle, exact: true })
  await expect(returnQueue.getByRole('status')).toHaveText('不符合')
  await expect(returnQueue.getByRole('button', { name: '单独办理' })).toHaveCount(0)
  await returnQueue.getByRole('button', { name: '关闭', exact: true }).click()
  await clickWorkspaceOperation(page, '退回', withdrawalTitle)
  const queue = page.getByRole('dialog', { name: withdrawalTitle, exact: true })
  await expect(queue).toContainText(record.businessId)
  await queue.getByRole('button', { name: '单独办理' }).click()
  const dialog = page.getByRole('dialog', { name: withdrawalDialogTitle, exact: true })
  await expect(dialog).toContainText('回到「跟单确认供应商」')
  await expect(dialog).toContainText('原工费审核记录保留')
  await expect(dialog).toContainText('继续使用原合同')
  await expect(dialog.getByRole('combobox')).toHaveCount(0)
  const confirm = dialog.getByRole('button', { name: confirmWithdrawal, exact: true })
  await expect(confirm).toBeDisabled()
  await page.screenshot({ path: info.outputPath('production-follower-withdrawal-dialog.png'), animations: 'disabled' })
  await dialog.getByLabel('退回原因').fill('供应商信息需更正')
  await confirm.click()
  await expect(dialog).toHaveCount(0)
  await expect(queue).toHaveCount(0)
  await expect(page.locator('[data-production-record="' + record.id + '"] [data-production-field="status"]')).toContainText('跟单确认供应商')
  expect(writes).toEqual([{ action: 'withdraw_submission', reason: '供应商信息需更正' }])
  expect(record.status).toBe('待确认供应商')
  expect(f.writes).toHaveLength(0)
})

for (const keepSelection of [false, true]) test('withdrawal from an unchecked production row ' + (keepSelection ? 'keeps other selections and' : 'with no other selection') + ' only processes that row', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('aibj.operation-settings.v1', JSON.stringify({ workspaceActionMode: 'context-menu' })))
  const f = await fixture(page, 'order_follower')
  const [selected, current] = f.records.slice(0, 2).map(record => Object.assign(record, { status: '工费确认中', actions: ['withdraw_submission'] }))
  const writes: Array<{ id: string; body: Record<string, unknown> }> = []
  for (const record of [selected, current]) {
    await page.route(new RegExp('/api/production-workspace/' + record.id + '(/actions)?$'), async (route) => {
      const request = route.request()
      if (request.method() === 'GET') return route.fulfill({ json: { ...record, payload: {}, cadImages: [], sampleImages: [], moldImages: [] } })
      if (request.method() !== 'POST') return route.fallback()
      writes.push({ id: record.id, body: request.postDataJSON() as Record<string, unknown> })
      Object.assign(record, { status: '待确认供应商', actions: ['confirm_supplier'] })
      return route.fulfill({ json: { ok: true } })
    })
  }
  await page.reload()
  await collapseComments(page)
  const selectedCheckbox = page.getByRole('checkbox', { name: '选择生产单 ' + selected.businessId, exact: true })
  const currentCheckbox = page.getByRole('checkbox', { name: '选择生产单 ' + current.businessId, exact: true })
  if (keepSelection) await selectedCheckbox.check()
  else await expect(selectedCheckbox).not.toBeChecked()
  await expect(currentCheckbox).not.toBeChecked()
  const currentStatus = page.locator('[data-production-record="' + current.id + '"] [data-production-field="status"]')
  await currentStatus.click({ button: 'right' })
  const menu = await openWorkspaceOperationMenu(page, '退回', 'context')
  await menu.getByRole('menuitem', { name: withdrawalTitle, exact: true }).click()
  const dialog = page.getByRole('dialog', { name: withdrawalDialogTitle, exact: true })
  await expect(dialog).toContainText(current.businessId)
  await expect(dialog).not.toContainText(selected.businessId)
  await expect(dialog).toContainText('回到「跟单确认供应商」')
  await expect(dialog).toContainText('原工费审核记录保留')
  await expect(dialog).toContainText('继续使用原合同')
  await dialog.getByLabel('退回原因').fill('供应商信息需更正')
  await dialog.getByRole('button', { name: confirmWithdrawal, exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(currentStatus).toContainText('跟单确认供应商')
  if (keepSelection) await expect(selectedCheckbox).toBeChecked()
  else await expect(selectedCheckbox).not.toBeChecked()
  await expect(currentCheckbox).not.toBeChecked()
  expect(writes).toEqual([{ id: current.id, body: { action: 'withdraw_submission', reason: '供应商信息需更正' } }])
  expect(selected.status).toBe('工费确认中')
  expect(f.writes).toHaveLength(0)
})

test('labor submitted to the boss has no production return or follower withdrawal', async ({ page }) => {
  const f = await fixture(page, 'order_follower')
  const record = Object.assign(f.records[0], { status: '工费确认中', laborStatus: '老板审核', actions: ['return_to_step'] })
  await page.route(new RegExp('/api/production-workspace/' + record.id + '$'), async route => route.fulfill({ json: { ...record, payload: {} } }))
  await page.reload()
  await collapseComments(page)
  await page.getByRole('checkbox', { name: '选择生产单 ' + record.businessId, exact: true }).check()
  const menu = await openWorkspaceOperationMenu(page, '退回')
  await expect(menu.getByRole('menuitem', { name: withdrawalTitle, exact: true })).toHaveCount(0)
  await menu.getByRole('menuitem', { name: reassignmentTitle, exact: true }).click()
  const queue = page.getByRole('dialog', { name: reassignmentTitle, exact: true })
  await expect(queue.getByRole('status')).toHaveText('不符合')
  await expect(queue.getByRole('button', { name: '单独办理' })).toHaveCount(0)
  expect(f.writes).toHaveLength(0)
})
