import { expect, test, type Page } from '@playwright/test'

async function overviewNavigation(page: Page) {
  const compact = (page.viewportSize()?.width ?? 1280) < 1280
  const drawer = page.getByRole('dialog', { name: '工作台导航' })
  if (compact) {
    await page.getByRole('button', { name: '打开工作台导航' }).click()
    await expect(drawer).toBeVisible()
  }
  const link = (compact ? drawer : page.getByRole('navigation', { name: '管理工作台' })).getByRole('link', { name: '经营概览', exact: true })
  await link.click({ trial: true })
  return { link, drawer, compact }
}

const days = ['2026-09-16', '2026-09-17', '2026-09-18', '2026-09-19', '2026-09-20', '2026-09-21', '2026-09-22']

const week = {
  generatedAt: '2026-09-22T08:51:00.000Z',
  range: '7d',
  fromDate: '2026-09-16',
  toDate: '2026-09-22',
  days,
  dailyGrain: 'day',
  summary: {
    quotesCreated: 12,
    quotesApproved: 9,
    quotesReturned: 2,
    avgApproveHours: 5.5,
    newCustomers: 4,
    laborCreated: 3,
    laborApproved: 3,
    laborAvgApproveHours: 2.2,
    productionOrders: 2,
  },
  previous: {
    quotesCreated: 8,
    quotesApproved: 6,
    quotesReturned: 1,
    avgApproveHours: 6.1,
    newCustomers: 1,
    laborCreated: 4,
    laborApproved: 3,
    laborAvgApproveHours: 3,
    productionOrders: 1,
  },
  daily: days.map((date) => ({ date, quotesCreated: 1, quotesApproved: 1, quotesReturned: 0, laborCreated: 0, laborApproved: 0 })),
  backlog: { businessConfirmation: 4, quoteReview: 2, laborBossReview: 1, contractNotIssued: 3 },
  backlogStages: {
    businessConfirmation: { oldestEnteredAt: '2026-09-01T00:00:00.000Z', holderName: '陈灿雪' },
    quoteReview: { oldestEnteredAt: '2026-09-22T08:00:00.000Z', holderName: '林佩兰' },
    laborBossReview: { oldestEnteredAt: '2026-09-01T00:00:00.000Z', holderName: '未分配' },
    contractNotIssued: { oldestEnteredAt: '2026-09-20T00:00:00.000Z', holderName: '未分配' },
  },
  mix: [
    { material: 'S925', style: '吊坠', total: 8 },
    { material: 'S925', style: '戒指', total: 4 },
    { material: '18K', style: '戒指', total: 2 },
    { material: '铜', style: '耳钉', total: 1 },
    { material: '不锈钢', style: '手镯', total: 1 },
    { material: '14K', style: '项链', total: 1 },
    { material: '10K', style: '套链', total: 1 },
    { material: '9K', style: '耳圈', total: 1 },
    { material: 'PT950', style: '配件', total: 1 },
    { material: '合金', style: '手链', total: 1 },
  ],
  mixDaily: [
    { date: '2026-09-16', material: 'S925', style: '吊坠', total: 3 },
    { date: '2026-09-18', material: 'S925', style: '吊坠', total: 2 },
    { date: '2026-09-20', material: 'S925', style: '吊坠', total: 3 },
    { date: '2026-09-16', material: 'S925', style: '戒指', total: 1 },
    { date: '2026-09-22', material: 'S925', style: '戒指', total: 3 },
    { date: '2026-09-19', material: '18K', style: '戒指', total: 2 },
    { date: '2026-09-21', material: '铜', style: '耳钉', total: 1 },
    { date: '2026-09-17', material: '不锈钢', style: '手镯', total: 1 },
    { date: '2026-09-18', material: '14K', style: '项链', total: 1 },
    { date: '2026-09-19', material: '10K', style: '套链', total: 1 },
    { date: '2026-09-20', material: '9K', style: '耳圈', total: 1 },
    { date: '2026-09-21', material: 'PT950', style: '配件', total: 1 },
    { date: '2026-09-22', material: '合金', style: '手链', total: 1 },
  ],
  salespeople: [
    { unionId: 'on_chen', name: '陈灿雪', avatarUrl: null, byDay: [1, 2, 0, 3, 2, 1, 3], total: 12 },
    { unionId: 'on_s1', name: '业务员1', avatarUrl: null, byDay: [1, 1, 1, 1, 1, 1, 1], total: 11 },
    { unionId: 'on_s2', name: '业务员2', avatarUrl: null, byDay: [1, 1, 1, 1, 1, 1, 0], total: 10 },
    { unionId: 'on_s3', name: '业务员3', avatarUrl: null, byDay: [1, 1, 1, 1, 1, 1, 0], total: 9 },
    { unionId: 'on_s4', name: '业务员4', avatarUrl: null, byDay: [1, 1, 1, 1, 1, 0, 0], total: 8 },
    { unionId: 'on_s5', name: '业务员5', avatarUrl: null, byDay: [1, 1, 1, 1, 1, 0, 0], total: 7 },
    { unionId: 'on_s6', name: '业务员6', avatarUrl: null, byDay: [1, 1, 1, 1, 0, 0, 0], total: 6 },
    { unionId: 'on_s7', name: '业务员7', avatarUrl: null, byDay: [1, 1, 1, 1, 0, 0, 0], total: 5 },
    { unionId: 'on_s8', name: '业务员8', avatarUrl: null, byDay: [1, 1, 1, 0, 0, 0, 0], total: 4 },
  ],
  orderSalespeople: [
    { unionId: 'on_he', name: '贺俊俊', avatarUrl: null, byDay: [3, 2, 1, 0, 0, 0, 0], total: 6 },
    { unionId: 'on_chen', name: '陈灿雪', avatarUrl: null, byDay: [0, 0, 0, 1, 0, 0, 1], total: 2 },
    { unionId: null, name: '未分配', avatarUrl: null, byDay: [1, 0, 0, 0, 0, 0, 0], total: 1 },
  ],
  quoters: [
    { unionId: 'on_lin', name: '林佩兰', avatarUrl: null, byDay: [1, 1, 1, 1, 1, 2, 2], total: 9 },
    { unionId: 'on_wang', name: '王沈翔', avatarUrl: null, byDay: [0, 0, 0, 0, 0, 0, 0], total: 0 },
  ],
  monthlySku: {
    fromDate: '2026-07-20',
    toDate: '2026-09-22',
    periods: ['2026-09-22', '2026-09-21', '2026-09-20', '2026-09-19', '2026-09-18', '2026-09-17', '2026-09-16', '2026-09-01', '2026-09', '2026-08-31', '2026-08-01', '2026-08', '2026-07-20', '2026-07'],
    quoters: [
      { unionId: 'on_lin', name: '林佩兰', avatarUrl: '/avatar-lin.png', submitted: [1, 0, 0, 0, 0, 0, 0, 0, 5, 2, 0, 20, 1, 3], approved: [1, 0, 0, 0, 0, 0, 0, 0, 2, 0, 0, 7, 0, 1], ordered: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], produced: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
      { unionId: 'on_wang', name: '王沈翔', avatarUrl: null, submitted: [0, 0, 0, 0, 0, 0, 0, 0, 8, 0, 0, 0, 0, 0], approved: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], ordered: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], produced: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
    ],
    salespeople: [
      { unionId: 'on_chen', name: '陈灿雪', avatarUrl: null, submitted: [2, 0, 0, 0, 0, 0, 0, 0, 12, 0, 0, 30, 0, 4], approved: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], ordered: [1, 0, 0, 0, 0, 0, 0, 0, 3, 0, 0, 9, 0, 1], produced: [0, 0, 0, 0, 0, 0, 0, 0, 2, 2, 0, 4, 0, 0] },
    ],
  },
}

