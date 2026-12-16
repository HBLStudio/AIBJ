import { expect, type Page } from '@playwright/test'
import { test } from './wps-helper-fixture'

const category = '石头表'
const manager = { unionId: 'manager-h', name: '黄彬琳', avatarUrl: null, isActive: true }
const colleague = { unionId: 'employee', name: '徐晓昀', avatarUrl: null, isActive: true }
const managerW = { unionId: 'manager-w', name: '王沈翔', avatarUrl: null, isActive: true }
const image = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="#087f68"/><circle cx="20" cy="15" r="7" fill="#e7ddc8"/></svg>'

async function setup(page: Page, isManager: boolean, tableCategory = category) {
  const category = tableCategory
  const isRoster = category === '供应商花名册'
  const idField = isRoster ? '序号' : '石头ID'
  const displayField = isRoster ? '供应商名称' : '石头规格'
  const displayValue = isRoster ? '供应商样本' : '4*6'
  let canEdit = false
  let editors = [colleague]
  const writes: unknown[] = []
  await page.route('**/api/auth/me', (route) => route.fulfill({ json: { user: {
    unionId: isManager ? manager.unionId : 'sales-user', name: isManager ? manager.name : '普通业务员',
    roles: [{ code: isManager ? 'super_admin' : 'sales', name: isManager ? '超级管理员' : '业务员' }],
    permissions: [{ workspace: 'data', actionKey: 'workspace.access', fieldKey: null, effect: 'allow' }],
  } } }))
  await page.route('**/api/users/*/avatar', (route) => route.fulfill({ contentType: 'image/svg+xml', body: image }))
  await page.route('**/api/data/tables', (route) => route.fulfill({ json: { tables: [{ category, idField, total: 1, pending: 0, permissions: { canRead: true, canEdit, canManage: isManager } }] } }))
  await page.route(/\/api\/data\/tables\/[^/]+\/views(?:\/[^/]+)?(?:\?.*)?$/, (route) => route.fulfill({ json: { views: [] } }))
  await page.route('**/api/data/tables/*/records?*', (route) => route.fulfill({ json: {
    category, idField, records: [{ id: '00000000-0000-4000-8000-000000000001', category, businessId: isRoster ? '1' : 'ST-00001', sourceVersion: 1,
      syncStatus: 'synced', lastSyncError: null, feishuRecordId: null,
      values: isRoster ? { 序号: '1', 供应商名称: displayValue, 采购员: '采购员样本', 货期: 10 }
        : { 石头ID: 'ST-00001', 石头规格: displayValue, '单价(CNY)': '0.05' }, images: [] }],
    columns: isRoster ? ['序号', '供应商名称', '采购员', '货期'] : ['石头ID', '石头规格', '单价(CNY)', '图片'],
    filterFields: [], page: 1, pageSize: 200, total: 1, hasMore: false,
  } }))
  await page.route('**/api/data/tables/*/permissions', async (route) => {
    if (route.request().method() === 'PUT') {
      const body = route.request().postDataJSON()
      writes.push(body)
      if (body.unionId === manager.unionId && body.permission === 'edit') {
        canEdit = body.enabled
        editors = body.enabled ? [...editors, manager] : editors.filter((person) => person.unionId !== manager.unionId)
      }
      await route.fulfill({ json: { ok: true } })
    } else await route.fulfill({ json: { readers: [colleague], editors, managers: [manager, managerW] } })
  })
  await page.route('**/api/data/permission-people?*', (route) => route.fulfill({ json: { users: [manager] } }))
  await page.goto('/data?table=' + encodeURIComponent(category))
  await expect(page.locator(`[data-workspace-cell][data-column="${displayField}"]`)).toHaveText(displayValue)
  return writes
}

