import { expect, test, type Page } from '@playwright/test'
import { cell, edit, fixture, saveChanges } from './production-table-fixture'

test.setTimeout(60_000)
test.use({ actionTimeout: 10_000 })

const target = {
  unionId: 'sales', name: '测试设计人员', avatarUrl: null, isActive: true,
  permissions: [{ workspace: 'production', actionKey: 'workspace.access', effect: 'allow', fieldKey: null }],
  roles: [{ code: 'design_dev', name: '设计开发' }, { code: 'production_reader', name: '生产数据只读' }, { code: 'sales', name: '业务员' }],
}

async function setup(page: Page, preview: boolean) {
  const f = await fixture(page, 'design_dev', false, false, ['sku', 'supplier', 'quoter', 'handler', 'laborFlow'])
  const reads: string[] = []
  let failOptions = false
  const admin = { unionId: 'admin', name: '测试管理员', grayEnabled: true, roles: [{ code: 'super_admin', name: '超级管理员' }] }
  await page.route('**/api/auth/me', route => route.fulfill({ json: { user: preview ? admin : { ...target, grayEnabled: true } } }))
  await page.route('**/api/admin/users', route => route.fulfill({ json: { users: [target] } }))
  await page.route('**/api/auth/acting-role', route => route.fulfill({ json: { saved: true } }))
  await page.route('**/api/production-workspace/suppliers', route => {
    reads.push('suppliers')
    return failOptions
      ? route.fulfill({ status: 503, json: { error: 'service_unavailable' } })
      : route.fulfill({ json: { suppliers: [{ name: '测试供应商', purchaserUnionId: 'purchaser-new', purchaserName: '新采购员' }] } })
  })
  f.permissions.canUseSameOwnerFields = !preview
  f.permissions.canSeeSupplier = true
  f.permissions.editSalesFields = true
  f.permissions.editFollowerFields = true
  f.permissions.actions = ['confirm_order', 'confirm_supplier']
  Object.assign(f.records[0], {
    salesperson: { unionId: 'sales', name: target.name }, handler: { unionId: 'sales', name: target.name },
    status: '待确认供应商', actions: ['confirm_supplier'],
    ...(!preview ? { sameOwnerAccess: { editSalesFields: true, editFollowerFields: true, actions: ['confirm_order', 'confirm_supplier'] } } : {}),
  })
  await page.reload()
  await expect(page.locator('.production-workspace-table tbody tr')).toHaveCount(6)
  if (preview) {
    await page.getByRole('button', { name: '身份切换', exact: true }).click()
    await page.getByRole('button', { name: /测试设计人员.*设计开发/ }).click()
    await expect(page.getByText(/正在以“测试设计人员”预览权限/)).toBeVisible()
  }
  return { ...f, reads, failOptions: (value: boolean) => { failOptions = value } }
}

for (const preview of [true, false]) {
  test(`supplier cell opens and saves with mixed roles (administrator preview=${preview})`, async ({ page }, info) => {
    const f = await setup(page, preview)
    const supplier = cell(page, 'supplier')
    const trigger = supplier.getByRole('button', { name: /^编辑 / })
    await expect(trigger).toBeEnabled()
    await trigger.click()
    await expect(page.getByRole('option', { name: '测试供应商', exact: true })).toBeVisible()
    await page.screenshot({ path: info.outputPath('supplier-open.png') })
    await page.getByRole('option', { name: '测试供应商', exact: true }).click()
    await expect(supplier).toContainText('测试供应商')
    f.fail()
    await saveChanges(page)
    await expect(page.getByRole('alert')).toBeVisible()
    await expect(supplier).toContainText('测试供应商')
    await page.getByRole('button', { name: '重试保存', exact: true }).click()
    await expect(page.getByRole('button', { name: '重试保存', exact: true })).toHaveCount(0)
    expect(f.writes.filter(write => write.url.endsWith('/supplier-draft')).map(write => write.body)).toEqual([{ supplier: '测试供应商' }, { supplier: '测试供应商' }])
    await edit(page, 'quoter')
    await page.getByRole('option', { name: /新报价员/ }).click()
    await saveChanges(page)
    expect(f.writes.at(-1)?.body).toEqual({ quoterUnionId: 'quoter-new' })
    expect(f.records[0].status).toBe('待确认供应商')
  })
}

