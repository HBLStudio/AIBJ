import { expect, test, type Page } from '@playwright/test'
import { expectDockedCommentPanel } from './mockComments'

const salesUser = {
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
  inputs: { material: 'S925', fields: { 材质: 'S925', 款式: '戒指' }, rows: [] },
}

const quotePayload = {
  feishuRecordId: 'e2e-quote-001',
  localId: 'e2e-local-001',
  item: 'E2E 测试戒指',
  style: '戒指',
  customer: '测试客户',
  material: 'S925',
  amount: '¥0.00',
  status: '业务确认',
  image: null,
  images: [],
  submittedAt: '2026-09-01T09:00:00.000Z',
  description: '评论编辑测试记录',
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

const ownComment = {
  id: 'e2e-comment-own',
  authorName: '测试业务员',
  authorUnionId: 'e2e-sales-union',
  authorAvatarUrl: null,
  body: '可以再改',
  commentType: 'general',
  createdAt: '2026-09-17T01:00:00.000Z',
  attachments: [{ id: 'asset-1', name: '备注图.png', contentType: 'image/png', url: '/api/quotes/e2e-local-001/comments/assets/asset-1' }],
  mentions: [],
}

const approvalComment = {
  id: 'e2e-comment-approval',
  authorName: '测试业务员',
  authorUnionId: 'e2e-sales-union',
  authorAvatarUrl: null,
  body: '退回原因',
  commentType: 'general',
  approvalAction: 'return',
  approvalLabel: '退回业务',
  createdAt: '2026-09-17T01:01:00.000Z',
  attachments: [],
  mentions: [],
}

const otherComment = {
  id: 'e2e-comment-other',
  authorName: '测试报价员',
  authorUnionId: 'e2e-quoter-union',
  authorAvatarUrl: null,
  body: '别人的评论',
  commentType: 'general',
  createdAt: '2026-09-17T01:02:00.000Z',
  attachments: [],
  mentions: [],
}

async function mockQuoteDetail(page: Page, identity = salesUser) {
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(identity) }))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes/e2e-local-001', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quotePayload) }))
  await page.route('**/api/quotes/e2e-quote-001/detail-rows', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ initialized: true, rows: [] }) }))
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
  await page.route('**/api/quotes/*/comments/mention-candidates**', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ users: [] }) })
  })
}

test('own comments can be edited from the context menu and show the modified mark', async ({ page }) => {
  let putBody: string | null = null
  await mockQuoteDetail(page)
  await page.route(/\/api\/quotes\/[^/]+\/comments\/e2e-comment-own$/, async (route) => {
    if (route.request().method() === 'PUT') {
      putBody = route.request().postData() ?? ''
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          comment: {
            ...ownComment,
            body: '已经改过',
            editedAt: '2026-09-17T02:10:00.000Z',
            attachments: [],
          },
        }),
      })
      return
    }
    await route.fallback()
  })
  await page.route(/\/api\/quotes\/[^/]+\/comments(?:\?.*)?$/, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ comments: [ownComment, approvalComment, otherComment] }) })
  })
  await page.goto('/quotes/e2e-local-001')
  const panel = await expectDockedCommentPanel(page)
  const ownCard = panel.locator('article[data-comment-id="e2e-comment-own"]')
  await ownCard.locator('[data-comment-body]').click({ button: 'right' })
  const menu = page.getByRole('menu', { name: '评论操作' })
  await expect(menu.getByRole('menuitem', { name: '编辑' })).toBeVisible()
  await expect(menu.getByRole('menuitem', { name: '撤回' })).toBeVisible()
  await menu.getByRole('menuitem', { name: '编辑' }).click()
  await expect(panel.getByText('正在修改评论')).toBeVisible()
  await expect(panel.getByRole('button', { name: '评论类型' })).toHaveCount(0)
  await expect(panel.getByRole('button', { name: '放大查看备注图.png' })).toBeVisible()
  const editor = panel.locator('[contenteditable="true"]')
  await expect(editor).toContainText('可以再改')
  await editor.fill('已经改过')
  await panel.getByRole('button', { name: '提交修改' }).click()
  await expect(ownCard).toHaveAttribute('data-comment-state', 'edited')
  await expect(ownCard.getByText('已经改过')).toBeVisible()
  await expect(ownCard.getByText(/修改于 2026-09-17/)).toBeVisible()
  await expect(panel.getByRole('button', { name: '评论类型' })).toBeVisible()
  expect(putBody).toContain('keepAttachmentIds')
})

