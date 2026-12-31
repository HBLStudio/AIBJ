import { expect, test } from '@playwright/test'
import { expectDockedCommentPanel } from './mockComments'

const userPayload = {
  user: {
    unionId: 'e2e-purchaser-union',
    name: '测试采购员',
    enName: null,
    email: 'purchaser@example.com',
    avatarUrl: null,
    roles: [{ code: 'purchaser', name: '采购员' }],
  },
}

const contractRecord = {
  id: 'e2e-contract-local-001',
  productionQuoteId: 'e2e-pq-001',
  feishuRecordId: 'e2e-contract-001',
  productionRecordId: 'prod-001',
  sku: 'GZR1127-14K-50-2.5U',
  quantity: '15',
  productionRequirements: '合同详情页生产要求测试',
  image: null,
  supplierName: '测试供应商',
  laborType: '原始工费',
  laborStatus: '审核通过',
  contractStatus: '未下发',
  quoter: { unionId: 'e2e-quoter-union', name: '测试报价员' },
  purchaser: { unionId: 'e2e-purchaser-union', name: '测试采购员' },
  finalPrice: 1280,
  finalPlateFee: 50,
  ownerConfirmedAt: '2026-09-08T02:00:00.000Z',
  syncStatus: 'synced',
  updatedAt: '2026-09-08T02:00:00.000Z',
}

const contractDetail = {
  ...contractRecord,
  salesperson: { unionId: 'e2e-sales-union', name: '测试业务员' },
  follower: { unionId: 'e2e-follow-union', name: '测试跟单员' },
  salesPrice: '3200',
  customerPlateFee: '80',
  finalPrice: '1280',
  finalPlateFee: '50',
  qualityRequirement: '普通品质',
  laborFee: '1280',
  supplierPlateFee: '50',
  expectedWarehouseTime: '2026-09-20T00:00:00.000Z',
  orderType: '大货',
  followerNote: '跟单备注不应展示',
  businessNote: '业务备注不应展示',
  quoteInfo: '银价：15.5\n预估银重：1.8g\n采购成本：81.5\n版费：30元不含样\n报价人：黄晓玲\n报价日期：2026/09/03\n报价员备注：-',
  material: 'S925',
  style: '套链（链条+吊坠）',
  specification: '',
  silverPrice: '16',
  semiFinishedWeight: '',
  castingWeight: '9.2g',
  productImages: [],
  packagingImages: [],
  logoImages: [],
  cadImages: [],
}

const formulaRows = [
  { id: 'cast-1', groupKey: '倒模费', sourceType: 'custom', auxiliaryInfo: '倒模重量 × 0.4', unitPrice: '0.4', quantity: '9.2', subtotal: '3.68', note: '' },
  { id: 'polish-1', groupKey: '执抛费', sourceType: 'custom', auxiliaryInfo: '品质要求：普通品质', unitPrice: '2.5', quantity: '1', subtotal: '', note: '' },
]

async function mockContractAuth(page: Parameters<typeof test>[0]['page']) {
  const context = page.context()
  await context.route('**/api/auth/me', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(userPayload),
  }))
  await context.route((url) => url.pathname === '/api/supplier-contracts', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      records: [contractRecord],
      summary: { total: 1, byStatus: { 未下发: 1 } },
      total: 1,
      page: 1,
      pageSize: 10,
    }),
  }))
  await context.route('**/api/supplier-contracts/e2e-contract-001', async (route) => {
    if (route.request().url().includes('/e2e-contract-001/')) return route.fallback()
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(contractDetail),
    })
  })
  await context.route('**/api/supplier-contracts/e2e-contract-001/detail-rows**', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      initialized: true,
      rows: formulaRows,
      calculation: {
        ruleVersion: 'detail-totals-v1',
        breakdown: {
          银值: 147.2, 金值: 0, 倒模费: 3.68, 石头成本: 0, 执抛费: 2.5, 链条电镀费: 0, 倒模电镀费: 0,
          镶工费: 0, 焊接费: 0, 其他费: 0, 胚底费: 0, 版费: 0, 半成品工费: 0, 链条: 0,
          配件: 0, 石位链工费: 0, 利润: 0, 珍珠费: 0,
        },
        totals: { 工费合计: 6.18, 电镀费合计: 0, 石头成本合计: 0 },
        subtotal: 153.38,
        multiplier: 1.03,
        result: 157.9814,
        inputs: {
          material: 'S925',
          fields: { 材质: 'S925', 款式: '套链（链条+吊坠）', 银价: '16', 倒模重量: '9.2' },
          rows: formulaRows,
        },
      },
    }),
  }))
  await context.route('**/api/supplier-contracts/e2e-contract-001/operation-records**', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      records: [
        { id: 'op-export', kind: 'save', label: '导出供应商合同', actorName: '测试采购员', actorUnionId: 'e2e-purchaser-union', beforeStatus: null, afterStatus: null, reason: null, createdAt: '2026-09-10T02:00:00.000Z' },
      ],
      total: 1,
    }),
  }))
  await context.route('**/api/supplier-contracts/e2e-contract-001/comments**', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        comments: [
          { id: 'c-quote', authorName: '测试报价员', authorUnionId: 'e2e-quoter-union', authorAvatarUrl: null, body: '报价员可见备注', commentType: 'general', createdAt: '2026-09-09T05:59:04.000Z', attachments: [], mentions: [] },
        ],
      }),
    })
  })
  await context.route('**/api/silver-prices', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        active: { id: 'e2e-silver-1', price: '16', effective_at: '2026-09-01T00:00:00.000Z', ended_at: null },
        periods: [{ id: 'e2e-silver-1', price: '16', effective_at: '2026-09-01T00:00:00.000Z', ended_at: null }],
      }),
    })
  })
}