test('assigned follower can change the supplier in the list after labor is returned', async ({ page }) => {
  const f = await fixture(page, 'order_follower', false, false, ['sku', 'supplier', 'quoter', 'laborFlow', 'status'])
  const returned = {
    status: '待确认供应商', underlyingWorkflowStatus: '待确认供应商', laborStatus: '退回跟单', orderStatus: '未下发',
    supplier: '原供应商', hasLinkedQuote: true, actions: ['confirm_supplier'],
  }
  Object.assign(f.records[0], returned)
  Object.assign(f.records[1], returned, { laborStatus: '报价处理' })
  await page.reload()
  await expect(page.locator('.production-workspace-table tbody tr')).toHaveCount(6)
  await expect(cell(page, 'supplier', 1)).toContainText('原供应商')
  await expect(cell(page, 'supplier', 1).locator('[data-production-edit-trigger]')).toHaveCount(0)
  await expect(cell(page, 'quoter')).toBeAttached()
  await expect(cell(page, 'quoter').locator('[data-production-edit-trigger]')).toHaveCount(0)
  await expect(cell(page, 'laborFlow')).toBeAttached()
  await expect(cell(page, 'laborFlow').locator('[data-production-edit-trigger]')).toHaveCount(0)

  await edit(page, 'supplier')
  await page.getByRole('option', { name: '测试供应商', exact: true }).click()
  await saveChanges(page)
  expect(f.writes).toEqual([{ url: '/api/production-workspace/' + f.records[0].id + '/supplier-draft', body: { supplier: '测试供应商' } }])
  await page.reload()
  await expect(cell(page, 'supplier')).toContainText('测试供应商')
  await expect(cell(page, 'status')).toContainText('跟单确认供应商')
  await expect(cell(page, 'status')).toContainText('待下发')
})

test('option failure retries and losing editable records stops showing cached options and errors', async ({ page }) => {
  const f = await setup(page, true)
  f.failOptions(true)
  // A fresh preview instance must not inherit the administrator's earlier options.
  await page.getByRole('button', { name: /^预览：/ }).click()
  await page.getByRole('button', { name: '超级管理员（我的实际身份）', exact: true }).click()
  await page.getByRole('button', { name: '身份切换', exact: true }).click()
  await page.getByRole('button', { name: /测试设计人员.*设计开发/ }).click()
  await expect(page.getByRole('button', { name: '重新加载选项', exact: true })).toBeVisible({ timeout: 15_000 })
  f.failOptions(false)
  await page.getByRole('button', { name: '重新加载选项', exact: true }).click()
  await expect(page.getByRole('button', { name: '重新加载选项', exact: true })).toHaveCount(0)
  await expect(cell(page, 'supplier').getByRole('button', { name: /^编辑 / })).toBeEnabled()
  f.permissions.editFollowerFields = false
  f.permissions.canUseSameOwnerFields = false
  const readCount = f.reads.length
  const refreshed = page.waitForResponse(response => new URL(response.url()).pathname === '/api/production-workspace')
  await page.getByRole('textbox', { name: '搜索', exact: true }).fill('检查权限')
  await page.getByRole('textbox', { name: '搜索', exact: true }).press('Enter')
  await refreshed
  await expect(cell(page, 'supplier').locator('[data-production-edit-trigger]')).toHaveCount(0)
  await expect(page.getByRole('button', { name: '重新加载选项', exact: true })).toHaveCount(0)
  expect(f.reads.length).toBe(readCount)
  expect(f.writes).toHaveLength(0)
})
