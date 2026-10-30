import { expect, test, type Page } from '@playwright/test'
import { cell, collapseComments, fixture, saveChanges } from './production-table-fixture'

async function workflowFixture(page: Page, status: string, actions: string[]) {
  const f = await fixture(page, status === '待确认作废' ? 'order_follower' : 'sales')
  const record = Object.assign(f.records[0], { status, actions })
  const writes: Record<string, unknown>[] = []
  let fail = false
  await page.route(new RegExp('/api/production-workspace/' + record.id + '(/actions)?$'), async (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { ...record, payload: {}, cadImages: [], sampleImages: [], moldImages: [] } })
    const body = route.request().postDataJSON() as Record<string, unknown>
    writes.push(body)
    if (fail) { fail = false; return route.fulfill({ status: 503, json: { error: 'service_unavailable' } }) }
    Object.assign(record, body.action === 'return_to_step' ? { status: body.returnToStatus } : body.action === 'withdraw_submission' ? { status: '待确认供应商', actions: ['confirm_supplier'] } : { status: '已作废', voided: true, actions: [] })
    return route.fulfill({ json: { ok: true } })
  })
  await page.reload()
  await collapseComments(page)
  return { ...f, record, actionWrites: writes, failAction: () => { fail = true } }
}

test('fixed submit and void controls show green, red and disabled gray at both scroll ends', async ({ page }, info) => {
  const f = await fixture(page)
  for (const [index, status, actions] of [
    [0, '待指派跟单员', ['confirm_order', 'void']], [1, '待确认CAD', ['confirm_cad', 'void', 'return_to_step']],
    [2, '待确认作废', ['confirm_void']], [3, '工费确认中', ['withdraw_submission', 'void', 'return_to_step']],
    [4, '已完成', ['confirm_order', 'void']], [5, '待确认供应商', []],
  ] as const) Object.assign(f.records[index], { status, actions })
  await page.reload()
  await collapseComments(page)
  await expect(page.getByRole('columnheader', { name: '操作', exact: true })).toBeVisible()
  const cells = page.locator('[data-production-actions]')
  await expect(cells).toHaveCount(6)
  for (let index = 0; index < 6; index++) {
    const rowButtons = cells.nth(index).getByRole('button')
    await expect(rowButtons).toHaveCount(4)
    await expect(rowButtons).toHaveText(['', '', '', ''])
    for (const label of ['提交', '退回或撤回', '作废', '历史']) {
      const button = cells.nth(index).getByRole('button', { name: new RegExp('^' + label + ' ') })
      await expect(button.locator('svg')).toBeVisible()
    }
    await expect(cells.nth(index).getByRole('button', { name: /^历史 / })).toBeEnabled()
    for (const [label, enabled, color] of [['提交', [0, 1].includes(index), 'rgb(8, 127, 104)'], ['退回或撤回', [1, 3].includes(index), 'rgb(183, 121, 31)'], ['作废', index < 4, 'rgb(196, 56, 56)']] as const) {
      const button = cells.nth(index).getByRole('button', { name: new RegExp('^' + label + ' ') })
      if (enabled) await expect(button).toBeEnabled(); else await expect(button).toBeDisabled()
      await expect(button).toHaveCSS('color', enabled ? color : 'rgb(156, 167, 173)')
    }
  }
  const scroller = page.locator('table').locator('..')
  for (const end of [false, true]) {
    await scroller.evaluate((node, right) => { node.scrollLeft = right ? node.scrollWidth : 0 }, end)
    await expect(cells.first().getByRole('button', { name: /^提交 / })).toBeVisible()
    await expect(cells.first().getByRole('button', { name: /^作废 / })).toBeVisible()
    await expect.poll(async () => { const box = await scroller.boundingBox(); const action = await cells.first().boundingBox(); return Math.abs(box!.x + box!.width - action!.x - action!.width) }).toBeLessThanOrEqual(3)
  }
  await page.screenshot({ path: info.outputPath('fixed-submit-void-controls.png') })
  await page.getByRole('button', { name: '字段配置', exact: true }).click()
  await expect(page.getByRole('checkbox', { name: '操作', exact: true })).toHaveCount(0)
})

test('read-only controls stay visible and native disabled clicks never open a dialog or write', async ({ page }) => {
  const f = await fixture(page, 'production_reader')
  const actions = page.locator('[data-production-actions]').first()
  for (const label of ['提交', '退回或撤回', '作废']) {
    const button = actions.getByRole('button', { name: label + ' ' + f.records[0].businessId, exact: true })
    await expect(button).toBeDisabled()
    await button.evaluate((node) => (node as HTMLButtonElement).click())
  }
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page).toHaveURL(new RegExp('/production-orders$'))
  expect(f.writes).toHaveLength(0)
})