test('own comments can be withdrawn and stay marked for the author', async ({ page }) => {
  await mockQuoteDetail(page)
  await page.route(/\/api\/quotes\/[^/]+\/comments\/e2e-comment-own\/withdraw$/, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        comment: {
          ...ownComment,
          withdrawnAt: '2026-09-17T02:20:00.000Z',
          attachments: ownComment.attachments,
        },
      }),
    })
  })
  await page.route(/\/api\/quotes\/[^/]+\/comments(?:\?.*)?$/, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ comments: [ownComment, approvalComment] }) })
  })
  await page.goto('/quotes/e2e-local-001')
  const panel = await expectDockedCommentPanel(page)
  const ownCard = panel.locator('article[data-comment-id="e2e-comment-own"]')
  await ownCard.click({ button: 'right' })
  await page.getByRole('menuitem', { name: '撤回' }).click()
  await expect(ownCard).toHaveAttribute('data-comment-state', 'withdrawn')
  await expect(ownCard.getByText('已撤回')).toBeVisible()
  await expect(ownCard.getByText(/撤回时间：2026-09-17 10:20/)).toBeVisible()
})

test('a super admin opening the quote can read a withdrawn comment with its withdrawal time', async ({ page }) => {
  await mockQuoteDetail(page, { user: { ...salesUser.user, unionId: 'e2e-admin', roles: [{ code: 'super_admin', name: '超级管理员' }] } })
  const withdrawn = { ...otherComment, withdrawnAt: '2026-09-17T02:20:00.000Z' }
  await page.route('**/api/quotes/*/comments', (route) => route.fulfill({ json: { comments: [withdrawn] } }))
  await page.goto('/quotes/e2e-local-001')
  const panel = await expectDockedCommentPanel(page)
  const card = panel.locator('[data-comment-state="withdrawn"]')
  await expect(card.getByText('测试报价员')).toBeVisible()
  await expect(card.getByText('别人的评论')).toBeVisible()
  await expect(card.getByText('已撤回')).toBeVisible()
  await expect(card.getByText(/撤回时间：2026-09-17 10:20/)).toBeVisible()
  await card.click({ button: 'right' })
  await expect(page.getByRole('menu', { name: '评论操作' })).toHaveCount(0)
})

test('copied sync notes can be edited and withdrawn by their author', async ({ page }) => {
  await mockQuoteDetail(page)
  const copiedNote = {
    ...ownComment,
    id: 'e2e-comment-synced',
    body: '同步来的报价员备注',
    commentType: 'quoter_note',
    sourceKey: 'quote_sync:quote:original',
    attachments: [],
  }
  await page.route(/\/api\/quotes\/[^/]+\/comments\/e2e-comment-synced(?:\/withdraw)?$/, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ comment: {
        ...copiedNote,
        body: '目标记录上改过的备注',
        ...(route.request().url().endsWith('/withdraw')
          ? { withdrawnAt: '2026-09-17T02:20:00.000Z' }
          : { editedAt: '2026-09-17T02:10:00.000Z' }),
      } }),
    })
  })
  await page.route(/\/api\/quotes\/[^/]+\/comments(?:\?.*)?$/, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ comments: [copiedNote] }) })
  })
  await page.goto('/quotes/e2e-local-001')
  const panel = await expectDockedCommentPanel(page)
  const card = panel.locator('article[data-comment-id="e2e-comment-synced"]')
  await expect(card.getByRole('button', { name: '设为仅自己可见' })).toHaveCount(0)
  await card.click({ button: 'right' })
  await page.getByRole('menuitem', { name: '编辑' }).click()
  const editor = panel.locator('[contenteditable="true"]')
  await expect(editor).toContainText('同步来的报价员备注')
  await editor.fill('目标记录上改过的备注')
  await panel.getByRole('button', { name: '提交修改' }).click()
  await expect(card).toHaveAttribute('data-comment-state', 'edited')
  await expect(card.getByText('目标记录上改过的备注')).toBeVisible()
  await card.click({ button: 'right' })
  await page.getByRole('menuitem', { name: '撤回' }).click()
  await expect(card).toHaveAttribute('data-comment-state', 'withdrawn')
})

test('approval and other authors comments do not open the edit menu', async ({ page }) => {
  await mockQuoteDetail(page)
  await page.route(/\/api\/quotes\/[^/]+\/comments(?:\?.*)?$/, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ comments: [approvalComment, otherComment] }) })
  })
  await page.goto('/quotes/e2e-local-001')
  const panel = await expectDockedCommentPanel(page)
  await panel.locator('article').filter({ hasText: '退回原因' }).click({ button: 'right' })
  await expect(page.getByRole('menu', { name: '评论操作' })).toHaveCount(0)
  await panel.locator('article').filter({ hasText: '别人的评论' }).click({ button: 'right' })
  await expect(page.getByRole('menu', { name: '评论操作' })).toHaveCount(0)
})
