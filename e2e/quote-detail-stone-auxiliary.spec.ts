import { expect, test } from '@playwright/test'
import { mockEmptyQuoteComments } from './mockComments'

test.beforeEach(async ({ page }) => {
  await mockEmptyQuoteComments(page)
})

const quoterUser = {
  user: {
    unionId: 'e2e-quoter-union',
    name: '测试报价员',
    enName: null,
    email: 'quoter@example.com',
    avatarUrl: null,
    roles: [{ code: 'quoter', name: '报价员' }],
  },
}

const calculation = {
  ruleVersion: 'metal-value-v2' as const,
  breakdown: {
    银值: 0, 金值: 0, 倒模费: 0, 石头成本: 0.05, 执抛费: 0, 链条电镀费: 0, 倒模电镀费: 0,
    镶工费: 0, 焊接费: 0, 其他费: 0, 胚底费: 0, 版费: 0, 半成品工费: 0, 链条: 0,
    配件: 0, 石位链工费: 0, 利润: 0, 珍珠费: 0,
  },
  subtotal: 0.05,
  multiplier: 1,
  result: 0.05,
  inputs: { material: 'S925', fields: { 材质: 'S925', 款式: '戒指' }, rows: [] },
}

const quotePayload = {
  feishuRecordId: 'e2e-quote-001',
  localId: 'e2e-local-001',
  item: 'E2E 锆石戒指',
  style: '戒指',
  customer: '测试客户',
  material: 'S925',
  amount: '¥0.05',
  status: '报价审核',
  image: null,
  images: [],
  submittedAt: '2026-09-01T09:00:00.000Z',
  description: '石头辅助信息回归',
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

const stoneRows = {
  initialized: true,
  rows: [{
    id: 'e2e-zircon-row',
    groupKey: '石头明细',
    sourceType: 'reference',
    referenceBusinessId: 'ST-00001',
    referenceCategory: '石头表',
    auxiliaryInfo: '石头材质：锆石；石头形状：长方倒角车平；规格：1.5*3mm；石头等级：5A；颜色：白色',
    unitPrice: '0.05',
    quantity: '1',
    subtotal: '50',
    note: '',
    fieldValues: { unitPrice: '0.05', subtotal: '50' },
    referenceSnapshot: {
      sourceVersion: 83,
      fields: {
        石头材质: ['锆石'],
        石头形状: ['长方倒角车平'],
        规格: '1.5*3',
        石头等级: ['5A'],
        颜色: ['白色'],
        '单价(CNY)': 0.05,
        '石头重量(ct)': null,
      },
    },
  }],
}

test('报价数字保留错误原文，不改写试算，更正后可保存和重开', async ({ page }) => {
  const initial = { ...stoneRows.rows[0], sourceType: 'custom', unitPrice: '55', subtotal: '', fieldValues: { unitPrice: '55', quantity: '1', subtotal: '' }, referenceBusinessId: undefined, referenceSnapshot: undefined }
  let rows = [initial]
  const writes: string[] = []
  await page.route('**/api/auth/me', route => route.fulfill({ json: quoterUser }))
  await page.route('**/api/quotes/events', route => route.fulfill({ contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes/e2e-local-001', route => route.fulfill({ json: quotePayload }))
  await page.route('**/api/quotes/e2e-quote-001/detail-rows', route => {
    if (route.request().method() === 'PUT') {
      rows = route.request().postDataJSON().rows
      writes.push(rows[0].unitPrice)
    }
    return route.fulfill({ json: { initialized: true, rows } })
  })
  await page.route('**/api/quotes/e2e-quote-001/pricing-inputs**', route => route.fulfill({ json: {
    semiFinishedWeight: '', silverPrice: '', silverPriceSource: 'auto', goldPrice: '', quoteQuantity: '', links: [], activeSilverPrice: null,
    calculation, canEdit: true, canEditLinks: true, canEditGoldPrice: false, showLinks: true, showSemiFinishedWeight: false, showSilverPrice: true,
    showGoldPrice: false, canManageSilverPrice: false,
  } }))
  await page.route('**/api/quotes/e2e-quote-001/operation-records', route => route.fulfill({ json: { records: [] } }))
  await page.goto('/quotes/e2e-local-001')
  const stone = page.getByRole('button', { name: /石头成本/ })
  await stone.click()
  const dialog = page.getByRole('dialog', { name: '石头明细' })
  const price = dialog.getByRole('spinbutton', { name: '第1行单价', exact: true })
  const subtotal = dialog.getByRole('spinbutton', { name: '第1行小计', exact: true })
  const apply = dialog.getByRole('button', { name: '应用修改', exact: true })
  await expect(subtotal).toHaveValue('55')
  for (const amount of ['-2.5', '1e2', '1.2.3']) {
    await price.fill(amount)
    await expect(price).toHaveValue(amount)
    await expect(subtotal).toHaveValue('55')
    await expect(dialog.getByRole('alert')).toContainText('无效数字')
    await expect(apply).toBeDisabled()
  }
  await price.clear()
  await price.pressSequentially('1e2')
  await expect(price).toHaveValue('1e2')
  await expect(apply).toBeDisabled()
  await price.fill('0')
  await expect(subtotal).toHaveValue('0')
  await price.fill('2.5')
  await subtotal.fill('-8')
  await expect(apply).toBeDisabled()
  await dialog.getByRole('button', { name: '恢复自动' }).click()
  await expect(subtotal).toHaveValue('2.5')
  expect(writes).toEqual([])
  await apply.click()
  await page.keyboard.press('Control+s')
  await expect.poll(() => writes).toEqual(['2.5'])
  expect(rows[0].fieldValues.unitPrice).toBe('2.5')
  expect(rows[0]).not.toHaveProperty('invalidNumbers')
  await page.reload()
  await stone.click()
  await expect(price).toHaveValue('2.5')
  await expect(subtotal).toHaveValue('2.5')
})

test('shows zircon auxiliary info from snapshot arrays and hides stone weight', async ({ page }) => {
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quoterUser) }))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes/e2e-local-001', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quotePayload) }))
  await page.route('**/api/quotes/e2e-quote-001/detail-rows', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(stoneRows) }))
  await page.route('**/api/quotes/e2e-quote-001/pricing-inputs**', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      semiFinishedWeight: '', silverPrice: '', silverPriceSource: 'auto', goldPrice: '', quoteQuantity: '', links: [], activeSilverPrice: null,
      calculation, canEdit: true, canEditLinks: true, canEditGoldPrice: false, showLinks: true, showSemiFinishedWeight: false, showSilverPrice: true,
      showGoldPrice: false, canManageSilverPrice: false,
    }),
  }))
  await page.route('**/api/quotes/e2e-quote-001/operation-records', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ records: [] }) }))

  await page.goto('/quotes/e2e-local-001')
  await expect(page.getByRole('heading', { name: '产品信息' })).toBeVisible()
  const stoneCost = page.getByRole('button', { name: /石头成本/ })
  await stoneCost.evaluate((element) => element.scrollIntoView({ block: 'end' }))
  await stoneCost.hover()
  await expect(page.getByRole('tooltip')).toBeVisible()
  await expect.poll(() => stoneCost.evaluate((element) => {
    const preview = document.querySelector('[data-formula-preview]')?.getBoundingClientRect()
    const trigger = element.getBoundingClientRect()
    return Boolean(preview && preview.top < trigger.bottom && preview.bottom > trigger.top && preview.left < trigger.right && preview.right > trigger.left)
  })).toBe(false)
  await stoneCost.click()
  const dialog = page.getByRole('dialog', { name: '石头明细' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByText('锆石 · 长方倒角车平', { exact: true })).toBeVisible()
  await expect(dialog.getByText('1.5*3mm · 5A · 白色', { exact: true })).toBeVisible()
  await expect(dialog.getByText('元/PCS', { exact: true })).toBeVisible()
  await expect(dialog.getByRole('button', { name: '恢复自动', exact: true })).toBeVisible()
  await dialog.getByRole('button', { name: '恢复自动', exact: true }).click()
  await expect(dialog.getByRole('spinbutton', { name: '第1行小计', exact: true })).toHaveValue('0.05')
  await expect(dialog.getByText('自动', { exact: true })).toBeVisible()
  await expect(dialog.getByRole('spinbutton', { name: '第1行小计', exact: true })).toHaveAttribute('title', '单价 × 数量 = 0.05 元')
  await dialog.getByRole('spinbutton', { name: '第1行小计', exact: true }).fill('0')
  await expect(dialog.getByText('手填', { exact: true })).toBeVisible()
  await expect(dialog.getByRole('spinbutton', { name: '第1行小计', exact: true })).toHaveValue('0')
  const headers = dialog.locator('thead')
  await expect(headers.getByText('石头规格', { exact: true })).toBeVisible()
  await expect(headers.getByText('石头重量', { exact: true })).toHaveCount(0)
})