const today = {
  ...week,
  range: 'today',
  fromDate: '2026-09-22',
  toDate: '2026-09-22',
  days: ['2026-09-22'],
  summary: { ...week.summary, quotesCreated: 3, quotesApproved: 2, newCustomers: 1 },
  daily: [{ date: '2026-09-22', quotesCreated: 3, quotesApproved: 2, quotesReturned: 0, laborCreated: 1, laborApproved: 1 }],
  salespeople: [{ unionId: 'on_chen', name: '陈灿雪', avatarUrl: null, byDay: [3], total: 3 }],
  orderSalespeople: [{ unionId: 'on_chen', name: '陈灿雪', avatarUrl: null, byDay: [1], total: 1 }],
  quoters: [{ unionId: 'on_lin', name: '林佩兰', avatarUrl: null, byDay: [2], total: 2 }],
}

const month = {
  ...week,
  range: '30d',
  fromDate: '2026-08-24',
  toDate: '2026-09-22',
}

const allTime = {
  ...week,
  range: 'all',
  fromDate: '2026-01-15',
  toDate: '2026-09-22',
  dailyGrain: 'month',
  previous: {
    quotesCreated: 0,
    quotesApproved: 0,
    quotesReturned: 0,
    avgApproveHours: null,
    newCustomers: 0,
    laborCreated: 0,
    laborApproved: 0,
    laborAvgApproveHours: null,
    productionOrders: 0,
  },
  daily: [
    { date: '2026-08-01', quotesCreated: 40, quotesApproved: 30, quotesReturned: 2, laborCreated: 10, laborApproved: 8 },
    { date: '2026-09-01', quotesCreated: 50, quotesApproved: 40, quotesReturned: 3, laborCreated: 12, laborApproved: 11 },
  ],
  mixDaily: week.mix.map((row, index) => ({
    date: index % 2 === 0 ? '2026-08-01' : '2026-09-01',
    material: row.material,
    style: row.style,
    total: row.total,
  })),
}

function user(role: { code: string; name: string }) {
  return {
    user: {
      unionId: 'e2e-union',
      name: '测试用户',
      enName: null,
      email: 'user@example.com',
      avatarUrl: null,
      roles: [role],
    },
  }
}

function overviewBody(range: string | null) {
  if (range === 'today') return today
  if (range === '30d') return month
  if (range === 'all') return allTime
  return week
}

const avatarPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')

