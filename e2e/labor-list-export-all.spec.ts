import { expect, test, type Page, type Route } from '@playwright/test'
import { openWorkspaceFieldFilter, selectWorkspaceFilterOption } from './workspace-condition-assertions'
import { openWorkspaceOperationMenu } from './workspace-operation-menu'

const exportPath = '/api/labor-fee-confirmations/list-export-all'
const fileName = '工费审核全部_20261111.xlsx'
const searchPlaceholder = '搜索 SKU 或单号'
const records = Array.from({ length: 21 }, (_, index) => ({
  id: `export-labor-${index + 1}`,
  feishuRecordId: `recvExportLabor${index + 1}`,
  productionRecordId: null,
  sku: `EXPORT-SKU-${index + 1}`,
  quantity: '0',
  supplierName: '测试供应商',
  laborType: '原始工费',
  laborStatus: ['报价处理', '老板审核', '审核通过'][index % 3],
  quoter: { unionId: 'export-quoter', name: '测试报价员' },
  finalAmount: 0,
  purchaseCost: null,
  plateFee: 0,
  finalPlateFee: null,
  syncStatus: 'synced',
  updatedAt: '2026-11-11T03:23:36Z',
}))

async function setup(page: Page, role = 'workspace_reader') {
  const listUrls: URL[] = []
  await page.route('**/api/auth/me', route => route.fulfill({ json: { user: {
    unionId: 'export-reader', name: '测试用户', enName: null, email: null, avatarUrl: null,
    roles: [{ code: role, name: role === 'workspace_reader' ? '仅阅读' : '测试身份' }],
    workspaceScopes: { read: role === 'workspace_reader' ? ['labor'] : [], edit: [] },
  } } }))
  await page.route('**/api/labor-fee-confirmations?**', route => {
    const url = new URL(route.request().url())
    listUrls.push(url)
    const pageNumber = Number(url.searchParams.get('page') || 1)
    const pageSize = Number(url.searchParams.get('pageSize') || 10)
    return route.fulfill({ json: {
      records: records.slice((pageNumber - 1) * pageSize, pageNumber * pageSize),
      total: records.length,
      summary: { total: records.length, byStatus: { 报价处理: 7, 老板审核: 7, 审核通过: 7 } },
    } })
  })
  await page.goto('/labor-fee')
  await expect(page.getByText('EXPORT-SKU-1', { exact: true })).toBeVisible({ timeout: 15_000 })
  return listUrls
}

function fulfillDownload(route: Route) {
  return route.fulfill({
    status: 200,
    contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    headers: { 'content-disposition': `attachment; filename="labor-list.xlsx"; filename*=UTF-8''${encodeURIComponent(fileName)}` },
    body: Buffer.from('mock-workbook'),
  })
}

function allButton(page: Page) {
  return page.getByRole('menu', { name: '导出', exact: true }).getByRole('menuitem', { name: '导出全部可查的审核通过工费（不含图片）', exact: true })
}

test('reader downloads approved labor with or without a selection', async ({ page }, info) => {
  const allRequests: Array<{ method: string; url: string; body: unknown; contentType: string | undefined }> = []
  await page.route(`**${exportPath}`, route => {
    const request = route.request()
    allRequests.push({ method: request.method(), url: request.url(), body: request.postDataJSON(), contentType: request.headers()['content-type'] })
    return fulfillDownload(route)
  })
  await setup(page)
  await openWorkspaceOperationMenu(page, '导出')
  const button = allButton(page)
  await expect(button).toBeVisible()
  await expect(button).toBeEnabled()
  const bounds = await button.boundingBox()
  expect(bounds).toBeTruthy()
  expect(bounds!.x).toBeGreaterThanOrEqual(0)
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(page.viewportSize()!.width)
  await page.screenshot({ path: info.outputPath('export-all-entry.png') })
  const download = page.waitForEvent('download')
  await button.click()
  expect((await download).suggestedFilename()).toBe(fileName)
  expect(allRequests).toEqual([{ method: 'POST', url: new URL(exportPath, page.url()).href, body: {}, contentType: 'application/json' }])
  await expect(page.locator('tbody input[type="checkbox"]:checked')).toHaveCount(0)
  const feedback = page.getByRole('status').filter({ hasText: '审核通过工费无图导出完成' })
  await expect(feedback).toContainText('Excel 文件已生成并开始下载。')
  await expect(feedback).not.toContainText('业务数据已保存')

  const checkbox = page.getByRole('checkbox', { name: '选择工费记录 recvExportLabor1', exact: true })
  await checkbox.check()
  await openWorkspaceOperationMenu(page, '导出')
  const allDownload = page.waitForEvent('download')
  await button.click()
  await allDownload
  await expect(checkbox).toBeChecked()
  await expect(page.getByText('已选择 1 条', { exact: true })).toBeVisible()
  expect(allRequests).toHaveLength(2)
  await expect(checkbox).toBeChecked()
})

