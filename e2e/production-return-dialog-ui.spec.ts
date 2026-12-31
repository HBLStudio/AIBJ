import { expect, test } from '@playwright/test'
import { collapseComments, fixture } from './production-table-fixture'
import { clickWorkspaceOperation } from './workspace-operation-menu'

test('return dialog hides requirements and redundant node hints with a fixed reassignment target and usable action', async ({ page }, info) => {
  const f = await fixture(page, 'order_follower')
  const record = Object.assign(f.records[0], { status: '待提交CAD', actions: ['return_to_step'], productionRequirements: '9'.repeat(1200) })
  await page.route(new RegExp('/api/production-workspace/' + record.id + '$'), async (route) => route.fulfill({ json: { ...record, payload: {}, cadImages: [], sampleImages: [], moldImages: [] } }))
  await page.reload()
  await collapseComments(page)
  await page.getByRole('checkbox', { name: '选择生产单 ' + record.businessId, exact: true }).check()
  await clickWorkspaceOperation(page, '退回', '退回给业务员重新指派跟单')
  await page.getByRole('dialog', { name: '退回给业务员重新指派跟单', exact: true }).getByRole('button', { name: '单独办理' }).click()
  const dialog = page.getByRole('dialog', { name: '列表办理：退回给业务员重新指派跟单', exact: true })
  const requirements = dialog.getByRole('region', { name: '业务生产要求', exact: true })
  await expect(requirements).toHaveCount(0)
  await expect(dialog).not.toContainText('业务生产要求')
  await expect(dialog).not.toContainText(record.productionRequirements)
  await expect(dialog).not.toContainText('仅显示本生产单中已完成的前置节点。')
  expect((await dialog.boundingBox())!.width).toBeLessThanOrEqual(672)
  await expect(dialog.getByRole('combobox')).toHaveCount(0)
  await expect(dialog).toContainText('业务指派跟单')
  await dialog.getByLabel('退回原因').fill('需要重新指派跟单')
  const dialogBox = (await dialog.boundingBox())!
  const buttonBox = (await dialog.getByRole('button', { name: '确认退回', exact: true }).boundingBox())!
  expect(buttonBox.y + buttonBox.height).toBeLessThanOrEqual(dialogBox.y + dialogBox.height)
  await page.screenshot({ path: info.outputPath('production-return-dialog.png'), animations: 'disabled' })
  expect(f.writes).toHaveLength(0)
})
