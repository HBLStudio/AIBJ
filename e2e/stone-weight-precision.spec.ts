import { expect, test } from '@playwright/test'
import { calculateQuoteCost } from '../shared/quote-calculation'
import { normalizeStoredDetailRows } from '../api/src/quote-detail-parsing'
import type { DetailRow } from '../web/src/quote-detail-model'
import { mockEmptyQuoteComments } from './mockComments'

test('data workspace retains small stone weights when editing, saving and refreshing', async ({ page }) => {
  let writes = 0
  const columns = ['石头ID', '石头规格', '单价(CNY)', '石头重量(ct)']
  const records = ['0.003', '0.004', '0.005', '0.003125'].map((weight, index) => ({
    id: `stone-${index}`, category: '石头表', businessId: `ST-${index}`,
    sourceVersion: 1, syncStatus: 'synced', lastSyncError: null, feishuRecordId: null, images: [],
    values: { 石头ID: `ST-${index}`, 石头规格: '0.8', '单价(CNY)': '13', '石头重量(ct)': weight },
  }))
  await page.route('**/api/auth/me', (route) => route.fulfill({ json: { user: {
    unionId: 'stone-precision-admin', name: '精度测试', roles: [{ code: 'super_admin', name: '超级管理员' }],
    permissions: [{ workspace: 'data', actionKey: 'workspace.access', fieldKey: null, effect: 'allow' }],
  } } }))
  await page.route('**/api/data/tables', (route) => route.fulfill({ json: { tables: [{
    category: '石头表', idField: '石头ID', total: records.length, pending: 0,
    permissions: { canRead: true, canEdit: true, canManage: false },
  }] } }))
  await page.route('**/api/data/tables/*/views**', (route) => route.fulfill({ json: { views: [] } }))
  await page.route('**/api/data/tables/*/records?*', (route) => route.fulfill({ json: {
    category: '石头表', idField: '石头ID', records, columns, filterFields: [],
    page: 1, pageSize: 200, total: records.length, hasMore: false,
  } }))
  await page.route('**/api/data/tables/*/records/stone-0', async (route) => {
    expect(route.request().method()).toBe('PUT')
    Object.assign(records[0].values, route.request().postDataJSON().fields)
    records[0].sourceVersion += 1
    writes += 1
    await route.fulfill({ json: { record: records[0] } })
  })
  const cell = (index: number) => page.locator(`[data-record-id="stone-${index}"][data-column="石头重量(ct)"]`)
  await page.goto('/data?table=' + encodeURIComponent('石头表'))
  for (const [index, weight] of ['0.003', '0.004', '0.005', '0.003125'].entries()) {
    await expect(cell(index)).toHaveText(weight)
  }
  await cell(0).dblclick()
  const editor = page.getByRole('textbox', { name: '编辑石头重量(ct)', exact: true })
  await expect(editor).toHaveValue('0.003')
  await page.keyboard.press('Escape')
  await expect(cell(0)).toHaveText('0.003')
  expect(writes).toBe(0)
  await cell(0).dblclick()
  await editor.fill('0.004125')
  await page.keyboard.press('Enter')
  await expect.poll(() => writes).toBe(1)
  await expect(cell(0)).toHaveText('0.004125')
  await page.reload()
  await expect(cell(0)).toHaveText('0.004125')
  expect(writes).toBe(1)
  await page.screenshot({ path: `test-results/stone-weight-data-${test.info().project.name}.png`, fullPage: true })
})

