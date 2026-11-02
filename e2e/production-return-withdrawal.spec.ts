import { expect, test } from '@playwright/test'
import { collapseComments, fixture } from './production-table-fixture'

test('labor control only withdraws even when stale actions also advertise a generic return', async ({ page }, info) => {
  const f = await fixture(page, 'order_follower')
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
  const controls = page.locator('[data-production-actions]').first()
  const trigger = controls.getByRole('button', { name: /^退回或撤回 / })
  await expect(controls.getByRole('button', { name: /^提交 / })).toBeDisabled()
  await expect(controls.getByRole('button')).toHaveCount(4)
  await trigger.click()
  await expect(page.getByRole('menu', { name: '退回或撤回', exact: true })).toHaveCount(0)
  const dialog = page.getByRole('dialog', { name: '列表办理：撤回提交', exact: true })
  await expect(dialog).toContainText('跟单员仅在工费仍为「报价处理」时可撤回')
  await expect(dialog).toContainText('报价员提交老板后不能撤回')
  await expect(dialog.getByRole('combobox')).toHaveCount(0)
  await page.screenshot({ path: info.outputPath('production-follower-withdrawal-dialog.png'), animations: 'disabled' })
  await dialog.getByLabel('撤回理由').fill('供应商信息需更正')
  await dialog.getByRole('button', { name: '校验并继续', exact: true }).click()
  expect(writes).toHaveLength(0)
  await page.getByRole('dialog', { name: '撤回提交', exact: true }).getByRole('button', { name: '确认撤回', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  expect(writes).toEqual([{ action: 'withdraw_submission', reason: '供应商信息需更正' }])
  expect(record.status).toBe('待确认供应商')
  expect(f.writes).toHaveLength(0)
})

test('labor submitted to the boss has no production return or follower withdrawal', async ({ page }) => {
  const f = await fixture(page, 'order_follower')
  Object.assign(f.records[0], { status: '工费确认中', laborStatus: '老板审核', actions: ['return_to_step'] })
  await page.reload()
  await collapseComments(page)
  const trigger = page.locator('[data-production-actions]').first().getByRole('button', { name: /^退回或撤回 / })
  await expect(trigger).toBeDisabled()
  await trigger.evaluate((node) => (node as HTMLButtonElement).click())
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(f.writes).toHaveLength(0)
})