test('pre-filters the stone reference table from the row auxiliary info', async ({ page }) => {
  const referenceRequests: string[] = []
  const moissaniteRows = {
    initialized: true,
    rows: [{
      ...stoneRows.rows[0],
      id: 'e2e-moissanite-row',
      referenceBusinessId: 'ST-00088',
      auxiliaryInfo: '石头材质：莫桑；石头形状：椭圆形；规格：5*7mm；石头等级：6A；颜色：白色',
      unitPrice: '9',
      fieldValues: { unitPrice: '9', stoneWeight: '1', loss: '1.1', quantity: '1' },
      referenceSnapshot: {
        sourceVersion: 83,
        fields: {
          石头材质: ['莫桑'],
          石头形状: ['椭圆形'],
          规格: '5*7',
          石头等级: ['6A'],
          颜色: ['白色'],
          '单价(CNY)': 9,
          '石头重量(ct)': 1,
          损耗: 1.1,
        },
      },
    }],
  }
  const referenceBody = {
    category: '石头表',
    records: [{
      businessId: 'ST-00088',
      fields: [
        { label: '石头材质', value: '莫桑' },
        { label: '石头形状', value: '椭圆形' },
        { label: '石头规格', value: '5*7mm' },
        { label: '石头等级', value: '6A' },
        { label: '石头颜色', value: '白色' },
        { label: '单价(CNY)', value: '9' },
      ],
      images: [],
    }],
    page: 1,
    pageSize: 30,
    total: 1,
    columns: ['石头材质', '石头形状', '石头规格', '石头等级', '石头颜色', '单价(CNY)', '图片'],
    availableColumns: ['石头材质', '石头形状', '石头规格', '石头等级', '石头颜色', '单价(CNY)', '图片'],
    filterFields: [
      { label: '石头材质', type: 'select', options: ['莫桑', '锆石'] },
      { label: '石头形状', type: 'select', options: ['椭圆形'] },
      { label: '石头规格', type: 'text', options: [] },
      { label: '石头等级', type: 'select', options: ['6A'] },
      { label: '石头颜色', type: 'select', options: ['白色'] },
      { label: '单价(CNY)', type: 'number', options: [] },
      { label: '图片', type: 'image', options: [] },
    ],
    hiddenColumns: [],
  }

  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quoterUser) }))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes/e2e-local-001', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...quotePayload, item: 'E2E 莫桑项链', description: '替换石头预筛选' }) }))
  await page.route('**/api/quotes/e2e-quote-001/detail-rows', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(moissaniteRows) }))
  await page.route('**/api/quotes/e2e-quote-001/pricing-inputs**', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      semiFinishedWeight: '', silverPrice: '', silverPriceSource: 'auto', goldPrice: '', quoteQuantity: '', links: [], activeSilverPrice: null,
      calculation, canEdit: true, canEditLinks: true, canEditGoldPrice: false, showLinks: true, showSemiFinishedWeight: false, showSilverPrice: true,
      showGoldPrice: false, canManageSilverPrice: false,
    }),
  }))
  await page.route('**/api/quotes/e2e-quote-001/operation-records', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ records: [] }) }))
  await page.route('**/api/quotes/e2e-quote-001/references/**', async (route) => {
    referenceRequests.push(route.request().url())
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(referenceBody) })
  })

  await page.goto('/quotes/e2e-local-001')
  await expect(page.getByRole('heading', { name: '产品信息' })).toBeVisible()
  await page.getByRole('button', { name: /石头成本/ }).click()
  const dialog = page.getByRole('dialog', { name: '石头明细' })
  await expect(dialog).toBeVisible()

  await dialog.getByRole('button', { name: '从参考表添加石头明细' }).click()
  const addPicker = page.getByRole('dialog', { name: '添加石头明细' })
  await expect(addPicker).toBeVisible()
  await expect.poll(() => referenceRequests.at(-1) ? new URL(referenceRequests.at(-1)!).searchParams.get('columnFilters') : 'missing').toBeNull()
  await addPicker.getByRole('button', { name: '关闭参考表选择' }).click()
  await expect(addPicker).toBeHidden()

  await dialog.getByRole('button', { name: '修改第1行明细' }).click()
  const replacePicker = page.getByRole('dialog', { name: '替换石头明细' })
  await expect(replacePicker).toBeVisible()
  await expect.poll(() => {
    const url = referenceRequests.find((item) => new URL(item).searchParams.has('columnFilters'))
    return url ? JSON.parse(new URL(url).searchParams.get('columnFilters') ?? '[]') : null
  }).toEqual([
    { field: '石头材质', values: ['莫桑'] },
    { field: '石头形状', values: ['椭圆形'] },
    { field: '石头规格', values: ['5*7'] },
    { field: '石头等级', values: ['6A'] },
    { field: '石头颜色', values: ['白色'] },
  ])
  const applied = replacePicker.getByLabel('已应用列筛选')
  await expect(applied.getByText('石头材质：莫桑', { exact: true })).toBeVisible()
  await expect(applied.getByText('石头形状：椭圆形', { exact: true })).toBeVisible()
  await expect(applied.getByText('石头规格：5*7', { exact: true })).toBeVisible()
  await expect(applied.getByText('石头等级：6A', { exact: true })).toBeVisible()
  await expect(applied.getByText('石头颜色：白色', { exact: true })).toBeVisible()
  await expect(replacePicker.getByText('莫桑', { exact: true })).toBeVisible()
  await expect(replacePicker.getByText('椭圆形', { exact: true })).toBeVisible()
})