test('quote uses precise stone weights when loading, reselecting, saving and reopening', async ({ page }) => {
  let rows: DetailRow[] = [{
    id: 'stone-small', groupKey: '石头明细', sourceType: 'reference',
    referenceBusinessId: 'ST-00629', referenceCategory: '石头表',
    auxiliaryInfo: '石头材质：莫桑；石头形状：圆形尖底；石头规格：0.8mm',
    unitPrice: '13', quantity: '35', subtotal: '', note: '保留原备注',
    fieldValues: { unitPrice: '13', quantity: '35' },
    referenceSnapshot: { fields: { 石头材质: ['莫桑'], '石头重量(ct)': 0.003, '单价(CNY)': 13, 损耗: 1.32 } },
  }]
  let writes = 0
  const fields = { 材质: 'S925', 款式: '戒指' }
  const calculation = () => calculateQuoteCost('S925', fields, rows)
  await mockEmptyQuoteComments(page)
  await page.route('**/api/auth/me', (route) => route.fulfill({ json: { user: {
    unionId: 'precision-quoter', name: '测试报价员', roles: [{ code: 'quoter', name: '报价员' }],
  } } }))
  await page.route('**/api/quotes/events', (route) => route.fulfill({ contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/workflow/next**', (route) => route.fulfill({ json: { recordId: null } }))
  await page.route('**/api/quotes/e2e-weight-precision', (route) => route.fulfill({ json: {
    feishuRecordId: 'e2e-weight-precision', localId: 'e2e-weight-precision', item: '石头重量精度回归',
    material: 'S925', style: '戒指', customer: '测试客户', status: '报价审核',
    amount: '', image: null, images: [], submittedAt: '', description: '莫桑石戒指',
    salesperson: '测试业务员', salespersonUnionId: 'precision-sales',
    quoter: '测试报价员', quoterUnionId: 'precision-quoter',
    recognitionResult: null, recognitionDetails: [], canEdit: true, calculation: calculation(),
  } }))
  await page.route('**/api/quotes/e2e-weight-precision/operation-records**', (route) => route.fulfill({ json: { records: [] } }))
  await page.route('**/api/quotes/e2e-weight-precision/detail-rows', async (route) => {
    if (route.request().method() === 'PUT') {
      rows = normalizeStoredDetailRows(route.request().postDataJSON().rows)
      writes += 1
    }
    await route.fulfill({ json: { initialized: true, rows, calculation: calculation() } })
  })
  await page.route('**/api/quotes/e2e-weight-precision/pricing-inputs**', (route) => route.fulfill({ json: {
    semiFinishedWeight: '', silverPrice: '', silverPriceSource: 'auto', goldPrice: '', quoteQuantity: '', links: [], activeSilverPrice: null,
    calculation: calculation(), canEdit: true, canEditGoldPrice: false, canEditLinks: true,
    showLinks: true, showSemiFinishedWeight: false, showSilverPrice: true, showGoldPrice: false, canManageSilverPrice: false,
  } }))
  const references = ['0.005', '0.003125'].map((weight) => ({
    businessId: `ST-${weight}`, images: [], fields: [
      { label: '石头材质', value: '莫桑' }, { label: '石头形状', value: '圆形尖底' },
      { label: '石头规格', value: '0.8mm' }, { label: '单价(CNY)', value: '13' },
      { label: '石头重量(ct)', value: weight }, { label: '损耗', value: '1.32' },
    ],
  }))
  const columns = references[0].fields.map((field) => field.label)
  await page.route('**/api/quotes/e2e-weight-precision/references/**', (route) => route.fulfill({ json: {
    category: '石头表', records: references, page: 1, pageSize: 30, total: 2,
    columns, availableColumns: columns, filterFields: [], hiddenColumns: [],
  } }))
  await page.goto('/quotes/e2e-weight-precision')
  const open = async () => {
    await expect(page.getByRole('heading', { name: '产品信息' })).toBeVisible()
    await page.getByRole('button', { name: /石头成本/ }).click()
  }
  const dialog = page.getByRole('dialog', { name: '石头明细', exact: true })
  const subtotal = dialog.getByRole('spinbutton', { name: '第1行小计', exact: true })
  await open()
  await expect(dialog.getByRole('cell', { name: '0.003', exact: true })).toBeVisible()
  await expect(subtotal).toHaveValue('1.8')
  expect(writes).toBe(0)
  for (const [weight, expected] of [['0.005', '3'], ['0.003125', '1.88']]) {
    await dialog.getByRole('button', { name: '修改第1行明细' }).click()
    const picker = page.getByRole('dialog', { name: '替换石头明细' })
    await expect(picker.getByRole('cell', { name: weight, exact: true })).toBeVisible()
    await picker.getByRole('row', { name: `选择ST-${weight}`, exact: true }).click()
    await expect(dialog.getByRole('cell', { name: weight, exact: true })).toBeVisible()
    await expect(subtotal).toHaveValue(expected)
    await expect(dialog.getByRole('spinbutton', { name: '第1行数量', exact: true })).toHaveValue('35')
    await dialog.getByRole('button', { name: '应用修改', exact: true }).click()
    await page.keyboard.press('Control+s')
    await expect.poll(() => rows[0].fieldValues?.stoneWeight).toBe(weight)
    expect(rows[0].note).toBe('保留原备注')
    expect(rows[0].quantity).toBe('35')
    await expect(page.getByText('报价保存成功', { exact: true })).toBeVisible()
    await page.reload()
    await open()
    await expect(dialog.getByRole('cell', { name: weight, exact: true })).toBeVisible()
    await expect(subtotal).toHaveValue(expected)
  }
  expect(writes).toBe(2)
  await page.screenshot({ path: `test-results/stone-weight-quote-${test.info().project.name}.png`, fullPage: true })
})