async function mockShell(page: Page) {
  await page.route('**/api/overview/production-kpi?*', async (route) => route.fulfill({ json: {
    month: new URL(route.request().url()).searchParams.get('month'),
    generatedAt: '2026-09-22T01:00:00Z',
    totals: { cad: 5, bulk: 7, sample: 9 },
    groups: [{ id: 'follow-1', name: '跟单甲', counts: { cad: 5, bulk: 7, sample: 9 }, sales: [
      { id: 'sale-1', name: '业务甲', counts: { cad: 2, bulk: 6, sample: 2 } },
      { id: 'sale-2', name: '业务乙', counts: { cad: 3, bulk: 1, sample: 7 } },
    ] }],
  } }))
  await page.route('**/api/users/*/avatar', async (route) => route.fulfill({ status: 200, contentType: 'image/png', body: avatarPng }))
  await page.route('**/api/notifications**', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ notifications: [], unreadCount: 0 }) }))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes?*', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ quotes: [], total: 0, summary: { all: 0, businessConfirmation: 0, quoteReview: 0, approved: 0, returned: 0 } }),
  }))
  await page.route('**/api/labor-fee-confirmations**', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ records: [], summary: { total: 1, byStatus: { 老板审核: 1 } }, total: 0 }),
    })
  })
}