test('manager sees avatar permissions, grants self edit and can remove that grant immediately', async ({ page }) => {
  const writes = await setup(page, true)
  await expect(page.getByRole('button', { name: '新增', exact: true })).toBeDisabled()
  await expect(page.getByRole('button', { name: /^删除 / })).toHaveCount(0)
  await page.getByRole('button', { name: '权限配置', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '石头 · 权限配置', exact: true })
  await expect(dialog.getByRole('img', { name: '徐晓昀头像' })).toBeVisible()
  await expect(dialog.getByRole('img', { name: '王沈翔头像' })).toBeVisible()
  await expect(dialog.getByRole('img', { name: '黄彬琳头像' })).toBeVisible()
  await dialog.getByRole('tab', { name: /^可编辑/ }).click()
  await dialog.getByPlaceholder('搜索在职人员姓名').fill('黄')
  await expect(dialog.getByRole('button', { name: '添加黄彬琳为可编辑人员' })).toBeVisible()
  await page.screenshot({ path: `outputs/data-permissions-${test.info().project.name}.png`, fullPage: true })
  await dialog.getByRole('button', { name: '添加黄彬琳为可编辑人员' }).click()
  await expect(dialog.getByRole('button', { name: '移除黄彬琳的编辑权限' })).toBeVisible()
  await expect(page.getByRole('button', { name: '新增', exact: true })).toBeEnabled()
  await dialog.getByRole('button', { name: '移除黄彬琳的编辑权限' }).click()
  await expect(page.getByRole('button', { name: '新增', exact: true })).toBeDisabled()
  await dialog.getByRole('button', { name: '关闭权限配置' }).click()
  await expect(page.getByRole('button', { name: '权限配置', exact: true })).toBeFocused()
  expect(writes).toEqual([
    { unionId: manager.unionId, permission: 'edit', enabled: true },
    { unionId: manager.unionId, permission: 'edit', enabled: false },
  ])
})

test('directly authorized sales viewer can enter and inspect but cannot edit, paste, fill or manage', async ({ page }) => {
  await setup(page, false)
  const writes: string[] = []
  await page.route('**/api/data/tables/*/records**', (route) => {
    if (route.request().method() === 'GET') return route.fallback()
    writes.push(route.request().method())
    return route.fulfill({ status: 403, json: { error: 'data_table_edit_forbidden' } })
  })
  await expect(page.getByText('只读', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '权限配置', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '新增', exact: true })).toBeDisabled()
  await expect(page.getByRole('button', { name: /^删除 / })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '添加图片' })).toHaveCount(0)
  const cell = page.locator('[data-workspace-cell][data-column="石头规格"]')
  await cell.dblclick()
  await expect(page.getByRole('textbox', { name: '编辑石头规格' })).toHaveCount(0)
  await cell.evaluate((element) => {
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', '10*10')
    element.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }))
  })
  await page.keyboard.press('Enter')
  await expect(page.getByRole('textbox', { name: '编辑石头规格' })).toHaveCount(0)
  expect(writes).toEqual([])
})

