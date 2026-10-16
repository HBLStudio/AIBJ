import { expect, test } from '@playwright/test'
import { mockEmptyQuoteComments } from './mockComments'

test.beforeEach(async ({ page }) => {
  await mockEmptyQuoteComments(page)
  await page.route('**/api/workflow/next**', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ recordId: null }) })
  })
})

const userPayload = {
  user: {
    unionId: 'e2e-sales-union',
    name: '测试业务员',
    enName: null,
    email: 'sales@example.com',
    avatarUrl: null,
    roles: [{ code: 'sales', name: '业务员' }],
  },
}

const calculation = {
  ruleVersion: 'metal-value-v2' as const,
  breakdown: {
    银值: 0, 金值: 0, 倒模费: 0, 石头成本: 0, 执抛费: 0, 链条电镀费: 0, 倒模电镀费: 0,
    镶工费: 0, 焊接费: 0, 其他费: 0, 胚底费: 0, 版费: 0, 半成品工费: 0, 链条: 0,
    配件: 0, 石位链工费: 0, 利润: 0, 珍珠费: 0,
  },
  subtotal: 0,
  multiplier: 1,
  result: 0,
  inputs: { material: '10K', fields: { 材质: '10K', 款式: '套链-项链' }, rows: [] },
}

const columns = ['配件SKU', '现货标识', '金属材质', '单位重量(g)', '配件规格(mm)', '单位', '单位工费(CNY)', '颜色', '配件ID', '图片']