test('contract list hides detail entry while direct contract detail stays readable', async ({ page }) => {
  await mockContractAuth(page)
  await page.goto('/supplier-contracts')
  await expect(page.getByText('GZR1127-14K-50-2.5U')).toBeVisible({ timeout: 15_000 })
  await expect(page.getByRole('button', { name: '撤回合同' })).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'GZR1127-14K-50-2.5U' })).toHaveCount(0)
  await expect(page.locator('[data-record-id-watermark]')).toHaveCount(0)
  await expect(page.getByRole('button', { name: '查看合同详情 GZR1127-14K-50-2.5U', exact: true })).toHaveCount(0)
  const detail = await page.context().newPage()
  await detail.goto('/supplier-contracts/e2e-contract-001')
  await expect(page).toHaveURL(/\/supplier-contracts$/)
  await expect(detail).toHaveURL(/\/supplier-contracts\/e2e-contract-001$/)
  await expect(page.getByRole('heading', { name: '产品信息' })).toHaveCount(0)
  await expect(detail.getByRole('heading', { name: '产品信息' })).toBeVisible()
  await expect(detail.getByRole('button', { name: '返回列表' })).toBeVisible()
  await expect(detail.getByRole('navigation', { name: '页面导航' })).toContainText('合同管理')
  await expect(detail.getByRole('navigation', { name: '业务工作台' })).toHaveCount(0)
  await expect(detail.getByRole('navigation', { name: '管理工作台' })).toHaveCount(0)
  await expect(page.getByRole('navigation', { name: '业务工作台' }).getByRole('link', { name: '合同管理', exact: true })).toHaveAttribute('aria-current', 'page')
  await expect(detail.getByRole('button', { name: '打开工作台导航' })).toHaveCount(0)
  await expect(detail.locator('[data-record-id-watermark]')).toHaveCount(0)
  await expect(detail.locator('#labor-product-info textarea')).not.toBeEditable()
  await expect(detail.getByRole('button', { name: '提交审核' })).toHaveCount(0)
  await expect(detail.getByText('GZR1127-14K-50-2.5U')).toBeVisible()
  await expect(detail.locator('#labor-product-info textarea')).toHaveValue('合同详情页生产要求测试')
  await expect(detail.locator('#labor-product-info').getByText('测试供应商', { exact: true })).toBeVisible()
  const productInfo = detail.locator('#labor-product-info')
  const peopleRow = productInfo.getByRole('group', { name: '相关人员' })
  await expect(peopleRow.getByText('业务员', { exact: true })).toBeVisible()
  await expect(peopleRow.getByText('报价员', { exact: true })).toBeVisible()
  await expect(peopleRow.getByText('跟单员', { exact: true })).toBeVisible()
  await expect(peopleRow.getByText('采购员', { exact: true })).toBeVisible()
  await expect(peopleRow.getByText('测试业务员')).toBeVisible()
  await expect(peopleRow.getByText('测试报价员')).toBeVisible()
  await expect(peopleRow.getByText('测试跟单员')).toBeVisible()
  await expect(peopleRow.getByText('测试采购员')).toBeVisible()
  await expect(productInfo.getByText('原始工费', { exact: true })).toBeVisible()
  await expect(productInfo.getByLabel('工费类型', { exact: true })).toHaveCount(0)
  await expect(productInfo.getByLabel('工费', { exact: true })).toHaveCount(0)
  await expect(productInfo.getByText('给供应商的版费')).toHaveCount(0)
  await expect(productInfo.getByRole('button', { name: '保存' })).toHaveCount(0)
  await expect(detail.getByRole('button', { name: '提交审核' })).toHaveCount(0)
  await expect(detail.getByRole('button', { name: '通过' })).toHaveCount(0)
  await expect(detail.getByRole('button', { name: '撤回合同' })).toHaveCount(0)
  await expect(detail.getByRole('button', { name: '退回报价' })).toHaveCount(0)
  await expect(detail.getByRole('button', { name: '退回跟单' })).toHaveCount(0)
  await expect(detail.getByRole('button', { name: '更新工费' })).toHaveCount(0)
  await expect(detail.getByRole('button', { name: '涨价工费' })).toHaveCount(0)
  await expect(detail.getByRole('button', { name: '保存' })).toHaveCount(0)
  await expect(detail.getByText('跟单备注不应展示')).toHaveCount(0)
  await expect(detail.getByText('业务备注不应展示')).toHaveCount(0)

  const formula = detail.locator('section[aria-labelledby="quoter-cost-formula-title"]')
  await expect(formula.getByRole('button', { name: /3\.68\s*倒模费/ })).toBeVisible()
  await expect(formula.getByRole('button', { name: /2\.50\s*执抛费/ })).toBeVisible()

  const confirmation = detail.locator('section[aria-labelledby="labor-fee-confirmation-title"]')
  await expect(confirmation.getByRole('heading', { name: '工费管理' })).toBeVisible()
  await expect(confirmation.getByRole('heading', { name: '报价明细' })).toBeVisible()
  await expect(confirmation.getByRole('region', { name: '报价明细' })).toContainText('银价：15.5')
  await expect(productInfo.getByRole('heading', { name: '报价明细' })).toHaveCount(0)
  await expect(confirmation.locator('[data-labor-fee-total]')).toHaveCount(0)
  await expect(confirmation.locator('#labor-fee-total-detail')).toHaveCount(0)
  await expect(confirmation.getByText('3200')).toBeVisible()
  await expect(confirmation.getByText('1280')).toBeVisible()
  await expect(confirmation.getByText('核定工费', { exact: true })).toBeVisible()
  await expect(confirmation.locator('input, textarea')).toHaveCount(0)

  const requirements = detail.getByLabel('生产要求')
  await expect(requirements).toHaveValue('合同详情页生产要求测试')
  await expect(requirements).not.toBeEditable()
  await expect(detail.getByRole('dialog', { name: '生产要求' })).toHaveCount(0)

  const panel = detail.getByRole('complementary', { name: '评论区' })
  await expect(panel).toBeVisible()
  if ((detail.viewportSize()?.width ?? 1280) >= 1280) {
    await expectDockedCommentPanel(detail)
  }
  await expect(panel.getByText('报价员可见备注')).toBeVisible()
  await expect(panel.getByText('业务备注')).toHaveCount(0)
  await expect(panel.getByText('跟单备注')).toHaveCount(0)
  await expect(panel.getByRole('button', { name: '发送评论' })).toBeDisabled()

  await expect(detail.getByRole('heading', { name: '操作记录' })).toBeVisible()
  await expect(detail.getByText('导出供应商合同')).toBeVisible()
  await detail.getByRole('button', { name: '返回列表' }).click()
  await expect(detail).toHaveURL(/\/supplier-contracts$/)
  await expect(detail.getByText(contractRecord.sku, { exact: true })).toBeVisible()
})

