import { expect, test } from '@playwright/test'

test('stone dimensions display numbers and empty invalid parts while staying read-only', async ({ page }) => {
  const dimensions = ['石头规格长', '石头规格宽', '石头规格高']
  await page.route('**/api/auth/me', (route) => route.fulfill({ json: { user: {
    unionId: 'stone-dimensions-user', name: '规格测试', roles: [{ code: 'super_admin', name: '超级管理员' }],
    permissions: [{ workspace: 'data', actionKey: 'workspace.access', fieldKey: null, effect: 'allow' }],
  } } }))
  await page.route('**/api/data/tables', (route) => route.fulfill({ json: { tables: [{ category: '石头表', idField: '石头ID', total: 2, pending: 0, permissions: { canRead: true, canEdit: true, canManage: false } }] } }))
  await page.route('**/api/data/tables/*/views**', (route) => route.fulfill({ json: { views: [] } }))
  await page.route('**/api/data/tables/*/records?*', (route) => route.fulfill({ json: {
    category: '石头表', idField: '石头ID',
    records: [
      { id: 'stone-1', category: '石头表', businessId: 'ST-00001', sourceVersion: 1, syncStatus: 'synced', lastSyncError: null, feishuRecordId: null, images: [], values: { 石头ID: 'ST-00001', 石头规格: '1.125*3', 石头规格长: '1.125', 石头规格宽: '3', 石头规格高: '' } },
      { id: 'stone-2', category: '石头表', businessId: 'ST-00002', sourceVersion: 1, syncStatus: 'synced', lastSyncError: null, feishuRecordId: null, images: [], values: { 石头ID: 'ST-00002', 石头规格: '1*abc*3', 石头规格长: '1', 石头规格宽: '', 石头规格高: '3' } },
    ],
    columns: ['石头ID', '石头规格', ...dimensions], filterFields: dimensions.map((label) => ({ label, type: 'number', options: [] })), page: 1, pageSize: 200, total: 2, hasMore: false,
  } }))
  await page.goto('/data?table=' + encodeURIComponent('石头表'))
  const cell = (row: string, column: string) => page.locator(`[data-record-id="${row}"][data-column="${column}"]`)
  await expect(cell('stone-1', '石头规格长')).toHaveText('1.125')
  await expect(cell('stone-1', '石头规格宽')).toHaveText('3')
  await expect(cell('stone-1', '石头规格高')).toHaveText('')
  await expect(cell('stone-2', '石头规格宽')).toHaveText('')
  await expect(cell('stone-2', '石头规格高')).toHaveText('3')
  for (const dimension of dimensions) {
    await expect(page.getByRole('button', { name: `筛选${dimension}`, exact: true })).toBeVisible()
    await cell('stone-1', dimension).dblclick()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('textbox', { name: `编辑${dimension}`, exact: true })).toHaveCount(0)
  }
  await cell('stone-1', '石头规格').dblclick()
  await expect(page.getByRole('textbox', { name: '编辑石头规格', exact: true })).toHaveValue('1.125*3')
  await page.keyboard.press('Escape')
  await page.screenshot({ path: `outputs/stone-dimensions-${test.info().project.name}.png`, fullPage: true })
})
