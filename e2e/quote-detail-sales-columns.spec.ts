import { expect, test, type Locator } from '@playwright/test'
import { mockEmptyQuoteComments } from './mockComments'

test.beforeEach(async ({ page }) => {
  await mockEmptyQuoteComments(page)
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
  inputs: { material: 'S925', fields: { 材质: 'S925', 款式: '素链-项链' }, rows: [] },
}

const quotePayload = {
  feishuRecordId: 'e2e-quote-001',
  localId: 'e2e-local-001',
  item: 'E2E 测试项链',
  style: '素链-项链',
  customer: '测试客户',
  material: 'S925',
  amount: '¥0.00',
  status: '业务确认',
  image: null,
  images: [],
  submittedAt: '2026-09-01T09:00:00.000Z',
  description: '列对齐测试记录',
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

const chainRow = {
  id: 'chain-1',
  groupKey: '链条明细',
  sourceType: 'reference',
  auxiliaryInfo: '链条名称：(ZL10H) 车花珠仔链\n链条规格：1mm',
  unitPrice: '',
  quantity: '',
  subtotal: '',
  note: '',
  imageUrl: '/chain.png',
  fieldValues: { unitWeight: '2.76', unit: 'cm', length: '40.6' },
}

const accessoryRow = {
  id: 'acc-1',
  groupKey: '配件明细',
  sourceType: 'reference',
  auxiliaryInfo: '配件SKU：(SQ5MXZ) 弹簧扣+(CT002) 字印片\n配件规格：5+5*4.2*0.4mm\n颜色：咨询报价是否有现货',
  unitPrice: '',
  quantity: '1',
  subtotal: '',
  note: '',
  imageUrl: '/acc.png',
  fieldValues: { unitWeight: '0.13', unit: '套', quantity: '1' },
}

test('aligns shared sales detail columns across chain and accessory groups', async ({ page }) => {
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(userPayload) }))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes/e2e-local-001', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quotePayload) }))
  await page.route('**/api/quotes/e2e-quote-001/detail-rows*', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ initialized: true, rows: [chainRow, accessoryRow] }),
  }))
  await page.route('**/api/quotes/e2e-quote-001/pricing-inputs**', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      semiFinishedWeight: '', silverPrice: '', silverPriceSource: 'auto', goldPrice: '', quoteQuantity: '', links: [], activeSilverPrice: null,
      calculation, canEdit: true, canEditLinks: false, canEditGoldPrice: false, showLinks: false, showSemiFinishedWeight: true, showSilverPrice: true,
      showGoldPrice: false, canManageSilverPrice: false,
    }),
  }))
  await page.route('**/api/quotes/e2e-quote-001/operation-records', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ records: [] }) }))

  await page.goto('/quotes/e2e-local-001')
  await expect(page.getByRole('heading', { name: '产品信息' })).toBeVisible()
  const chain = page.locator('[data-detail-group="链条明细"]')
  const accessory = page.locator('[data-detail-group="配件明细"]')
  await expect(chain).toBeVisible()
  await expect(accessory).toBeVisible()
  await chain.scrollIntoViewIfNeeded()

  const header = (group: Locator, name: string) => group.locator('thead th').filter({ hasText: new RegExp(`^${name}$`) })
  for (const name of ['图片', '单位重量']) {
    const chainBox = await header(chain, name).boundingBox()
    const accessoryBox = await header(accessory, name).boundingBox()
    expect(chainBox, name).toBeTruthy()
    expect(accessoryBox, name).toBeTruthy()
    expect(Math.abs(chainBox!.x - accessoryBox!.x), `${name} x`).toBeLessThan(2)
    expect(Math.abs(chainBox!.width - accessoryBox!.width), `${name} width`).toBeLessThan(2)
  }
  for (const name of ['单位工费', '小计', '备注']) {
    await expect(header(chain, name)).toBeVisible()
    await expect(header(accessory, name)).toBeVisible()
  }
  await expect(chain.locator('tbody tr').first().locator('input')).toHaveCount(1)
  await expect(accessory.locator('tbody tr').first().locator('input')).toHaveCount(1)

  const inchToggle = chain.getByRole('button', { name: '切换为INCH' })
  await expect(inchToggle).toBeVisible()
  await expect(inchToggle).toContainText('INCH')
  expect(await unclipped(inchToggle), 'inch toggle clipped').toBe(true)

  const lengthInput = chain.locator('tbody input').first()
  await expect(lengthInput).toHaveValue('40.6')
  expect(await unclipped(lengthInput), 'length input clipped').toBe(true)
  const chainWeightCell = chain.locator('tbody tr').first().locator('td').filter({ hasText: /^2\.760$/ })
  await expect(chainWeightCell).toBeVisible()
  await inchToggle.click()
  await expect(lengthInput).toHaveValue('15.98')
  await expect(chain.locator('tbody tr').first().locator('td').filter({ hasText: /^0\.070$/ })).toBeVisible()
  await expectDetailActionLayout(chain, '链条明细', '1 项')
  await expectDetailActionLayout(accessory, '配件明细', '1 项')
})

