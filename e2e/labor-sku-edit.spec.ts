import { expect, test } from '@playwright/test'

function buildLaborDetail(overrides: Record<string, unknown> = {}) {
  return {
    id: 'e2e-direct-labor-001',
    businessId: 'GF202612100001',
    productionQuoteId: 'e2e-direct-pq-001',
    feishuRecordId: null,
    productionRecordId: null,
    relatedQuoteId: null,
    sku: 'DEV-SKU-OLD',
    quantity: '10',
    productionRequirements: '不锈钢抛光',
    image: null,
    supplierName: '佳思不锈钢',
    laborType: '原始工费',
    laborStatus: '报价处理',
    contractStatus: '未下发',
    quoter: { unionId: 'e2e-dev-union', name: '设计开发甲' },
    purchaser: { unionId: 'e2e-purchaser-union', name: '采购甲' },
    salesperson: { unionId: 'e2e-dev-union', name: '设计开发甲' },
    follower: { unionId: 'e2e-dev-union', name: '设计开发甲' },
    finalAmount: 5,
    finalPrice: '5',
    finalPlateFee: null,
    sampleFee: null,
    salesPrice: null,
    customerPlateFee: null,
    qualityRequirement: '普通品质',
    laborFee: '5',
    supplierPlateFee: null,
    expectedWarehouseTime: null,
    orderType: '样品',
    followerNote: null,
    businessNote: null,
    quoteInfo: null,
    material: '不锈钢',
    style: '戒指',
    specification: '',
    silverPrice: '',
    semiFinishedWeight: '',
    castingWeight: '',
    gramWeight: '2.1',
    designDevUpload: true,
    isDirectDesignDevEntry: true,
    isDirectDesignDevSkuEditable: true,
    productImages: [],
    packagingImages: [],
    logoImages: [],
    cadImages: [],
    syncStatus: 'synced',
    updatedAt: '2026-12-10T06:00:00.000Z',
    ...overrides,
  }
}

async function mockDetailRoutes(
  page: Parameters<typeof test>[0]['page'],
  options: {
    roles: Array<{ code: string; name: string }>
    unionId?: string
    detail: Record<string, unknown>
    onPut?: (body: Record<string, unknown>) => void
  },
) {
  const context = page.context()
  const unionId = options.unionId ?? 'e2e-dev-union'
  await context.route('**/api/auth/me', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      user: {
        unionId,
        name: options.roles[0]?.name ?? '测试用户',
        enName: null,
        email: 'dev@example.com',
        avatarUrl: null,
        roles: options.roles,
      },
    }),
  }))
  await context.route('**/api/labor-fee-confirmations/GF202612100001', async (route) => {
    if (route.request().url().includes('/GF202612100001/')) return route.fallback()
    if (route.request().method() === 'PUT') {
      options.onPut?.(route.request().postDataJSON() as Record<string, unknown>)
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) })
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(options.detail) })
  })
  await context.route('**/api/labor-fee-confirmations/GF202612100001/detail-rows**', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ initialized: true, rows: [] }),
  }))
  await context.route('**/api/labor-fee-confirmations/GF202612100001/operation-records**', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ records: [] }),
  }))
  await context.route('**/api/labor-fee-confirmations/GF202612100001/comments**', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ comments: [] }),
  }))
  await context.route('**/api/silver-prices', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ current: null, latest: null, items: [] }),
  }))
  await context.route('**/api/notifications**', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ notifications: [], unreadCount: 0 }),
  }))
}

test('design_dev edits SKU on direct labor entry, validates empty input, and syncs header SKU across desktop and 900px', async ({ page }) => {
  const putPayloads: Array<Record<string, unknown>> = []
  await mockDetailRoutes(page, {
    roles: [{ code: 'design_dev', name: '设计开发' }],
    detail: buildLaborDetail(),
    onPut: (body) => putPayloads.push(body),
  })

  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/labor-fee/GF202612100001')

  const productInfo = page.locator('#labor-product-info')
  const skuInput = productInfo.getByLabel('SKU')
  await expect(skuInput).toBeVisible()
  await expect(skuInput).toHaveValue('DEV-SKU-OLD')
  await expect(page.locator('[data-app-header-bar] code[title="DEV-SKU-OLD"]')).toBeVisible()

  // Clearing SKU shows inline validation and blocks empty PUT on save
  await skuInput.fill('   ')
  await expect(productInfo.getByRole('alert')).toContainText('SKU 不能为空')
  await productInfo.getByRole('button', { name: '保存' }).click()
  await expect(page.getByRole('alert').filter({ hasText: 'SKU 不能为空' }).first()).toBeVisible()
  expect(putPayloads).toHaveLength(0)

  // Updating SKU trims spaces, sends PUT, and updates header SKU
  await skuInput.fill('  DEV-SKU-UPDATED-99  ')
  await productInfo.getByRole('button', { name: '保存' }).click()
  await expect.poll(() => putPayloads.length).toBe(1)
  expect(putPayloads[0]).toEqual({ fields: { SKU: 'DEV-SKU-UPDATED-99' } })
  await expect(skuInput).toHaveValue('DEV-SKU-UPDATED-99')
  await expect(page.locator('[data-app-header-bar] code[title="DEV-SKU-UPDATED-99"]')).toBeVisible()

  // Narrow desktop 900px remains readable and editable
  await page.setViewportSize({ width: 900, height: 760 })
  await expect(skuInput).toBeVisible()
  await expect(skuInput).toHaveValue('DEV-SKU-UPDATED-99')
})

test('SKU stays read-only once submitted or approved and is not editable for plain quoter or production-sourced entries', async ({ page }) => {
  // 1. Direct entry in 老板审核 shows read-only SKU without input
  await mockDetailRoutes(page, {
    roles: [{ code: 'design_dev', name: '设计开发' }],
    detail: buildLaborDetail({ laborStatus: '老板审核' }),
  })
  await page.goto('/labor-fee/GF202612100001')
  const productInfo = page.locator('#labor-product-info')
  await expect(productInfo.getByText('DEV-SKU-OLD')).toBeVisible()
  await expect(productInfo.locator('input[value="DEV-SKU-OLD"]')).toHaveCount(0)

  // 2. Production-sourced design_dev labor entry does not expose SKU editor
  await mockDetailRoutes(page, {
    roles: [{ code: 'design_dev', name: '设计开发' }],
    detail: buildLaborDetail({
      productionRecordId: 'po-123',
      isDirectDesignDevEntry: false,
      isDirectDesignDevSkuEditable: false,
    }),
  })
  await page.goto('/labor-fee/GF202612100001')
  await expect(productInfo.getByLabel('SKU')).toHaveCount(0)

  // 3. Plain quoter cannot edit SKU even on direct entry in 报价处理
  await mockDetailRoutes(page, {
    roles: [{ code: 'quoter', name: '报价员' }],
    unionId: 'e2e-quoter-union',
    detail: buildLaborDetail({
      quoter: { unionId: 'e2e-quoter-union', name: '普通报价员' },
    }),
  })
  await page.goto('/labor-fee/GF202612100001')
  await expect(productInfo.getByText('DEV-SKU-OLD')).toBeVisible()
  await expect(productInfo.locator('input[value="DEV-SKU-OLD"]')).toHaveCount(0)
})