for (const description of ['石头材质：培育钻；石头形状：梨形；规格：3*4mm；颜色：白色', '3.4mm培育白钻']) {
test(`lets the quoter edit cultivated diamond CT stone weight and marks catalog overrides: ${description}`, async ({ page }, testInfo) => {
  const custom = description === '3.4mm培育白钻'
  const labRow = {
    id: 'e2e-lab-diamond-row',
    groupKey: '石头明细',
    sourceType: custom ? 'custom' : 'reference',
    referenceBusinessId: 'ST-01234',
    referenceCategory: '石头表',
    auxiliaryInfo: description,
    unitPrice: '500',
    quantity: '8',
    subtotal: '',
    note: '',
    fieldValues: { unit: 'ct', unitPrice: '500', stoneWeight: '0.3', quantity: '8' },
    referenceSnapshot: custom ? undefined : {
      sourceVersion: 83,
      fields: {
        石头材质: ['培育钻'],
        石头形状: ['梨形'],
        规格: '3*4',
        颜色: ['白色'],
        '单价(CNY)': 500,
        '石头重量(ct)': 0.3,
      },
    },
  }
  const labCalculation = {
    ...calculation,
    breakdown: { ...calculation.breakdown, 石头成本: 1200 },
    subtotal: 1200,
    result: 1200,
    inputs: { material: 'S925', fields: { 材质: 'S925', 款式: '戒指' }, rows: [labRow] },
  }

  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quoterUser) }))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes/e2e-local-001', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ ...quotePayload, item: 'E2E 培育钻戒指', description: '培育钻石头重量可编辑', calculation: labCalculation }),
  }))
  await page.route('**/api/quotes/e2e-quote-001/detail-rows', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ initialized: true, rows: [labRow], calculation: labCalculation }),
  }))
  await page.route('**/api/quotes/e2e-quote-001/pricing-inputs**', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      semiFinishedWeight: '', silverPrice: '', silverPriceSource: 'auto', goldPrice: '', quoteQuantity: '', links: [], activeSilverPrice: null,
      calculation: labCalculation, canEdit: true, canEditLinks: true, canEditGoldPrice: false, showLinks: true, showSemiFinishedWeight: false, showSilverPrice: true,
      showGoldPrice: false, canManageSilverPrice: false,
    }),
  }))
  await page.route('**/api/quotes/e2e-quote-001/operation-records', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ records: [] }) }))

  await page.goto('/quotes/e2e-local-001')
  await expect(page.getByRole('heading', { name: '产品信息' })).toBeVisible()
  await page.getByRole('button', { name: /石头成本/ }).click()
  const dialog = page.getByRole('dialog', { name: '石头明细' })
  await expect(dialog).toBeVisible()
  if (custom) await expect(dialog.locator('textarea').first()).toHaveValue(description)
  else await expect(dialog.getByText('培育钻 · 梨形', { exact: true })).toBeVisible()
  await expect(dialog.locator('thead').getByText('单颗重量（CT）', { exact: true })).toBeVisible()

  const numbers = dialog.locator('tbody tr').first().getByRole('spinbutton')
  await expect(numbers).toHaveCount(4)
  await expect(numbers.nth(1)).toHaveValue('0.3')
  await expect(dialog.getByLabel('石头重量已手动修改，不是系统查询结果。参考值：0.3')).toHaveCount(0)

  await numbers.nth(1).fill('0.5')
  const hint = dialog.getByLabel('石头重量已手动修改，不是系统查询结果。参考值：0.3')
  if (custom) await expect(hint).toHaveCount(0)
  else {
    await expect(hint).toBeVisible()
    await expect(hint).toHaveAttribute('title', '石头重量已手动修改，不是系统查询结果。参考值：0.3')
  }
  await expect(numbers.nth(3)).toHaveValue('2000')
  await expect(numbers.nth(3)).toHaveAttribute('title', '单价 × 单颗重量 × 数量 × 损耗系数 = 2000 元')
  await expect(dialog.getByText('元/CT', { exact: true })).toBeVisible()
  await numbers.nth(3).fill('0')
  await expect(dialog.getByText('手填', { exact: true })).toBeVisible()
  await dialog.getByRole('button', { name: '恢复自动', exact: true }).click()
  await expect(numbers.nth(3)).toHaveValue('2000')
  await dialog.getByRole('button', { name: '切换为PCS' }).click()
  await expect(dialog.getByText('元/PCS', { exact: true })).toBeVisible()
  await expect(numbers.last()).toHaveValue('4000')
  await expect(numbers.last()).toHaveAttribute('title', '单价 × 数量 × 损耗系数 = 4000 元')
  await dialog.getByRole('button', { name: '切换为CT' }).click()
  await dialog.getByRole('spinbutton', { name: '第1行单价', exact: true }).fill('360')
  await dialog.getByRole('spinbutton', { name: '第1行石头重量', exact: true }).fill('0.15')
  await dialog.getByRole('spinbutton', { name: '第1行数量', exact: true }).fill('5')
  await expect(dialog.getByText('元/CT', { exact: true })).toBeVisible()
  await expect(dialog.getByRole('spinbutton', { name: '第1行小计', exact: true })).toHaveValue('270')
  await dialog.getByRole('button', { name: '切换为PCS' }).click()
  await expect(dialog.getByText('元/PCS', { exact: true })).toBeVisible()
  await expect(dialog.getByRole('spinbutton', { name: '第1行小计', exact: true })).toHaveValue('1800')
  await dialog.getByRole('button', { name: '切换为CT' }).click()
  await expect(dialog.getByRole('spinbutton', { name: '第1行小计', exact: true })).toHaveValue('270')
  await page.screenshot({ path: testInfo.outputPath('stone-ct-270.png') })
})
}