test('shows a side hover preview on detail row thumbnails and keeps click-to-zoom', async ({ page }) => {
  const pixel = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=='
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(userPayload) }))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes/e2e-local-001', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quotePayload) }))
  await page.route('**/api/quotes/e2e-quote-001/detail-rows*', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ initialized: true, rows: [{ ...chainRow, imageUrl: pixel }] }),
  }))
  await page.route('**/api/quotes/e2e-quote-001/pricing-inputs**', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      semiFinishedWeight: '', silverPrice: '', silverPriceSource: 'auto', goldPrice: '', quoteQuantity: '', links: [], activeSilverPrice: null,
      calculation, canEdit: true, canEditLinks: false, canEditGoldPrice: false, showLinks: false, showSemiFinishedWeight: true, showSilverPrice: true,
      showGoldPrice: false, canManageSilverPrice: false,
    }),
  }))
  await page.route('**/api/quotes/e2e-quote-001/operation-records', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ records: [] }) }))

  await page.goto('/quotes/e2e-local-001')
  const trigger = page.getByRole('button', { name: '放大查看链条明细图片' })
  await trigger.scrollIntoViewIfNeeded()
  await trigger.hover()
  const hoverPreview = page.locator('[data-image-hover-preview]')
  await expect(hoverPreview).toBeVisible()
  await expect(hoverPreview.locator('img')).toHaveAttribute('src', pixel)
  await expect(page.getByRole('dialog', { name: '图片预览' })).toHaveCount(0)

  await trigger.click()
  await expect(hoverPreview).toHaveCount(0)
  const viewer = page.getByRole('dialog', { name: '图片预览' })
  await expect(viewer).toBeVisible()
  await expect(viewer.getByRole('img', { name: '链条明细图片' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(viewer).toHaveCount(0)
})

test('shows quoter stone columns to the salesperson as read-only except quantity', async ({ page }) => {
  const stoneRows = [
    {
      id: 'stone-1',
      groupKey: '石头明细',
      sourceType: 'reference',
      auxiliaryInfo: '石头材质：锆石\n石头形状：长方倒角车平\n规格：1.5*3mm\n石头等级：5A\n颜色：白色',
      unitPrice: '0.05',
      quantity: '1',
      subtotal: '0.05',
      note: '',
      imageUrl: '/stone.png',
      fieldValues: { unitPrice: '0.05', quantity: '1', subtotal: '0.05' },
    },
    {
      id: 'stone-2',
      groupKey: '石头明细',
      sourceType: 'reference',
      auxiliaryInfo: '石头材质：锆石\n石头形状：长方倒角车平\n规格：2*4mm\n石头等级：3A\n颜色：白色',
      unitPrice: '0.08',
      quantity: '20',
      subtotal: '1.6',
      note: '',
      imageUrl: '/stone.png',
      fieldValues: { unitPrice: '0.08', quantity: '20', subtotal: '1.6' },
    },
  ]
  const stoneQuote = {
    ...quotePayload,
    style: '戒指',
    item: 'E2E 测试戒指',
    description: '石头明细可见性测试',
  }
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(userPayload) }))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes/e2e-local-001', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(stoneQuote) }))
  await page.route('**/api/quotes/e2e-quote-001/detail-rows*', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ initialized: true, rows: stoneRows }),
  }))
  await page.route('**/api/quotes/e2e-quote-001/pricing-inputs**', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      semiFinishedWeight: '', silverPrice: '', silverPriceSource: 'auto', goldPrice: '', quoteQuantity: '', links: [], activeSilverPrice: null,
      calculation, canEdit: true, canEditLinks: false, canEditGoldPrice: false, showLinks: false, showSemiFinishedWeight: false, showSilverPrice: true,
      showGoldPrice: false, canManageSilverPrice: false,
    }),
  }))
  await page.route('**/api/quotes/e2e-quote-001/operation-records', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ records: [] }) }))

  await page.goto('/quotes/e2e-local-001')
  await expect(page.getByRole('heading', { name: '产品信息' })).toBeVisible()
  const stone = page.locator('[data-detail-group="石头明细"]')
  await expect(stone).toBeVisible()
  await stone.scrollIntoViewIfNeeded()
  for (const name of ['单价（元）', '数量（PCS）', '小计（元）', '备注']) {
    await expect(stone.locator('thead th').filter({ hasText: new RegExp(`^${name}$`) })).toBeVisible()
  }
  await expect(stone.getByText('合计', { exact: true })).toBeVisible()
  await expect(stone.getByRole('button', { name: '添加石头明细其他项' })).toHaveCount(0)
  const firstRow = stone.locator('tbody tr').first()
  await expect(firstRow.locator('input')).toHaveCount(1)
  await expect(firstRow.locator('input')).toHaveValue('1')
  await expect(firstRow).toContainText('0.05')
  await expectDetailActionLayout(stone, '石头明细', '2 项')
})

