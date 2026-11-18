import { expect, test, type Page } from '@playwright/test'
import ExcelJS from 'exceljs'
import { openWorkspaceFieldFilter } from './workspace-condition-assertions'

const category = '供应商花名册'
const people = [{ unionId: 'on_a', name: '采购甲', avatarUrl: null }, { unionId: 'on_b', name: '采购乙', avatarUrl: null }]
async function setup(page: Page, canEdit = true) {
  const writes: unknown[] = []
  const record = { id: '00000000-0000-4000-8000-000000000001', businessId: '1', category, sourceVersion: 1, syncStatus: 'synced', feishuRecordId: null, lastSyncError: null, values: { 供应商名称: '原供应商', 采购员: 'on_a' }, images: [] }
  await page.route('**/api/auth/me', (route) => route.fulfill({ json: { user: { unionId: 'on_actor', name: '采购甲', roles: [{ code: 'purchaser', name: '采购员' }], permissions: [{ workspace: 'data', actionKey: 'workspace.access', fieldKey: null, effect: 'allow' }] } } }))
  await page.route('**/api/data/tables', (route) => route.fulfill({ json: { tables: [{ category, idField: '序号', total: 1, pending: 0, permissions: { canRead: true, canEdit, canManage: false } }] } }))
  await page.route(/\/api\/data\/tables\/[^/]+\/views(?:\/[^/]+)?(?:\?.*)?$/, (route) => route.fulfill({ json: { views: [] } }))
  await page.route('**/api/data/purchasers', (route) => route.fulfill({ json: { users: people, labels: {} } }))
  await page.route('**/api/data/tables/*/records?*', (route) => route.fulfill({ json: { category, idField: '序号', columns: ['供应商名称', '采购员'], records: [record], filterFields: [], page: 1, pageSize: 200, total: 1, hasMore: false } }))
  await page.route('**/api/data/tables/*/records/' + record.id, async (route) => {
    const body = route.request().postDataJSON()
    writes.push(body)
    record.values = { ...record.values, ...body.fields }
    record.sourceVersion++
    await route.fulfill({ json: { record } })
  })
  await page.goto('/data?table=' + encodeURIComponent(category))
  await expect(page.locator('[data-workspace-cell][data-column="供应商名称"]')).toHaveText('原供应商')
  return writes
}
async function excel(rows: unknown[][]) {
  const workbook = new ExcelJS.Workbook()
  const sheet = workbook.addWorksheet('供应商导入')
  sheet.addRows([['供应商名称', '采购员'], ...rows])
  return { name: '供应商.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(await workbook.xlsx.writeBuffer()) }
}
test('supplier edit action opens name editor and purchaser remains editable with versioned saves', async ({ page }) => {
  const writes = await setup(page)
  await page.getByRole('button', { name: '修改供应商 原供应商' }).click()
  await page.getByRole('textbox', { name: '编辑供应商名称' }).fill('新供应商')
  await page.getByRole('textbox', { name: '编辑供应商名称' }).press('Control+Enter')
  await expect(page.locator('[data-workspace-cell][data-column="供应商名称"]')).toHaveText('新供应商')
  await page.locator('[data-workspace-cell][data-column="采购员"]').click()
  await page.getByRole('button', { name: '编辑采购员', exact: true }).click()
  await page.getByRole('option', { name: /采购乙/ }).click()
  await expect.poll(() => writes.length).toBe(2)
  expect(writes).toEqual([{ fields: { 供应商名称: '新供应商' }, sourceVersion: 1 }, { fields: { 采购员: 'on_b' }, sourceVersion: 2 }])
})
test('template download preview partial success and retry only failed rows', async ({ page }) => {
  await setup(page)
  const batches: Array<Array<{ rowNumber: number; supplierName: string; purchaser: string }>> = []
  await page.route('**/api/data/suppliers/import', async (route) => {
    const rows = route.request().postDataJSON().rows
    batches.push(rows)
    await route.fulfill({ json: { results: rows.map((row: { rowNumber: number; supplierName: string }) => ({ ...row, status: row.rowNumber === 2 ? 'created' : row.rowNumber === 3 ? 'existing' : batches.length === 1 ? 'failed' : 'created', message: row.rowNumber === 4 && batches.length === 1 ? '临时失败，请重试' : '已处理' })) } })
  })
  await page.getByRole('button', { name: 'Excel 导入' }).click()
  const dialog = page.getByRole('dialog', { name: '供应商花名册 · Excel 导入' })
  const download = page.waitForEvent('download')
  await dialog.getByRole('link', { name: '下载 Excel 模板' }).click()
  expect((await download).suggestedFilename()).toBe('供应商花名册导入模板.xlsx')
  await dialog.getByLabel('选择供应商 Excel 文件').setInputFiles(await excel([['新增供应商', '采购甲'], ['原供应商', '采购甲'], ['失败供应商', '采购乙']]))
  await expect(dialog.getByRole('status')).toContainText('共 3 行')
  expect(batches).toHaveLength(0)
  await page.screenshot({ path: 'outputs/supplier-import-preview-' + test.info().project.name + '.png' })
  await dialog.getByRole('button', { name: '确认导入' }).click()
  await expect(dialog.getByRole('status')).toContainText('已新增 1 行，已跳过 1 行，失败 1 行')
  await dialog.getByRole('button', { name: '重试未完成行' }).click()
  await expect(dialog.getByRole('status')).toContainText('已新增 2 行，已跳过 1 行，失败 0 行')
  expect(batches.map((rows) => rows.map((row) => row.rowNumber))).toEqual([[2, 3, 4], [4]])
  await expect(dialog.getByRole('button', { name: '重试未完成行' })).toBeDisabled()
  await dialog.getByRole('button', { name: '关闭', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Excel 导入' })).toBeFocused()
})
test('invalid purchaser and duplicate file names block import with Excel row numbers', async ({ page }) => {
  await setup(page)
  await page.getByRole('button', { name: 'Excel 导入' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('选择供应商 Excel 文件').setInputFiles(await excel([['甲', '未知'], ['甲', '采购甲']]))
  await expect(dialog.getByRole('alert')).toContainText('Excel 第 2 行')
  await expect(dialog.getByRole('alert')).toContainText('在文件中重复')
  await expect(dialog.getByRole('button', { name: '确认导入' })).toBeDisabled()
})
test('network failure retains preview and a retry skips already saved rows', async ({ page }) => {
  await setup(page)
  let attempts = 0
  await page.route('**/api/data/suppliers/import', async (route) => {
    if (++attempts === 1) return route.abort('failed')
    await route.fulfill({ json: { results: [{ rowNumber: 2, supplierName: '甲', status: 'existing', message: '相同记录已存在，已跳过' }] } })
  })
  await page.getByRole('button', { name: 'Excel 导入' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('选择供应商 Excel 文件').setInputFiles(await excel([['甲', '采购甲']]))
  await expect(dialog.getByRole('status')).toContainText('共 1 行')
  await dialog.getByRole('button', { name: '确认导入' }).click()
  await expect(dialog.getByRole('alert')).toContainText('网络连接中断')
  await expect(dialog.getByRole('cell', { name: '甲', exact: true })).toBeVisible()
  await dialog.getByRole('button', { name: '确认导入' }).click()
  await expect(dialog.getByRole('status')).toContainText('已跳过 1 行')
})
test('readers cannot edit or import the supplier roster', async ({ page }) => {
  await setup(page, false)
  await expect(page.getByRole('button', { name: 'Excel 导入' })).toBeDisabled()
  await expect(page.getByRole('button', { name: /^修改供应商 / })).toHaveCount(0)
  await page.locator('[data-workspace-cell][data-column="供应商名称"]').click()
  await expect(page.getByRole('textbox', { name: '编辑供应商名称' })).toHaveCount(0)
})

test('large imports submit ten rows at a time and prevent repeated submit', async ({ page }) => {
  await setup(page)
  const sizes: number[] = []
  let release: () => void = () => undefined
  const gate = new Promise<void>((resolve) => { release = resolve })
  await page.route('**/api/data/suppliers/import', async (route) => {
    const rows = route.request().postDataJSON().rows
    sizes.push(rows.length)
    if (sizes.length === 1) await gate
    await route.fulfill({ json: { results: rows.map((row: { rowNumber: number; supplierName: string }) => ({ ...row, status: 'created', message: '已保存' })) } })
  })
  await page.getByRole('button', { name: 'Excel 导入' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('选择供应商 Excel 文件').setInputFiles(await excel(Array.from({ length: 11 }, (_, i) => ['供应商' + i, '采购甲'])))
  await expect(dialog.getByRole('status')).toContainText('共 11 行')
  await dialog.getByRole('button', { name: '确认导入' }).click()
  await expect.poll(() => sizes).toEqual([10])
  await expect(dialog.getByRole('button', { name: '处理中…' })).toBeDisabled()
  await expect(dialog.getByRole('button', { name: '关闭', exact: true })).toBeDisabled()
  release()
  await expect(dialog.getByRole('status')).toContainText('已新增 11 行')
  expect(sizes).toEqual([10, 1])
})

test('empty purchaser filter clears previous rows while loading and shows the empty result', async ({ page }) => {
  await setup(page)
  let release = () => undefined as void
  const pending = new Promise<void>((resolve) => { release = resolve })
  let filteredRequested = false
  await page.route('**/api/data/tables/*/records?*', async (route) => {
    const filters = new URL(route.request().url()).searchParams.get('columnFilters')
    if (!filters) return route.fallback()
    expect(JSON.parse(filters)).toEqual([{ field: '采购员', values: [], empty: 'empty' }])
    filteredRequested = true
    await pending
    await route.fulfill({ json: { category, idField: '序号', columns: ['供应商名称', '采购员'], records: [], filterFields: [], page: 1, pageSize: 200, total: 0, hasMore: false } })
  })
  const purchaserFilter = await openWorkspaceFieldFilter(page, '采购员')
  await purchaserFilter.row.getByRole('button', { name: '为空', exact: true }).click()
  await purchaserFilter.row.getByRole('button', { name: '应用', exact: true }).click()
  await purchaserFilter.panel.getByRole('button', { name: '应用', exact: true }).last().click()
  await expect.poll(() => filteredRequested).toBe(true)
  try {
    await expect(page.locator('[data-workspace-cell][data-column="供应商名称"]')).toHaveCount(0)
    await expect(page.getByText('正在加载参考表...', { exact: true })).toBeVisible()
  } finally { release() }
  await expect(page.getByText('当前没有符合条件的参考记录。', { exact: true })).toBeVisible()
  await expect(page.getByRole('status').filter({ hasText: '已加载' })).toContainText('已加载 0 / 0 条')
})


test('opening an assigned purchaser outside current role options retains identity without saving', async ({ page }) => {
  const writes = await setup(page)
  await page.route('**/api/data/purchasers', (route) => route.fulfill({ json: { users: [{ unionId: 'on_b', name: '采购乙' }], labels: { on_a: '原采购甲' } } }))
  await page.reload()
  const cell = page.locator('[data-workspace-cell][data-column="采购员"]')
  await expect(cell).toContainText('原采购甲')
  await cell.click()
  await expect(cell.getByRole('button', { name: '编辑采购员', exact: true })).toContainText('原采购甲')
  await cell.getByRole('button', { name: '编辑采购员', exact: true }).click()
  await page.getByRole('textbox', { name: '搜索人员', exact: true }).fill('不存在')
  await page.getByRole('textbox', { name: '搜索', exact: true }).click()
  await expect(cell).toContainText('原采购甲')
  expect(writes).toEqual([])
  await cell.getByRole('button', { name: '编辑采购员', exact: true }).click()
  await page.getByRole('option', { name: '清空采购员', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '清空采购员', exact: true })
  await expect(dialog).toBeVisible()
  await expect(dialog).toContainText('原采购甲')
  expect(writes).toEqual([])
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  await expect(cell).toContainText('原采购甲')
  expect(writes).toEqual([])
  await page.screenshot({ path: test.info().outputPath('retained-purchaser-editor.png') })
})

test('purchaser clearing writes only after explicit confirmation and keeps version checks', async ({ page }) => {
  const writes = await setup(page)
  const cell = page.locator('[data-workspace-cell][data-column="采购员"]')
  await cell.click()
  await cell.getByRole('button', { name: '编辑采购员', exact: true }).click()
  await page.getByRole('option', { name: '清空采购员', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '清空采购员', exact: true })
  await expect(dialog).toContainText('采购甲')
  expect(writes).toEqual([])
  await dialog.getByRole('button', { name: '确认清空采购员', exact: true }).click()
  await expect.poll(() => writes).toEqual([{ fields: { 采购员: '' }, sourceVersion: 1 }])
  await expect(dialog).toHaveCount(0)
  await expect(cell).not.toContainText('采购甲')
})
