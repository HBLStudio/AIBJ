import { expect, test, type Page } from '@playwright/test'
import { expectDockedCommentPanel } from './mockComments'

const userPayload = {
  user: {
    unionId: 'e2e-quoter-union',
    name: '测试报价员',
    enName: null,
    email: 'quoter@example.com',
    avatarUrl: null,
    roles: [{ code: 'quoter', name: '报价员' }],
  },
}

const laborDetail = {
  id: 'e2e-labor-local-001',
  productionQuoteId: 'e2e-pq-001',
  feishuRecordId: 'e2e-labor-001',
  productionRecordId: 'prod-001',
  sku: 'GZR1127-14K-50-2.5U',
  relatedQuoteId: 'recvRelatedQuote',
  quantity: '15',
  productionRequirements: '工费评论编辑测试',
  image: null,
  supplierName: '测试供应商',
  laborType: '原始工费',
  laborStatus: '报价处理',
  contractStatus: '未下发',
  quoter: { unionId: 'e2e-quoter-union', name: '测试报价员' },
  salesperson: { unionId: 'e2e-sales-union', name: '测试业务员' },
  follower: { unionId: 'e2e-follow-union', name: '测试跟单员' },
  purchaser: { unionId: 'e2e-purchaser-union', name: '测试采购员' },
  finalAmount: 1280,
  syncStatus: 'synced',
  updatedAt: '2026-09-08T02:00:00.000Z',
  salesPrice: '3200',
  customerPlateFee: '80',
  finalPrice: null,
  finalPlateFee: null,
  qualityRequirement: '普通品质',
  laborFee: '1280',
  supplierPlateFee: '50',
  expectedWarehouseTime: '2026-09-20T00:00:00.000Z',
  orderType: '大货',
  followerNote: null,
  businessNote: null,
  quoteInfo: '采购成本：81.5',
  material: 'S925',
  style: '套链（链条+吊坠）',
  specification: '',
  silverPrice: '',
  semiFinishedWeight: '',
  castingWeight: '9.2g',
  productImages: [],
  packagingImages: [],
  logoImages: [],
  cadImages: [],
}

const relatedQuoteComment = {
  id: 'e2e-comment-related',
  authorName: '测试报价员',
  authorUnionId: 'e2e-quoter-union',
  authorAvatarUrl: null,
  body: '关联报价私密备注',
  commentType: 'private' as const,
  source: 'quote' as const,
  createdAt: '2026-09-16T09:41:21.000Z',
  attachments: [{ id: 'asset-1', name: '手写.jpg', contentType: 'image/jpeg', url: '/api/labor-fee-confirmations/e2e-labor-001/comments/assets/asset-1' }],
  mentions: [],
}

const laborComment = {
  id: 'e2e-comment-labor',
  authorName: '测试报价员',
  authorUnionId: 'e2e-quoter-union',
  authorAvatarUrl: null,
  body: '工费自己的评论',
  commentType: 'general' as const,
  source: 'labor' as const,
  createdAt: '2026-09-16T10:00:00.000Z',
  attachments: [],
  mentions: [],
}

async function mockLaborDetail(page: Page) {
  const context = page.context()
  await context.route('**/api/auth/me', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(userPayload),
  }))
  await context.route('**/api/labor-fee-confirmations?*', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ records: [laborDetail], summary: { total: 1, byStatus: { 报价处理: 1 } } }),
  }))
  await context.route('**/api/labor-fee-confirmations/e2e-labor-001', async (route) => {
    if (route.request().url().includes('/e2e-labor-001/')) return route.fallback()
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(laborDetail) })
  })
  await context.route('**/api/labor-fee-confirmations/e2e-labor-001/detail-rows**', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ initialized: true, rows: [] }),
  }))
  await context.route('**/api/labor-fee-confirmations/e2e-labor-001/operation-records', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ records: [] }),
  }))
  await context.route('**/api/labor-fee-confirmations/e2e-labor-001/comments/mention-candidates**', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ users: [] }),
  }))
  await context.route('**/api/silver-prices', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ active: null, periods: [] }),
    })
  })
  await context.route('**/api/workflow/next**', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ recordId: null }),
  }))
}

test('related quote comments can be edited from the labor detail context menu', async ({ page }) => {
  let putUrl: string | null = null
  await mockLaborDetail(page)
  await page.route(/\/api\/labor-fee-confirmations\/[^/]+\/comments\/e2e-comment-related$/, async (route) => {
    if (route.request().method() === 'PUT') {
      putUrl = route.request().url()
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          comment: {
            ...relatedQuoteComment,
            body: '已经改过关联报价评论',
            editedAt: '2026-09-24T02:10:00.000Z',
            attachments: relatedQuoteComment.attachments,
          },
        }),
      })
      return
    }
    await route.fallback()
  })
  await page.route(/\/api\/labor-fee-confirmations\/[^/]+\/comments(?:\?.*)?$/, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ comments: [relatedQuoteComment, laborComment] }),
    })
  })
  await page.goto('/labor-fee/e2e-labor-001')
  const panel = await expectDockedCommentPanel(page)
  const relatedCard = panel.locator('article[data-comment-id="e2e-comment-related"]')
  await expect(relatedCard.getByText('关联报价', { exact: true })).toBeVisible()
  await relatedCard.click({ button: 'right' })
  const menu = page.getByRole('menu', { name: '评论操作' })
  await expect(menu.getByRole('menuitem', { name: '编辑' })).toBeVisible()
  await expect(menu.getByRole('menuitem', { name: '撤回' })).toBeVisible()
  await menu.getByRole('menuitem', { name: '编辑' }).click()
  await expect(panel.getByText('正在修改评论')).toBeVisible()
  const editor = panel.locator('[contenteditable="true"]')
  await expect(editor).toContainText('关联报价私密备注')
  await editor.fill('已经改过关联报价评论')
  await panel.getByRole('button', { name: '提交修改' }).click()
  await expect(relatedCard).toHaveAttribute('data-comment-state', 'edited')
  await expect(relatedCard.getByText('已经改过关联报价评论')).toBeVisible()
  await expect(relatedCard.getByText('关联报价', { exact: true })).toBeVisible()
  expect(putUrl).toContain('/comments/e2e-comment-related')
})

test('related quote comments can be withdrawn from the labor detail context menu', async ({ page }) => {
  await mockLaborDetail(page)
  await page.route(/\/api\/labor-fee-confirmations\/[^/]+\/comments\/e2e-comment-related\/withdraw$/, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        comment: {
          ...relatedQuoteComment,
          withdrawnAt: '2026-09-24T02:20:00.000Z',
        },
      }),
    })
  })
  await page.route(/\/api\/labor-fee-confirmations\/[^/]+\/comments(?:\?.*)?$/, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ comments: [relatedQuoteComment] }),
    })
  })
  await page.goto('/labor-fee/e2e-labor-001')
  const panel = await expectDockedCommentPanel(page)
  const relatedCard = panel.locator('article[data-comment-id="e2e-comment-related"]')
  await relatedCard.click({ button: 'right' })
  await page.getByRole('menuitem', { name: '撤回' }).click()
  await expect(relatedCard).toHaveAttribute('data-comment-state', 'withdrawn')
  await expect(relatedCard.getByText('已撤回')).toBeVisible()
})