test('failed save keeps permissions visible and offers a retry without claiming success', async ({ page }) => {
  await setup(page, true)
  await page.route('**/api/data/tables/*/permissions', (route) => route.request().method() === 'PUT'
    ? route.fulfill({ status: 503, json: { error: 'data_table_permission_save_failed' } }) : route.fallback())
  await page.getByRole('button', { name: '权限配置', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('tab', { name: /^可编辑/ }).click()
  await dialog.getByPlaceholder('搜索在职人员姓名').fill('黄')
  await dialog.getByRole('button', { name: '添加黄彬琳为可编辑人员' }).click()
  await expect(dialog.getByRole('alert')).toContainText('权限保存失败')
  await expect(page.getByRole('button', { name: '新增', exact: true })).toBeDisabled()
  await expect(dialog.getByRole('button', { name: '添加黄彬琳为可编辑人员' })).toBeEnabled()
})

test('supplier roster excludes sales candidates and marks old grants invalid while allowing removal and retry', async ({ page }) => {
  const roster = '供应商花名册'
  await setup(page, true, roster)
  const oldSales = { ...colleague, authorizationBlocked: true }
  let retained = true
  let fail = true
  const writes: unknown[] = []
  await page.route('**/api/data/tables/*/permissions', async route => {
    if (route.request().method() === 'PUT') {
      const body = route.request().postDataJSON()
      writes.push(body)
      if (fail) { fail = false; return route.fulfill({ status: 503, json: { error: 'data_table_permission_save_failed' } }) }
      retained = false
      return route.fulfill({ json: { ok: true } })
    }
    return route.fulfill({ json: { readers: retained ? [oldSales] : [], editors: [], managers: [manager, { ...colleague, authorizationBlocked: true }] } })
  })
  let searchedCategory: string | null = null
  await page.route('**/api/data/permission-people?*', route => {
    searchedCategory = new URL(route.request().url()).searchParams.get('category')
    return route.fulfill({ json: { users: [] } })
  })
  await page.getByRole('button', { name: '权限配置', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '供应商名册 · 权限配置', exact: true })
  await expect(dialog.getByText('业务员，授权已失效', { exact: true })).toBeVisible()
  await expect(dialog.getByText('业务员，本表无权限', { exact: true })).toBeVisible()
  await expect(dialog).toContainText('已有授权不再生效')
  await expect(dialog).toContainText('超级管理员沿用本表授权')
  await expect(dialog).toContainText('模拟业务员时不可查看')
  await expect(dialog).not.toContainText('管理者始终可读所有表')
  await dialog.getByPlaceholder('搜索在职人员姓名').fill('徐')
  await expect(dialog.getByText('没有可添加的匹配人员')).toBeVisible()
  expect(searchedCategory).toBe(roster)
  await expect(dialog.getByRole('button', { name: '添加徐晓昀为可阅读人员' })).toHaveCount(0)
  await page.screenshot({ path: `outputs/supplier-roster-permissions-${test.info().project.name}.png`, fullPage: true })
  const remove = dialog.getByRole('button', { name: '移除徐晓昀的阅读权限' })
  await remove.click()
  await expect(dialog.getByRole('alert')).toContainText('权限保存失败')
  await expect(remove).toBeEnabled()
  await remove.click()
  await expect(remove).toHaveCount(0)
  await expect(dialog.getByText('暂无单独授权人员')).toBeVisible()
  expect(writes).toEqual(Array(2).fill({ unionId: colleague.unionId, permission: 'read', enabled: false }))
})

test('a granted super administrator keeps the roster entry while previewing the follower identity', async ({ page }) => {
  const roster = '供应商花名册'
  await setup(page, true, roster)
  await page.route('**/api/auth/me', route => route.fulfill({ json: { user: {
    unionId: manager.unionId, name: manager.name,
    roles: [{ code: 'super_admin', name: '超级管理员' }, { code: 'sales', name: '业务员' }, { code: 'order_follower', name: '跟单员' }],
    actingRoleCode: 'order_follower',
    permissions: [{ workspace: 'data', actionKey: 'workspace.access', fieldKey: null, effect: 'allow' }],
  } } }))
  await page.route('**/api/data/tables', route => route.fulfill({ json: { tables: [
    { category: roster, idField: '序号', total: 1, pending: 0, permissions: { canRead: true, canEdit: true, canManage: false } },
  ] } }))
  await page.reload()
  await expect(page.locator('[data-workspace-cell][data-column="供应商名称"]')).toHaveText('供应商样本')
  await expect(page.getByRole('button', { name: '新增', exact: true })).toBeEnabled()
  await expect(page.getByRole('button', { name: '权限配置', exact: true })).toHaveCount(0)
  await expect(page.getByText('只读', { exact: true })).toHaveCount(0)
  await page.screenshot({ path: `outputs/supplier-roster-admin-follower-${test.info().project.name}.png`, fullPage: true })
})