function accessoryRecords() {
  return Array.from({ length: 16 }, (_, index) => ({
    businessId: `PJ-10K-${String(index + 1).padStart(4, '0')}`,
    fields: [
      { label: '配件SKU', value: index === 3 ? '(SQ5MXZ) 弹簧扣 + (CT002) 字印片' : `弹簧扣 ${index + 1}` },
      { label: '现货标识', value: index % 3 === 0 ? '#' : '' },
      { label: '金属材质', value: index % 2 === 0 ? '10K' : '14K' },
      { label: '单位重量(g)', value: String((index + 1) * 0.1) },
      { label: '配件规格(mm)', value: '8.1*3.3*2.3mm' },
      { label: '单位', value: 'pcs' },
      { label: '单位工费(CNY)', value: String(index) },
      { label: '颜色', value: '黄' },
      { label: '配件ID', value: `PJ-10K-${String(index + 1).padStart(4, '0')}` },
    ],
    images: [{ label: '图片', url: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', name: 'acc.png' }],
  }))
}

test('keeps accessory picker checkbox and 序号 frozen without overlapping other columns', async ({ page }) => {
  const quotePayload = {
    feishuRecordId: 'e2e-quote-001',
    localId: 'e2e-local-001',
    item: 'E2E 测试套链',
    style: '套链-项链',
    customer: '测试客户',
    material: '10K',
    amount: '¥0.00',
    status: '业务确认',
    image: null,
    images: [],
    submittedAt: '2026-09-01T09:00:00.000Z',
    description: '参考表选择器冻结列',
    salesperson: '测试业务员',
    salespersonUnionId: 'e2e-sales-union',
    recognitionStatus: '识别成功',
    recognitionStartedAt: '2026-09-01T08:59:00.000Z',
    recognitionCompletedAt: '2026-09-01T09:00:00.000Z',
    recognitionResult: null,
    recognitionDetails: [],
    canEdit: true,
    calculation,
  }
  const accessoryRow = {
    id: 'e2e-accessory-row',
    groupKey: '配件明细',
    sourceType: 'reference',
    auxiliaryInfo: '配件SKU：旧弹簧扣',
    unitPrice: '',
    quantity: '1',
    subtotal: '0',
    note: '',
    fieldValues: { unitWeight: '0.12', unit: '套', quantity: '1' },
  }
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(userPayload) }))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes/e2e-local-001', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quotePayload) }))
  await page.route('**/api/quotes/e2e-quote-001/detail-rows', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ initialized: true, rows: [accessoryRow] }) }))
  await page.route('**/api/quotes/e2e-quote-001/pricing-inputs**', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
    semiFinishedWeight: '', silverPrice: '', silverPriceSource: 'auto', goldPrice: '', quoteQuantity: '', links: [], activeSilverPrice: null,
    calculation, canEdit: true, canEditLinks: false, canEditGoldPrice: false, showLinks: false, showSemiFinishedWeight: true, showSilverPrice: false,
    showGoldPrice: true, canManageSilverPrice: false,
  }) }))
  await page.route('**/api/quotes/e2e-quote-001/operation-records', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ records: [] }) }))
  await page.route('**/api/quotes/e2e-quote-001/references/**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        category: '配件表',
        records: accessoryRecords(),
        page: 1,
        pageSize: 30,
        total: 16,
        columns,
        availableColumns: columns,
        filterFields: columns.map((label) => ({ label, type: label === '图片' ? 'image' : 'text', options: [] })),
        hiddenColumns: [],
      }),
    })
  })

  await page.goto('/quotes/e2e-local-001')
  await expect(page.getByRole('heading', { name: '产品信息' })).toBeVisible()
  const accessoryGroup = page.locator(`[id="quote-detail-group-${encodeURIComponent('配件明细')}"]`)
  await accessoryGroup.getByRole('button', { name: '从参考表添加配件明细' }).click()
  const picker = page.getByRole('dialog', { name: '添加配件明细' })
  await expect(picker).toBeVisible()

  const indexHeader = picker.getByRole('columnheader', { name: '序号' })
  const checkbox = picker.getByRole('checkbox', { name: '全选当前页参考记录' })
  await expect(indexHeader).toBeVisible()
  await expect(checkbox).toBeVisible()
  const headerBox = await indexHeader.boundingBox()
  expect(headerBox).toBeTruthy()
  expect(headerBox!.height).toBeLessThan(48)
  expect(headerBox!.width).toBeGreaterThanOrEqual(52)

  const checkboxCell = picker.locator('thead th').first()
  const indexCell = picker.locator('thead th').nth(1)
  const checkboxBox = await checkboxCell.boundingBox()
  const indexBox = await indexCell.boundingBox()
  expect(checkboxBox).toBeTruthy()
  expect(indexBox).toBeTruthy()
  expect(indexBox!.x).toBeGreaterThanOrEqual(checkboxBox!.x + checkboxBox!.width - 1)
  expect(Math.abs(indexBox!.x - (checkboxBox!.x + checkboxBox!.width))).toBeLessThan(2)

  const scroller = picker.locator('[data-reference-picker-scroll]')
  await expect.poll(() => scroller.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeGreaterThan(80)
  await expect.poll(() => scroller.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeGreaterThan(40)

  await scroller.evaluate((el) => { el.scrollTop = 180 })
  await expect(indexHeader).toBeVisible()
  const headerAfterV = await indexHeader.boundingBox()
  const scrollerBox = await scroller.boundingBox()
  expect(headerAfterV).toBeTruthy()
  expect(scrollerBox).toBeTruthy()
  expect(Math.abs(headerAfterV!.y - scrollerBox!.y)).toBeLessThan(2)

  const skuHeader = picker.getByRole('columnheader', { name: '配件SKU' })
  const skuBefore = await skuHeader.boundingBox()
  await scroller.evaluate((el) => { el.scrollLeft = Math.min(el.scrollWidth - el.clientWidth, 280) })
  const skuAfter = await skuHeader.boundingBox()
  const indexAfter = await indexHeader.boundingBox()
  const checkboxAfter = await checkboxCell.boundingBox()
  expect(skuBefore).toBeTruthy()
  expect(skuAfter).toBeTruthy()
  expect(indexAfter).toBeTruthy()
  expect(checkboxAfter).toBeTruthy()
  expect(skuAfter!.x).toBeLessThan(skuBefore!.x - 40)
  expect(Math.abs(indexAfter!.x - indexBox!.x)).toBeLessThan(2)
  expect(Math.abs(checkboxAfter!.x - checkboxBox!.x)).toBeLessThan(2)
  expect(indexAfter!.x).toBeGreaterThanOrEqual(scrollerBox!.x - 1)
  expect(checkboxAfter!.x).toBeGreaterThanOrEqual(scrollerBox!.x - 1)
  await expect(indexHeader).toHaveText('序号')

  const fourthIndex = picker.getByRole('row', { name: /选择PJ-10K-0004/ }).locator('td').nth(1)
  await expect(fourthIndex).toHaveText('4')
  const fourthBox = await fourthIndex.boundingBox()
  expect(fourthBox).toBeTruthy()
  expect(fourthBox!.width).toBeGreaterThanOrEqual(52)
  expect(Math.abs(fourthBox!.x - indexAfter!.x)).toBeLessThan(2)
  await expect(picker.getByText('重置', { exact: true })).toHaveCount(0)
})