test('rejected cell drafts disable both controls and retain the edited value', async ({ page }) => {
  const f = await workflowFixture(page, '待指派跟单员', ['confirm_order', 'void'])
  // Keyboard activation also reaches cells behind the narrow table's fixed columns.
  const editor = cell(page, 'orderQuantity')
  await editor.focus()
  await editor.press('Enter')
  const input = cell(page, 'orderQuantity').locator('input')
  await input.fill('-1')
  await input.press('Tab')
  await saveChanges(page)
  await expect(page.getByRole('alert').filter({ hasText: '有效数字' })).toBeVisible()
  for (const label of ['提交', '退回或撤回', '作废']) {
    const button = page.getByRole('button', { name: label + ' ' + f.record.businessId, exact: true })
    await expect(button).toBeDisabled()
    await expect(button).toHaveAttribute('title', /先保存或取消/)
  }
  await expect(cell(page, 'orderQuantity')).toContainText('-1')
  expect(f.actionWrites).toHaveLength(0)
  await page.getByRole('button', { name: '取消修改', exact: true }).click()
  await expect(page.getByRole('button', { name: '作废 ' + f.record.businessId, exact: true })).toBeEnabled()
})

test('first-step void keeps its short label, requires confirmation and sends no reason', async ({ page }) => {
  const f = await workflowFixture(page, '待指派跟单员', ['confirm_order', 'void'])
  await page.getByRole('button', { name: '作废 ' + f.record.businessId, exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '列表办理：直接作废', exact: true })
  await expect(dialog.getByRole('textbox', { name: '作废原因', exact: true })).toHaveCount(0)
  const proceed = dialog.getByRole('button', { name: '校验并继续', exact: true })
  await proceed.click()
  const confirm = page.getByRole('dialog', { name: '直接作废', exact: true })
  await expect(confirm).toContainText('直接作废并删除')
  expect(f.actionWrites).toHaveLength(0)
  await confirm.getByRole('button', { name: '取消', exact: true }).click()
  expect(f.actionWrites).toHaveLength(0)
  await proceed.click()
  await confirm.getByRole('button', { name: '确认作废', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  expect(f.actionWrites).toEqual([{ action: 'void' }])
})

test('later-stage void requires a reason and does not write until the request is confirmed', async ({ page }) => {
  const f = await workflowFixture(page, '待确认CAD', ['confirm_cad', 'void'])
  await page.getByRole('button', { name: '作废 ' + f.record.businessId, exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '列表办理：申请作废', exact: true })
  const proceed = dialog.getByRole('button', { name: '校验并继续', exact: true })
  await proceed.click()
  await expect(dialog.getByRole('alert')).toContainText('作废原因')
  expect(f.actionWrites).toHaveLength(0)
  await dialog.getByRole('textbox', { name: '作废原因', exact: true }).fill('客户取消订单')
  await proceed.click()
  const confirm = page.getByRole('dialog', { name: '申请作废', exact: true })
  await expect(confirm).toContainText('等待本单跟单员确认')
  expect(f.actionWrites).toHaveLength(0)
  await confirm.getByRole('button', { name: '提交申请', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  expect(f.actionWrites).toEqual([{ action: 'void', reason: '客户取消订单' }])
})

test('follower void confirmation stays in the red void control and can retry a failure', async ({ page }) => {
  const f = await workflowFixture(page, '待确认作废', ['confirm_void'])
  await expect(page.getByRole('button', { name: '提交 ' + f.record.businessId, exact: true })).toBeDisabled()
  await page.getByRole('button', { name: '作废 ' + f.record.businessId, exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '列表办理：确认作废', exact: true })
  const proceed = dialog.getByRole('button', { name: '校验并继续', exact: true })
  await proceed.click()
  f.failAction()
  await page.getByRole('dialog', { name: '确认作废', exact: true }).getByRole('button', { name: '确认作废', exact: true }).click()
  await expect(dialog.getByRole('alert')).toBeVisible()
  await proceed.click()
  await page.getByRole('dialog', { name: '确认作废', exact: true }).getByRole('button', { name: '确认作废', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  expect(f.actionWrites).toEqual([{ action: 'confirm_void' }, { action: 'confirm_void' }])
})

test('withdrawal uses the unified return control when it is the only available backward action', async ({ page }) => {
  const f = await workflowFixture(page, '工费确认中', ['withdraw_submission'])
  const controls = page.locator('[data-production-actions]').first()
  await expect(controls.getByRole('button')).toHaveCount(4)
  await expect(controls.getByRole('button')).toHaveText(['', '', '', ''])
  await expect(controls.getByRole('button', { name: /^作废 / })).toBeDisabled()
  await expect(controls.getByRole('button', { name: /^提交 / })).toBeDisabled()
  await controls.getByRole('button', { name: /^退回或撤回 / }).click()
  const dialog = page.getByRole('dialog', { name: '列表办理：撤回提交', exact: true })
  await expect(dialog).toContainText('原工费审核记录及数据保留')
  const proceed = dialog.getByRole('button', { name: '校验并继续', exact: true })
  await expect(proceed).toBeDisabled()
  await dialog.getByLabel('撤回理由').fill('需要核对供应商信息')
  await expect(proceed).toBeEnabled()
  await proceed.click()
  const confirm = page.getByRole('dialog', { name: '撤回提交', exact: true })
  expect(f.actionWrites).toHaveLength(0)
  await confirm.getByRole('button', { name: '确认撤回', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  expect(f.actionWrites).toEqual([{ action: 'withdraw_submission', reason: '需要核对供应商信息' }])
})
test('return selects a completed prior node, requires reason and preserves financial records', async ({ page }, info) => {
  const f = await workflowFixture(page, '待提交样品图', ['return_to_step'])
  await page.getByRole('button', { name: '退回或撤回 ' + f.record.businessId, exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '列表办理：退回', exact: true })
  const targets = dialog.getByRole('combobox', { name: '退回节点', exact: true })
  await expect(targets.locator('option')).toHaveText(['请选择已完成的前置节点', '业务指派跟单', '跟单提交CAD', '业务确认CAD', '跟单确认供应商', '等待工费审核', '等待合同下单'])
  const proceed = dialog.getByRole('button', { name: '校验并继续', exact: true })
  await proceed.click()
  await expect(dialog.getByRole('alert')).toContainText('请选择退回节点')
  await targets.selectOption('待确认CAD')
  await proceed.click()
  await expect(dialog.getByRole('alert')).toContainText('请填写退回原因')
  await dialog.getByRole('textbox', { name: '退回原因', exact: true }).fill('检查图纸')
  await page.screenshot({ path: info.outputPath('production-return-dialog.png') })
  await proceed.click()
  const confirm = page.getByRole('dialog', { name: '退回', exact: true })
  await expect(confirm).toContainText('待确认CAD')
  await expect(confirm).toContainText('工费审批和合同记录保留')
  expect(f.actionWrites).toHaveLength(0)
  await confirm.getByRole('button', { name: '取消', exact: true }).click()
  await expect(targets).toHaveValue('待确认CAD')
  await expect(dialog.getByRole('textbox', { name: '退回原因', exact: true })).toHaveValue('检查图纸')
  await proceed.click()
  await confirm.getByRole('button', { name: '确认退回', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  expect(f.actionWrites).toEqual([{ action: 'return_to_step', returnToStatus: '待确认CAD', reason: '检查图纸' }])
  expect(f.writes).toHaveLength(0)
  expect(f.record.status).toBe('待确认CAD')
})

test('return keeps input after failure and blocks permission changes before final submission', async ({ page }) => {
  const f = await workflowFixture(page, '待提交样品图', ['return_to_step'])
  await page.getByRole('button', { name: '退回或撤回 ' + f.record.businessId, exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '列表办理：退回', exact: true })
  await dialog.getByRole('combobox', { name: '退回节点', exact: true }).selectOption('待确认供应商')
  await dialog.getByRole('textbox', { name: '退回原因', exact: true }).fill('核对供应商')
  const proceed = dialog.getByRole('button', { name: '校验并继续', exact: true })
  await proceed.click()
  f.failAction()
  await page.getByRole('dialog', { name: '退回', exact: true }).getByRole('button', { name: '确认退回', exact: true }).click()
  await expect(dialog.getByRole('alert')).toBeVisible()
  await expect(dialog.getByRole('combobox', { name: '退回节点', exact: true })).toHaveValue('待确认供应商')
  await expect(dialog.getByRole('textbox', { name: '退回原因', exact: true })).toHaveValue('核对供应商')
  await proceed.click()
  Object.assign(f.record, { actions: [] })
  await page.getByRole('dialog', { name: '退回', exact: true }).getByRole('button', { name: '确认退回', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('权限已变化')
  expect(f.actionWrites).toHaveLength(1)
})