test('opens the business overview from the workspace menu and switches the range', async ({ page }) => {
  const ranges: string[] = []
  await mockShell(page)
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(user({ code: 'super_admin', name: '超级管理员' })) }))
  await page.route('**/api/overview?*', async (route) => {
    const range = new URL(route.request().url()).searchParams.get('range')
    ranges.push(range ?? '')
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(overviewBody(range)) })
  })

  await page.goto('/quotes')
  const navigation = await overviewNavigation(page)
  await navigation.link.click()
  await expect(navigation.drawer).toHaveCount(0)

  await expect(page).toHaveURL(/\/overview$/)
  await expect(page).toHaveTitle('尚达 PCM | 经营概览')
  await expect(page.getByRole('button', { name: '近 7 天' })).toHaveAttribute('aria-pressed', 'true')

  const quotes = page.getByRole('region', { name: '珠宝报价', exact: true })
  const labor = page.getByRole('region', { name: '工费审核', exact: true })
  await expect(quotes.getByRole('group', { name: '新增' })).toContainText('12')
  await expect(quotes.getByRole('group', { name: '新增' })).toContainText('较前7天')
  await expect(quotes.getByRole('group', { name: '新增' })).toContainText('↑4')
  await expect(quotes.getByRole('group', { name: '通过' })).toContainText('9')
  await expect(quotes.getByRole('group', { name: '通过' })).toContainText('↑3')
  await expect(quotes.getByRole('group', { name: '平均用时' })).toContainText('5.5')
  await expect(quotes.getByRole('group', { name: '平均用时' })).toContainText('较前7天')
  await expect(quotes.getByRole('group', { name: '平均用时' })).toContainText('↓0.6')
  await expect(quotes.getByRole('group', { name: '新客户' })).toContainText('4')
  await expect(quotes.getByRole('group', { name: '退回' })).toContainText('2')
  await expect(quotes.getByRole('group', { name: '退回' })).toContainText('↑1')
  await expect(labor.getByRole('group', { name: '新增' })).toContainText('3')
  await expect(labor.getByRole('group', { name: '通过' })).toContainText('3')
  await expect(labor.getByRole('group', { name: '平均用时' })).toContainText('2.2')
  await expect(labor.getByRole('group', { name: '下单' })).toContainText('2')
  await expect(page.getByRole('img', { name: '珠宝报价每天数量' })).toBeVisible()
  await expect(page.getByRole('img', { name: '工费审核每天数量' })).toBeVisible()

  await expect(page.getByText('这段新建')).toHaveCount(0)
  await expect(page.getByText('按北京时间')).toHaveCount(0)
  await expect(page.getByText('通过和退回按发生当天计')).toHaveCount(0)
  await expect(page.getByText('中位')).toHaveCount(0)
  await expect(page.getByText('通过率')).toHaveCount(0)
  await expect(page.getByText('在职 11 人')).toHaveCount(0)
  await expect(page.getByText('这段没有：')).toHaveCount(0)
  await expect(page.getByText('这里不显示金额')).toHaveCount(0)
  await expect(page.getByText('不看上面选的时间')).toHaveCount(0)
  await expect(page.getByText('现在还压着')).toHaveCount(0)

  const mix = page.getByRole('region', { name: '报价结构', exact: true })
  const sales = page.getByRole('region', { name: '业务员新建' })
  await expect(mix).toHaveCount(0)
  await page.getByRole('tab', { name: '报价分析' }).click()
  await expect(mix).toBeVisible()
  const quotesBox = await quotes.boundingBox()
  const mixBox = await mix.boundingBox()
  const salesBox = await sales.boundingBox()
  expect(quotesBox && mixBox && salesBox).toBeTruthy()
  expect(quotesBox!.y).toBeLessThan(mixBox!.y)
  expect(mixBox!.y).toBeLessThan(salesBox!.y)

  await expect(page.getByRole('region', { name: '当前积压' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '全部', exact: true })).toBeVisible()

  await page.getByRole('tab', { name: '人员明细' }).click()
  await expect(page.getByRole('group', { name: '统计范围' })).toHaveCount(0)
  const quoterSku = page.getByRole('region', { name: '报价员', exact: true })
  const salesSku = page.getByRole('region', { name: '业务员', exact: true })
  await expect(quoterSku).toBeVisible()
  await expect(salesSku).toBeVisible()
  await expect(quoterSku.getByRole('button', { name: '时间跨度' })).toHaveText(/9\/1\s*–\s*今天/)
  await expect(salesSku.getByRole('button', { name: '时间跨度' })).toHaveText(/9\/1\s*–\s*今天/)
  await expect(page.getByLabel('一次显示天数')).toHaveCount(0)
  await expect(quoterSku.getByText('更近', { exact: true })).toHaveCount(0)
  await expect(quoterSku.getByText('更早', { exact: true })).toHaveCount(0)
  await expect(quoterSku.getByRole('button', { name: '更近' })).toBeVisible()
  await expect(quoterSku.getByRole('button', { name: '更早' })).toBeVisible()
  await expect(quoterSku.getByLabel('当前页日期')).toHaveText(/9\/16\s*–\s*今天/)
  await expect(salesSku.getByLabel('当前页日期')).toHaveText(/9\/16\s*–\s*今天/)
  await expect(page.getByText('第 1 / 2 页')).toHaveCount(0)
  await expect(page.getByText(/共 \d+ 天/)).toHaveCount(0)
  await expect(quoterSku.getByRole('columnheader', { name: '今天' })).toBeVisible()
  await expect(quoterSku.getByRole('columnheader', { name: '9/21', exact: true })).toBeVisible()
  await expect(quoterSku.getByRole('columnheader', { name: '9/16', exact: true })).toBeVisible()
  await expect(quoterSku.getByRole('columnheader', { name: '9/1', exact: true })).toHaveCount(0)
  await expect(quoterSku.getByRole('columnheader', { name: '本月' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '展开过往每天' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '收起过往每天' })).toHaveCount(0)
  const quoterSkuBox = await quoterSku.boundingBox()
  const salesSkuBox = await salesSku.boundingBox()
  expect(salesBox && quoterSkuBox && salesSkuBox).toBeTruthy()
  expect(quoterSkuBox!.y + quoterSkuBox!.height).toBeLessThanOrEqual(salesSkuBox!.y + 1)
  await expect(quoterSku.locator('[data-sku-h-scroll]')).toHaveCount(1)
  await expect(salesSku.locator('[data-sku-h-scroll]')).toHaveCount(1)
  const pageOverflow = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }))
  expect(pageOverflow.scroll).toBeLessThanOrEqual(pageOverflow.client + 1)
  const salesOverflow = await salesSku.locator('[data-sku-h-scroll]').evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }))
  if ((page.viewportSize()?.width ?? 0) <= 900) {
    expect(salesOverflow.scroll).toBeGreaterThan(salesOverflow.client)
    await salesSku.locator('[data-sku-h-scroll]').evaluate((el) => { el.scrollLeft = 64 })
    expect(await quoterSku.locator('[data-sku-h-scroll]').evaluate((el) => el.scrollLeft)).toBe(64)
    await salesSku.locator('[data-sku-h-scroll]').evaluate((el) => { el.scrollLeft = 0 })
  }
  const alignDay = async (label: string) => {
    const quoterDay = await quoterSku.locator(`[data-sku-day][role="columnheader"]`, { hasText: new RegExp(`^${label}$`) }).boundingBox()
    const salesDay = await salesSku.locator(`[data-sku-day][role="columnheader"]`, { hasText: new RegExp(`^${label}$`) }).boundingBox()
    expect(quoterDay && salesDay).toBeTruthy()
    expect(Math.abs(quoterDay!.x - salesDay!.x), label).toBeLessThanOrEqual(2)
    expect(Math.abs(quoterDay!.width - salesDay!.width), label).toBeLessThanOrEqual(2)
  }
  await alignDay('今天')
  await alignDay('9/16')
  await quoterSku.getByRole('button', { name: '更早' }).click()
  await expect(quoterSku.getByRole('columnheader', { name: '9/1', exact: true })).toBeVisible()
  await expect(quoterSku.getByRole('columnheader', { name: '今天' })).toHaveCount(0)
  await expect(quoterSku.getByLabel('当前页日期')).toHaveText('9/1')
  await expect(salesSku.getByRole('columnheader', { name: '9/1', exact: true })).toBeVisible()
  await expect(salesSku.getByRole('columnheader', { name: '今天' })).toHaveCount(0)
  await expect(salesSku.getByLabel('当前页日期')).toHaveText('9/1')
  await alignDay('9/1')
  await quoterSku.getByRole('button', { name: '更近' }).click()
  await expect(quoterSku.getByRole('columnheader', { name: '今天' })).toBeVisible()
  await expect(salesSku.getByRole('columnheader', { name: '今天' })).toBeVisible()
  await quoterSku.getByRole('button', { name: '时间跨度' }).click()
  const rangeDialog = page.getByRole('dialog', { name: '选择时间跨度' })
  await expect(rangeDialog).toBeVisible()
  await rangeDialog.getByRole('button', { name: '上个月' }).click()
  await rangeDialog.getByRole('button', { name: '选择 2026-08-01' }).click()
  await rangeDialog.getByRole('button', { name: '选择 2026-08-31' }).click()
  await expect(rangeDialog).toHaveCount(0)
  await expect(quoterSku.getByRole('button', { name: '时间跨度' })).toHaveText(/8\/1\s*–\s*8\/31/)
  await expect(salesSku.getByRole('button', { name: '时间跨度' })).toHaveText(/8\/1\s*–\s*8\/31/)
  await expect(quoterSku.getByRole('columnheader', { name: '8/31', exact: true })).toBeVisible()
  await expect(quoterSku.getByRole('columnheader', { name: '8/1', exact: true })).toBeVisible()
  await expect(quoterSku.getByRole('columnheader', { name: '今天' })).toHaveCount(0)
  await expect(salesSku.getByRole('columnheader', { name: '8/31', exact: true })).toBeVisible()
  await expect(salesSku.getByRole('columnheader', { name: '今天' })).toHaveCount(0)
  await alignDay('8/31')
  const submittedHeader = quoterSku.getByRole('columnheader', { name: '业务提交' }).first()
  await expect(submittedHeader).toBeVisible()
  await expect(submittedHeader).toHaveText(/业务\s*提交/)
  await expect(quoterSku.getByRole('columnheader', { name: '报价通过' }).first()).toBeVisible()
  await expect(quoterSku.getByRole('img', { name: '林佩兰头像' })).toBeVisible()
  await expect(quoterSku.getByRole('row', { name: /林佩兰/ })).toContainText('2')
  await expect(salesSku.getByRole('columnheader', { name: '业务提交' }).first()).toBeVisible()
  await expect(salesSku.getByRole('columnheader', { name: '业务下单' }).first()).toBeVisible()
  await expect(salesSku.getByRole('columnheader', { name: '确认生产' }).first()).toBeVisible()
  await expect(salesSku.getByRole('row', { name: /陈灿雪/ })).toContainText('2')
  await expect(page.getByText('报价给业务')).toHaveCount(0)
  await expect(page.getByText('找报价')).toHaveCount(0)
  const pageOverflowAfterRange = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }))
  expect(pageOverflowAfterRange.scroll).toBeLessThanOrEqual(pageOverflowAfterRange.client + 1)

  const current = await overviewNavigation(page)
  await expect(current.link).toHaveAttribute('aria-current', 'page')
  if (current.compact) {
    await page.keyboard.press('Escape')
    await expect(current.drawer).toHaveCount(0)
  }

  await page.getByRole('tab', { name: '报价分析' }).click()
  const returnedDelta = quotes.getByRole('group', { name: '退回' }).getByText('↑1')
  await expect(returnedDelta).toHaveCSS('color', 'rgb(130, 94, 45)')
  await expect(quotes.locator('[data-series="created"]')).toHaveAttribute('stroke', '#0d9f75')
  await expect(quotes.locator('[data-series="approved"]')).toHaveAttribute('stroke', '#2563eb')
  await expect(quotes.locator('[data-series="returned"]')).toHaveAttribute('stroke', '#825e2d')

  await expect(mix.getByRole('tab', { name: '材质', exact: true })).toHaveAttribute('aria-selected', 'true')
  await expect(mix.locator('[data-mix-slice="S925"]')).toContainText('12')
  await expect(mix.getByRole('img', { name: '材质占比' })).toBeVisible()
  await expect(mix.getByRole('img', { name: '材质每天数量' })).toBeVisible()
  const pieBox = await mix.getByRole('img', { name: '材质占比' }).boundingBox()
  const trend = mix.getByRole('img', { name: '材质每天数量' })
  const trendBox = await trend.boundingBox()
  const seriesBox = await mix.locator('[data-mix-series="S925"]').boundingBox()
  expect(pieBox && trendBox && seriesBox && mixBox).toBeTruthy()
  expect(pieBox!.y).toBeLessThan(trendBox!.y)
  expect(seriesBox!.y).toBeLessThan(trendBox!.y)
  expect(seriesBox!.y).toBeGreaterThan(pieBox!.y)
  expect(trendBox!.width).toBeGreaterThan(mixBox!.width - 48)
  expect(trendBox!.height).toBeGreaterThanOrEqual(176)
  await expect(mix.locator('[data-series="S925"]')).toBeVisible()
  await expect(mix.locator('[data-mix-day-value]')).toHaveCount(0)
  await expect(mix.getByText(/今天 · S925/)).toHaveCount(0)
  await trend.hover({ position: { x: 12, y: Math.round(trendBox!.height / 2) } })
  await expect(trend).toHaveAttribute('data-selected-date', '2026-09-16')
  await expect(mix.getByText('57.1%').first()).toBeVisible()
  await expect(mix.getByText('其他').first()).toBeVisible()
  await expect(mix.locator('[data-mix-label]').filter({ hasText: 'S925' })).toBeVisible()
  await expect(mix.locator('[data-mix-label]').filter({ hasText: '不锈钢' })).toBeVisible()
  const mixLabelOverflow = await mix.locator('[data-mix-label]').evaluateAll((nodes) => nodes.map((node) => ({
    text: node.textContent,
    overflow: node.scrollWidth - node.clientWidth,
  })))
  for (const label of mixLabelOverflow) expect(label.overflow, label.text ?? '').toBeLessThanOrEqual(1)
  await expect(mix.locator('[data-series="S925"]')).toBeVisible()
  await expect(mix.locator('[data-series="18K"]')).toBeVisible()
  await mix.locator('[data-mix-slice="S925"]').click()
  await expect(mix.locator('[data-mix-slice="S925"]')).toHaveAttribute('aria-pressed', 'true')
  await expect(mix.locator('[data-series="S925"]')).toBeVisible()
  await expect(mix.locator('[data-series="18K"]')).toHaveCount(0)
  await expect(mix.locator('[data-mix-day-value]')).toHaveCount(7)
  await expect(mix.locator('[data-mix-day-value="2026-09-16"]')).toHaveText('4')
  await expect(mix.locator('[data-mix-day-value="2026-09-17"]')).toHaveText('0')
  await mix.locator('[data-mix-slice="S925"]').click()
  await expect(mix.locator('[data-series="18K"]')).toBeVisible()
  await expect(mix.locator('[data-mix-day-value]')).toHaveCount(0)
  await expect(mix.getByRole('img', { name: /头像$/ })).toHaveCount(0)
  await mix.getByRole('tab', { name: '款式', exact: true }).click()
  await expect(mix.locator('[data-mix-slice="吊坠"]')).toContainText('8')
  await expect(mix.locator('[data-mix-slice="戒指"]')).toContainText('6')
  await expect(mix.getByRole('img', { name: '款式占比' })).toBeVisible()
  await expect(mix.getByRole('img', { name: '款式每天数量' })).toBeVisible()
  await mix.getByRole('tab', { name: '材质款式', exact: true }).click()
  await expect(mix.locator('[data-mix-slice="S925 吊坠"]')).toContainText('8')
  await expect(mix.getByRole('img', { name: '材质款式占比' })).toBeVisible()
  await expect(mix.getByRole('img', { name: '材质款式每天数量' })).toBeVisible()
  await mix.getByRole('tab', { name: '材质', exact: true }).click()
  await expect(page.getByRole('region', { name: '材质', exact: true })).toHaveCount(0)
  await expect(page.getByRole('region', { name: '款式', exact: true })).toHaveCount(0)
  await expect(sales.locator('ol li').filter({ hasText: '陈灿雪' })).toContainText('12')
  await expect(sales.getByRole('img', { name: '陈灿雪头像' })).toBeVisible()
  await expect(page.getByRole('region', { name: '业务员下单' }).locator('ol li').filter({ hasText: '陈灿雪' })).toContainText('2')
  await expect(page.getByRole('region', { name: '业务员下单' }).getByRole('img', { name: '陈灿雪头像' })).toBeVisible()
  const quoters = page.getByRole('region', { name: '报价员处理' })
  await expect(quoters.locator('ol li').filter({ hasText: '林佩兰' })).toContainText('9')
  await expect(quoters.getByRole('img', { name: '林佩兰头像' })).toBeVisible()
  await expect(quoters.getByText('王沈翔')).toHaveCount(0)
  await expect(page.getByText('采购成本')).toHaveCount(0)

  await expect(mix.locator('ol li')).toHaveCount(0)
  await expect(sales.locator('ol li')).toHaveCount(8)
  await expect(sales.getByText('业务员8')).toHaveCount(0)
  await expect(mix.getByRole('button', { name: '查看全部材质' })).toHaveCount(0)
  await mix.locator('[data-mix-slice="其他"]').click()
  const materialDialog = page.getByRole('dialog', { name: '材质' })
  await expect(materialDialog).toBeVisible()
  await expect(materialDialog.getByText('共 9 项')).toBeVisible()
  await expect(materialDialog.locator('ol li')).toHaveCount(9)
  await expect(materialDialog.getByPlaceholder('筛选名称')).toBeVisible()
  await materialDialog.getByPlaceholder('筛选名称').fill('合金')
  await expect(materialDialog.getByText('共 9 项 · 显示 1 项')).toBeVisible()
  await expect(materialDialog.locator('ol li')).toHaveCount(1)
  await expect(materialDialog.getByText('合金')).toBeVisible()
  await expect(materialDialog.getByRole('img', { name: /头像$/ })).toHaveCount(0)
  await materialDialog.getByRole('button', { name: '关闭' }).click()
  await expect(materialDialog).toHaveCount(0)
  await mix.getByRole('tab', { name: '款式', exact: true }).click()
  await expect(mix.getByRole('button', { name: '查看全部款式' })).toHaveCount(0)
  await mix.locator('[data-mix-slice="其他"]').click()
  const styleDialog = page.getByRole('dialog', { name: '款式' })
  await expect(styleDialog).toBeVisible()
  await styleDialog.getByRole('button', { name: '关闭' }).click()
  await mix.getByRole('tab', { name: '材质款式', exact: true }).click()
  await expect(mix.getByRole('button', { name: '查看全部材质款式' })).toHaveCount(0)
  await mix.locator('[data-mix-slice="其他"]').click()
  const comboDialog = page.getByRole('dialog', { name: '材质款式' })
  await expect(comboDialog).toBeVisible()
  await comboDialog.getByRole('button', { name: '关闭' }).click()
  await mix.getByRole('tab', { name: '材质', exact: true }).click()

  const orders = page.getByRole('region', { name: '业务员下单' })
  await expect(orders.locator('ol li').filter({ hasText: '贺俊俊' })).toContainText('6')
  await expect(orders.getByRole('img', { name: '贺俊俊头像' })).toBeVisible()
  await expect(orders.locator('[data-unassigned="true"]')).toContainText('未分配')
  await expect(orders.locator('[data-unassigned="true"]')).toContainText('1')
  await expect(orders.locator('[data-unassigned="true"]').getByText('未分配', { exact: true })).toHaveCSS('color', 'rgb(100, 106, 115)')
  await expect(orders.getByRole('img', { name: /未分配/ })).toHaveCount(0)
  await page.getByRole('button', { name: '查看全部业务员下单' }).click()
  const ordersDialog = page.getByRole('dialog', { name: '业务员下单' })
  await expect(ordersDialog.getByText('共 3 项')).toBeVisible()
  await expect(ordersDialog.locator('ol li')).toHaveCount(3)
  await expect(ordersDialog.locator('[data-unassigned="true"]')).toContainText('未分配')
  await expect(ordersDialog.getByRole('img', { name: '贺俊俊头像' })).toBeVisible()
  await expect(ordersDialog.getByRole('img', { name: '陈灿雪头像' })).toBeVisible()
  await expect(ordersDialog.getByPlaceholder('筛选名称')).toHaveCount(0)
  await page.locator('.ui-overlay').click({ position: { x: 4, y: 4 } })
  await expect(ordersDialog).toHaveCount(0)

  await page.getByRole('button', { name: '查看全部业务员新建' }).click()
  const salesDialog = page.getByRole('dialog', { name: '业务员新建' })
  await expect(salesDialog.locator('ol li')).toHaveCount(9)
  await expect(salesDialog.getByText('业务员8')).toBeVisible()
  await expect(salesDialog.getByRole('img', { name: '陈灿雪头像' })).toBeVisible()
  await expect(salesDialog.getByRole('img', { name: '业务员8头像' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(salesDialog).toHaveCount(0)

  await page.getByRole('button', { name: '近 30 天' }).click()
  await expect(page.getByRole('img', { name: '珠宝报价每天数量' })).toBeVisible()

  await page.getByRole('button', { name: '全部', exact: true }).click()
  await expect(mix.getByRole('img', { name: '材质每月数量' })).toBeVisible()
  await expect(quotes.getByRole('group', { name: '新增' })).toContainText('12')
  await expect(quotes.getByRole('group', { name: '新增' })).not.toContainText('较')
  await expect(quotes.getByRole('group', { name: '新增' })).not.toContainText('↑')
  await expect(quotes.getByText('2026/9 · 新增 50 · 通过 40 · 退回 3')).toBeVisible()

  await page.getByRole('button', { name: '今天' }).click()
  await expect(quotes.getByRole('group', { name: '新增' })).toContainText('较昨日')
  await expect(sales.getByText('12', { exact: true })).toHaveCount(0)
  await expect(sales.getByText('3', { exact: true })).toBeVisible()
  expect(ranges).toContain('today')
  expect(ranges).toContain('30d')
  expect(ranges).toContain('all')
})

test('shows the business overview to the boss and keeps it off the sales menu', async ({ page }) => {
  await mockShell(page)
  await page.route('**/api/overview?*', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(week) }))
  let role: { code: string; name: string } = { code: 'boss', name: '老板' }
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(user(role)) }))
  await page.goto('/overview')
  await expect(page.getByRole('img', { name: '珠宝报价每天数量' })).toBeVisible({ timeout: 15_000 })
  await expect(page.getByRole('region', { name: '当前积压' })).toHaveCount(0)
  await page.getByRole('tab', { name: '报价分析' }).click()
  await expect(page.getByRole('region', { name: '业务员新建' })).toBeVisible()
  await expect(page.getByRole('navigation', { name: '业务工作台' }).getByRole('link', { name: '工费管理' })).toBeVisible()
  await expect(page.getByRole('navigation', { name: '管理工作台' }).getByRole('link', { name: '经营概览' })).toHaveAttribute('aria-current', 'page')
  await expect(page.getByRole('link', { name: '报价管理', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '打开工作台导航' })).toHaveCount(0)
  await page.keyboard.press('Escape')

  role = { code: 'sales', name: '业务员' }
  await page.goto('/overview')
  await expect(page).toHaveURL(/\/quotes$/)
  await expect(page).toHaveTitle('尚达 PCM | 报价管理')
  await expect(page.getByRole('link', { name: '经营概览', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '近 7 天' })).toHaveCount(0)
})