async function expectDetailActionLayout(group: Locator, title: string, itemCount: string) {
  const headerTitle = group.locator('span').filter({ hasText: new RegExp(`^${title}$`) })
  const addButton = group.getByRole('button', { name: `从参考表添加${title}` })
  const count = group.getByText(itemCount, { exact: true })
  const firstRow = group.locator('tbody tr').first()
  const replaceButton = firstRow.getByRole('button', { name: '修改第1行明细' })
  const deleteButton = firstRow.getByRole('button', { name: '删除第1行' })
  const auxiliary = group.locator('thead th').filter({ hasText: /^(辅助信息|石头规格)$/ })
  const image = group.locator('thead th').filter({ hasText: /^图片$/ })
  const note = group.locator('thead th').filter({ hasText: /^备注$/ })

  const titleBox = await headerTitle.boundingBox()
  const addBox = await addButton.boundingBox()
  const countBox = await count.boundingBox()
  expect(titleBox, `${title} title`).toBeTruthy()
  expect(addBox, `${title} add`).toBeTruthy()
  expect(countBox, `${title} count`).toBeTruthy()
  expect(addBox!.x, `${title} add after title`).toBeGreaterThan(titleBox!.x + titleBox!.width - 2)
  expect(addBox!.x + addBox!.width, `${title} add before count`).toBeLessThan(countBox!.x + 2)
  expect(addBox!.x - (titleBox!.x + titleBox!.width), `${title} add next to title`).toBeLessThan(24)

  const replaceBox = await replaceButton.boundingBox()
  const auxBox = await auxiliary.boundingBox()
  const imageBox = await image.boundingBox()
  expect(replaceBox, `${title} replace`).toBeTruthy()
  expect(auxBox, `${title} auxiliary`).toBeTruthy()
  expect(imageBox, `${title} image`).toBeTruthy()
  expect(replaceBox!.x, `${title} replace after auxiliary`).toBeGreaterThanOrEqual(auxBox!.x + auxBox!.width - 2)
  expect(replaceBox!.x + replaceBox!.width, `${title} replace before image`).toBeLessThanOrEqual(imageBox!.x + 2)

  const deleteBox = await deleteButton.boundingBox()
  const noteBox = await note.boundingBox()
  expect(deleteBox, `${title} delete`).toBeTruthy()
  expect(noteBox, `${title} note`).toBeTruthy()
  expect(deleteBox!.x, `${title} delete after note`).toBeGreaterThanOrEqual(noteBox!.x + noteBox!.width - 2)
}

async function unclipped(locator: Locator) {
  return locator.evaluate((el) => {
    const overflowed = (node: Element) => node.scrollWidth > node.clientWidth + 1
    if (overflowed(el)) return false
    const text = el.querySelector('span') ?? el
    if (overflowed(text)) return false
    const parent = el.parentElement
    if (!parent) return true
    const box = el.getBoundingClientRect()
    const parentBox = parent.getBoundingClientRect()
    return box.left >= parentBox.left - 1 && box.right <= parentBox.right + 1
  })
}