test('all export on another page ignores search, status, column filters and hidden product images', async ({ page }) => {
  const requests: Array<{ url: string; body: unknown }> = []
  await page.route(`**${exportPath}`, route => {
    requests.push({ url: route.request().url(), body: route.request().postDataJSON() })
    return fulfillDownload(route)
  })
  const listUrls = await setup(page)
  await page.getByRole('button', { name: '字段配置', exact: true }).click()
  const fields = page.getByRole('dialog', { name: '字段配置', exact: true })
  await fields.getByRole('button', { name: '隐藏产品图', exact: true }).click()
  await page.getByRole('button', { name: '字段配置', exact: true }).click()
  await expect(page.locator('th[data-workspace-column="image"]')).toHaveCount(0)
  await page.getByPlaceholder(searchPlaceholder).fill('EXPORT')
  await expect.poll(() => listUrls.some(url => url.searchParams.get('query') === 'EXPORT')).toBe(true)
  await page.getByRole('button', { name: /^工费已通过/ }).click()
  await expect.poll(() => listUrls.some(url => url.searchParams.get('status') === '审核通过')).toBe(true)
  await expect(page.locator('[aria-busy="false"]').filter({ has: page.locator('[data-workspace-table-scroll]') })).toBeVisible()
  const opened = await openWorkspaceFieldFilter(page, '工费类型')
  await opened.row.getByRole('button', { name: '候选值', exact: true }).click()
  await selectWorkspaceFilterOption(page, '原始工费')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await expect(opened.panel).toBeHidden()
  await expect.poll(() => listUrls.some(url => url.searchParams.get('columnFilters')?.includes('laborType'))).toBe(true)
  await page.getByRole('button', { name: '下一页', exact: true }).click()
  await expect(page.getByText('EXPORT-SKU-11', { exact: true })).toBeVisible()
  const currentList = listUrls.at(-1)!
  expect(currentList.searchParams.get('page')).toBe('2')
  expect(currentList.searchParams.get('query')).toBe('EXPORT')
  expect(currentList.searchParams.get('status')).toBe('审核通过')
  expect(currentList.searchParams.get('columnFilters')).toContain('laborType')
  await openWorkspaceOperationMenu(page, '导出')
  const download = page.waitForEvent('download')
  await allButton(page).click()
  await download
  expect(requests).toEqual([{ url: new URL(exportPath, page.url()).href, body: {} }])
  await expect(page.getByText('EXPORT-SKU-11', { exact: true })).toBeVisible()
  await expect(page.locator('tbody input[type="checkbox"]:checked')).toHaveCount(0)
})

for (const role of ['quoter', 'boss', 'design_dev']) {
  test(`all export is hidden from non-reader ${role}`, async ({ page }) => {
    const requests: string[] = []
    await page.route(`**${exportPath}`, route => {
      requests.push(route.request().url())
      return fulfillDownload(route)
    })
    await setup(page, role)
    await openWorkspaceOperationMenu(page, '导出')
    await expect(allButton(page)).toHaveCount(0)
    expect(requests).toEqual([])
  })
}

test('busy export rejects repeated clicks and releases the button after download', async ({ page }) => {
  let calls = 0
  let release!: () => void
  const hold = new Promise<void>(resolve => { release = resolve })
  await page.route(`**${exportPath}`, async route => {
    calls += 1
    await hold
    await fulfillDownload(route)
  })
  await setup(page)
  await openWorkspaceOperationMenu(page, '导出')
  const button = allButton(page)
  await expect(button).toBeVisible()
  await button.evaluate(element => {
    for (let index = 0; index < 4; index += 1) element.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
  const exportMenu = await openWorkspaceOperationMenu(page, '导出')
  const busy = exportMenu.getByRole('menuitem', { name: '正在导出全部已通过工费…', exact: true })
  await expect(busy).toBeDisabled()
  await expect.poll(() => calls).toBe(1)
  await busy.evaluate(element => element.dispatchEvent(new MouseEvent('click', { bubbles: true })))
  const download = page.waitForEvent('download')
  release()
  await download
  await expect(button).toBeEnabled()
  expect(calls).toBe(1)
})

test('failed export gives a Chinese error, preserves selection and allows an explicit retry', async ({ page }, info) => {
  let calls = 0
  const downloads: string[] = []
  page.on('download', download => downloads.push(download.suggestedFilename()))
  await page.route(`**${exportPath}`, route => {
    calls += 1
    if (calls === 1) return route.fulfill({ status: 502, json: { error: 'labor_list_export_image_unavailable', requestId: 'export-image-test' } })
    return fulfillDownload(route)
  })
  await setup(page)
  const checkbox = page.getByRole('checkbox', { name: '选择工费记录 recvExportLabor1', exact: true })
  await checkbox.check()
  await openWorkspaceOperationMenu(page, '导出')
  await allButton(page).click()
  const failure = page.getByRole('alert').filter({ hasText: '导出全部可查的审核通过工费（不含图片）' })
  await expect(failure).toContainText('图片')
  await expect(failure).toContainText('导出已取消')
  await expect(failure).not.toContainText('labor_list_export_image_unavailable')
  await openWorkspaceOperationMenu(page, '导出')
  await expect(allButton(page)).toBeEnabled()
  await expect(checkbox).toBeChecked()
  expect(calls).toBe(1)
  expect(downloads).toEqual([])
  await page.screenshot({ path: info.outputPath('export-all-failure.png') })
  const download = page.waitForEvent('download')
  await allButton(page).click()
  expect((await download).suggestedFilename()).toBe(fileName)
  await openWorkspaceOperationMenu(page, '导出')
  await expect(allButton(page)).toBeEnabled()
  await expect(checkbox).toBeChecked()
  expect(calls).toBe(2)
})