test('shows a retry when the business overview cannot be loaded', async ({ page }) => {
  let failed = true
  await mockShell(page)
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(user({ code: 'boss', name: '老板' })) }))
  await page.route('**/api/overview?*', async (route) => {
    if (failed) {
      await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'overview_unavailable', requestId: 'req-overview' }) })
      return
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(week) })
  })

  await page.goto('/overview')
  await expect(page.getByRole('alert')).toContainText('经营概览暂时不可用，请稍后重试。')
  await expect(page.getByRole('alert')).toContainText('req-overview')
  await expect(page.getByRole('region', { name: '业务员新建' })).toHaveCount(0)
  failed = false
  await page.getByRole('button', { name: '重试加载' }).click()
  await expect(page.getByRole('img', { name: '珠宝报价每天数量' })).toBeVisible()
})

test('refetches when the overview tab becomes visible again and keeps the last success', async ({ page }) => {
  let requests = 0
  let failNext = false
  await mockShell(page)
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(user({ code: 'boss', name: '老板' })) }))
  await page.route('**/api/overview?*', async (route) => {
    requests += 1
    if (failNext) {
      await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'overview_unavailable', requestId: 'req-overview-refetch' }) })
      return
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(week) })
  })

  await page.goto('/overview')
  await expect(page.getByRole('img', { name: '珠宝报价每天数量' })).toBeVisible()
  const afterLoad = requests
  await page.evaluate(() => {
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expect.poll(() => requests).toBe(afterLoad + 1)
  failNext = true
  await page.evaluate(() => {
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expect(page.getByRole('alert')).toContainText('经营概览暂时不可用，请稍后重试。')
  await expect(page.getByRole('alert')).toContainText('req-overview-refetch')
  await expect(page.getByRole('img', { name: '珠宝报价每天数量' })).toBeVisible()
  await expect(page.getByText('更新于')).toBeVisible()
})

test('opens monthly production KPI, filters personnel and keeps quote ranges independent', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-25T05:30:00Z'))
  await mockShell(page)
  await page.route('**/api/auth/me', (route) => route.fulfill({ json: user({ code: 'boss', name: '老板' }) }))
  await page.route('**/api/overview?*', (route) => route.fulfill({ json: overviewBody(new URL(route.request().url()).searchParams.get('range')) }))
  let octoberFailed = true
  await page.route('**/api/overview/production-kpi?*', async (route) => {
    const month = new URL(route.request().url()).searchParams.get('month')
    if (month === '2026-10' && octoberFailed) {
      await route.fulfill({ status: 503, json: { error: 'overview_production_kpi_unavailable' } })
    } else if (month === '2026-12') {
      await route.fallback()
    } else {
      await route.fulfill({ json: { month, generatedAt: '2026-12-25T05:00:00Z', totals: { cad: 0, bulk: 0, sample: 0 }, groups: [] } })
    }
  })

  await page.goto('/overview')
  const summary = page.getByRole('region', { name: '生产 KPI 汇总' })
  await expect(summary.locator('dd').last()).toHaveText('16')
  await expect(summary.getByText('2026年12月')).toBeVisible()
  await page.getByRole('button', { name: '今天', exact: true }).click()
  await expect(summary.locator('dd').last()).toHaveText('16')

  await page.getByRole('button', { name: '查看 KPI 明细' }).click()
  const tab = page.getByRole('tab', { name: '生产 KPI' })
  await expect(tab).toHaveAttribute('aria-selected', 'true')
  await expect(tab).toBeFocused()
  const table = page.getByRole('table', { name: '2026年12月生产 KPI' })
  await expect(table.getByRole('row', { name: '跟单甲 小计 5 7 9 16' })).toBeVisible()
  await expect(table.getByRole('row', { name: '全部合计 5 7 9 16' })).toBeVisible()
  const filter = page.getByRole('searchbox', { name: '筛选跟单员或业务员' })
  await filter.fill('业务乙')
  await expect(table.getByRole('row', { name: '筛选合计 3 1 7 8' })).toBeVisible()
  await expect(table.getByRole('row', { name: /业务甲/ })).toHaveCount(0)
  await expect(summary.locator('dd').last()).toHaveText('16')
  await filter.clear()
  await page.getByText('统计口径', { exact: true }).click()
  await expect(page.getByText(/业务确认CAD时间.*跟单确认供应商时间/)).toBeVisible()
  await expect(page.getByText('人员及大货、样品分类', { exact: false })).toBeVisible()

  const monthPicker = page.getByRole('button', { name: 'KPI 统计月份', exact: true })
  await page.getByRole('button', { name: '上个月' }).click()
  await expect(monthPicker).toHaveText('2026年11月')
  await expect(page.getByText('本月暂无符合统计口径的记录。')).toBeVisible()
  await expect(summary.locator('dd').last()).toHaveText('0')
  await monthPicker.click()
  const monthPanel = page.getByRole('dialog', { name: 'KPI 统计月份选择' })
  await expect(monthPanel.getByRole('button', { name: '下一年' })).toBeDisabled()
  await monthPanel.getByRole('gridcell', { name: '2026年10月', exact: true }).click()
  await expect(monthPanel).toHaveCount(0)
  await expect(page.getByRole('alert')).toContainText('生产 KPI 暂时不可用')
  await expect(summary.locator('dd').last()).toHaveText('—')
  octoberFailed = false
  await page.getByRole('button', { name: '重试加载' }).click()
  await expect(summary.locator('dd').last()).toHaveText('0')
  await page.getByRole('tab', { name: '总览' }).click()
  await expect(summary.getByText('2026年12月')).toBeVisible()
  await expect(summary.locator('dd').last()).toHaveText('16')
  await tab.click()
  await expect(monthPicker).toHaveText('2026年10月')
  await page.getByRole('button', { name: '本月', exact: true }).click()
  await expect(table.getByRole('row', { name: '全部合计 5 7 9 16' })).toBeVisible()

  await tab.press('ArrowRight')
  await expect(page.getByRole('tab', { name: '报价分析' })).toBeFocused()
  await expect(page.getByRole('button', { name: '今天', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await tab.click()
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(summary).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(391)
  const scroll = page.getByRole('region', { name: '生产 KPI 明细表' })
  await scroll.focus()
  await page.keyboard.press('ArrowRight')
  await expect.poll(() => scroll.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0)
  await page.setViewportSize({ width: 320, height: 720 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(321)
})