test('contract detail stays read-only when opened by record id', async ({ page }) => {
  await mockContractAuth(page)
  await page.goto('/supplier-contracts/e2e-contract-001')
  await expect(page.getByRole('heading', { name: '产品信息' })).toBeVisible()
  await expect(page.getByRole('button', { name: '返回列表' })).toBeVisible()
  await expect(page.getByRole('button', { name: '切换工作台' })).toHaveCount(0)
  await expect(page.locator('#labor-product-info textarea')).not.toBeEditable()
  await expect(page.getByRole('button', { name: '撤回合同' })).toHaveCount(0)
  await expect(page.locator('#labor-product-info').getByLabel('品质要求', { exact: true })).toBeDisabled()
  await expect(page.getByRole('button', { name: '查看和编辑链接' })).toBeVisible()
})

test('contract export stays disabled after withdrawal until boss reapproval', async ({ page }, testInfo) => {
  await mockContractAuth(page)
  let laborStatus = '老板审核'
  let contractStatus = '已撤回'
  await page.context().route((url) => url.pathname === '/api/supplier-contracts', async (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({
      records: [{ ...contractRecord, laborStatus, contractStatus }],
      canIssueContracts: true,
      summary: { total: 1, byStatus: { [contractStatus]: 1 } }, total: 1,
    }),
  }))
  await page.goto('/supplier-contracts')
  await page.getByRole('checkbox', { name: '选择合同记录 e2e-contract-001', exact: true }).check()
  const openExport = () => page.getByRole('button', { name: '导出', exact: true }).click()
  const openSubmit = () => page.getByRole('button', { name: '提交', exact: true }).click()
  const exportButton = page.getByRole('menuitem', { name: '导出合同（不变更状态）', exact: true })
  const issueButton = page.getByRole('menuitem', { name: '下发供应商（导出文件）', exact: true })
  await openExport()
  await expect(exportButton).toBeDisabled()
  await expect(exportButton).toHaveAttribute('title', '老板已撤回审批，需等待老板再次审核通过后才能导出下发合同。')
  await openSubmit()
  await expect(issueButton).toBeDisabled()
  await expect(page.getByRole('button', { name: '撤回合同' })).toHaveCount(0)
  await page.screenshot({ path: `.tmp/contract-withdrawn-export-disabled-${testInfo.project.name}.png`, fullPage: true })

  laborStatus = '审核通过'
  contractStatus = '已变更'
  await page.reload()
  const selection = page.getByRole('checkbox', { name: '选择合同记录 e2e-contract-001', exact: true })
  await selection.check()
  await openExport()
  await expect(exportButton).toBeEnabled()
  await openSubmit()
  await expect(issueButton).toBeEnabled()
})
