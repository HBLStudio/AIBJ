import { expect, test } from '@playwright/test'
import { cell, collapseComments, edit, fixture, saveChanges } from './production-table-fixture'
import { PRODUCTION_ONBOARDING_VERSION, productionOnboardingStorageKey } from '../web/src/productionOnboardingModel'

test('administrator uses regular stages and retains a permitted draft on save failure', async ({ page }) => {
  const f = await fixture(page, 'design_dev', false, false, ['businessSku', 'followerRequirements', 'mabangOrder', 'status'])
  await page.route('**/api/auth/me', (route) => route.fulfill({
    json: { user: { unionId: 'admin', name: '管理员测试', grayEnabled: true, roles: [{ code: 'super_admin', name: '超级管理员' }] } },
  }))
  await page.addInitScript(({ key, version }) => localStorage.setItem(key, JSON.stringify({ version, started: true, completed: true })), {
    key: productionOnboardingStorageKey('admin'), version: PRODUCTION_ONBOARDING_VERSION,
  })
  f.records[1].status = '待提交CAD'
  f.records[2].status = '待确认供应商'
  f.records[3].status = '工费确认中'
  await page.reload()
  await expect(page.locator('tbody tr')).toHaveCount(6, { timeout: 20000 })
  await collapseComments(page)
  await expect(cell(page, 'businessSku', 0).locator('[data-production-edit-trigger]')).toHaveCount(1)
  await expect(cell(page, 'followerRequirements', 0).locator('[data-production-edit-trigger]')).toHaveCount(0)
  for (const row of [1, 2]) {
    await expect(cell(page, 'businessSku', row).locator('[data-production-edit-trigger]')).toHaveCount(0)
    await expect(cell(page, 'followerRequirements', row).locator('[data-production-edit-trigger]')).toHaveCount(1)
  }
  for (const field of ['businessSku', 'followerRequirements']) await expect(cell(page, field, 3).locator('[data-production-edit-trigger]')).toHaveCount(0)
  await expect(cell(page, 'mabangOrder', 3).locator('[data-production-edit-trigger]')).toHaveCount(1)
  f.fail()
  const input = await edit(page, 'followerRequirements', 1)
  await input.fill('阶段内修改')
  await input.press('Control+Enter')
  await saveChanges(page)
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(cell(page, 'followerRequirements', 1)).toContainText('阶段内修改')
  await page.getByRole('button', { name: '重试保存', exact: true }).click()
  await expect(page.getByRole('button', { name: '重试保存', exact: true })).toHaveCount(0)
  await page.reload()
  await expect(cell(page, 'followerRequirements', 1)).toContainText('阶段内修改')
  expect(f.writes).toHaveLength(2)
  for (const write of f.writes) expect(write.body).toEqual({ followerRequirements: '阶段内修改' })
})
