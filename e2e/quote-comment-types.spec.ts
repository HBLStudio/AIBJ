import { expect, test, type Page } from '@playwright/test'
import { expectCommentBodyUnclipped, expectDockedCommentPanel } from './mockComments'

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

const quoterUser = {
  user: {
    ...salesUser.user,
    unionId: 'e2e-quoter-union',
    name: '测试报价员',
    email: 'quoter@example.com',
    roles: [{ code: 'quoter', name: '报价员' }],
  },
}

const adminActingAsQuoter = {
  user: {
    unionId: 'e2e-admin-union',
    name: '测试管理员',
    enName: null,
    email: 'admin@example.com',
    avatarUrl: null,
    roles: [
      { code: 'super_admin', name: '超级管理员' },
      { code: 'quoter', name: '报价员' },
    ],
    actingRoleCode: 'quoter',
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
  description: '评论类型测试记录',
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

async function mockQuoteDetail(page: Page, user = salesUser) {
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(user) }))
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

test('sales comment type dropdown has ordinary and private, not quoter notes', async ({ page }) => {
  await mockQuoteDetail(page)
  await page.route(/\/api\/quotes\/[^/]+\/comments(?:\?.*)?$/, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ comments: [] }) })
  })
  await page.goto('/quotes/e2e-local-001')
  const panel = await expectDockedCommentPanel(page)
  await panel.getByRole('button', { name: '评论类型' }).click()
  const menu = page.getByRole('listbox', { name: '评论类型' })
  await expect(menu.getByRole('option', { name: '普通评论' })).toBeVisible()
  await expect(menu.getByRole('option', { name: '私密评论' })).toBeVisible()
  await expect(menu.getByRole('option', { name: /报价员备注/ })).toHaveCount(0)
  await expect(menu.getByRole('option', { name: /供应商备注/ })).toHaveCount(0)
  await expect(menu.getByText('能打开这条记录的人可见')).toHaveCount(0)
  await expect(menu.getByText('仅自己和超级管理员可见')).toHaveCount(0)
})

test('keeps comment composer actions in the viewport with the acting-role banner', async ({ page }) => {
  await mockQuoteDetail(page, adminActingAsQuoter)
  await page.route(/\/api\/quotes\/[^/]+\/comments(?:\?.*)?$/, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        comments: [{
          id: 'e2e-comment-banner',
          authorName: '测试管理员',
          authorUnionId: 'e2e-admin-union',
          authorAvatarUrl: null,
          body: '111',
          commentType: 'private',
          createdAt: '2026-09-07T02:40:58.000Z',
          attachments: [],
          mentions: [],
        }],
      }),
    })
  })
  await page.goto('/quotes/e2e-local-001')
  await expect(page.getByText('当前身份为“测试管理员 · 报价员”')).toBeVisible()
  const panel = await expectDockedCommentPanel(page)
  await expect(panel.getByText('111')).toBeVisible()
  await expect(panel.getByRole('button', { name: '评论类型' })).toBeVisible()
  await expect(panel.getByRole('button', { name: '发送评论' })).toBeVisible()
})

test('quoter comment type dropdown includes quoter notes', async ({ page }) => {
  await mockQuoteDetail(page, quoterUser)
  await page.route(/\/api\/quotes\/[^/]+\/comments(?:\?.*)?$/, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ comments: [] }) })
  })
  await page.goto('/quotes/e2e-local-001')
  const panel = await expectDockedCommentPanel(page)
  const trigger = panel.getByRole('button', { name: '评论类型' })
  const triggerBox = await trigger.boundingBox()
  expect(triggerBox, 'type trigger should render').toBeTruthy()
  expect(triggerBox!.height, 'type trigger should stay on one line').toBeLessThanOrEqual(36)
  await trigger.click()
  const menu = page.getByRole('listbox', { name: '评论类型' })
  await expect(menu.getByRole('option', { name: '普通评论' })).toBeVisible()
  await expect(menu.getByRole('option', { name: '报价员备注' })).toBeVisible()
  await expect(menu.getByRole('option', { name: '供应商备注' })).toBeVisible()
  await expect(menu.getByRole('option', { name: '私密评论' })).toBeVisible()
  await expect(menu.getByText('该报价的业务员、报价员和超级管理员可见')).toHaveCount(0)
  for (const name of ['普通评论', '报价员备注', '供应商备注', '私密评论']) {
    const option = menu.getByRole('option', { name })
    await expect.poll(async () => option.evaluate((element) => {
      const label = element.querySelector('span')
      return Boolean(label) && label!.getClientRects().length === 1 && element.scrollWidth <= element.clientWidth + 1
    })).toBe(true)
  }
})

test('quoter can send a supplier note', async ({ page }) => {
  let postedType: string | null = null
  await mockQuoteDetail(page, quoterUser)
  await page.route(/\/api\/quotes\/[^/]+\/comments(?:\?.*)?$/, async (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postData() ?? ''
      const match = body.match(/name="commentType"[\s\S]*?\r?\n\r?\n([^\r\n-]+)/)
      postedType = match?.[1]?.trim() ?? null
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          comment: {
            id: 'e2e-comment-supplier',
            authorName: '测试报价员',
            authorUnionId: 'e2e-quoter-union',
            authorAvatarUrl: null,
            body: '给供应商看的备注',
            commentType: 'supplier_note',
            createdAt: '2026-09-15T09:05:00.000Z',
            attachments: [],
            mentions: [],
          },
        }),
      })
      return
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ comments: [] }) })
  })
  await page.goto('/quotes/e2e-local-001')
  const panel = await expectDockedCommentPanel(page)
  await panel.getByRole('button', { name: '评论类型' }).click()
  await page.getByRole('option', { name: '供应商备注' }).click()
  await expect(panel.getByRole('button', { name: '评论类型' })).toHaveText(/供应商备注/)
  await panel.locator('[contenteditable="true"]').fill('给供应商看的备注')
  await panel.getByRole('button', { name: '发送评论' }).click()
  await expect(panel.getByText('给供应商看的备注')).toBeVisible()
  await expect(panel.getByRole('article').getByText('供应商备注')).toBeVisible()
  expect(postedType).toBe('supplier_note')
})

test('long comment URLs wrap inside the comment card', async ({ page }) => {
  const longUrl = 'https://detail.1688.com/offer/1008718753676.htm?spm=a26352.13672862.offerlist.18.29a21e62yO0cdcC964bade9319a6e3b20b1aabbf8c8-S02&forcePC=1789353078482'
  await mockQuoteDetail(page)
  await page.route(/\/api\/quotes\/[^/]+\/comments(?:\?.*)?$/, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        comments: [{
          id: 'e2e-comment-url',
          authorName: '龙佩玲',
          authorUnionId: 'e2e-sales-union',
          authorAvatarUrl: null,
          body: `单孔莫桑石 参考链接：\n${longUrl}`,
          commentType: 'general',
          createdAt: '2026-09-14T02:47:20.000Z',
          attachments: [],
          mentions: [],
        }],
      }),
    })
  })
  await page.goto('/quotes/e2e-local-001')
  const panel = await expectDockedCommentPanel(page)
  const card = panel.locator('article').filter({ hasText: '单孔莫桑石' })
  const body = card.locator('[data-comment-body]')
  await expect(body).toContainText(longUrl)
  await expect.poll(async () => body.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true)
  await expect.poll(async () => card.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true)
  const panelBox = await panel.boundingBox()
  const cardBox = await card.boundingBox()
  expect(panelBox).toBeTruthy()
  expect(cardBox).toBeTruthy()
  expect(cardBox!.x + cardBox!.width).toBeLessThanOrEqual(panelBox!.x + panelBox!.width + 1)
})

test('keeps stacked comment bodies visible instead of clipping them', async ({ page }) => {
  const comments = [
    { body: '测试', commentType: 'general' },
    { body: '11', commentType: 'general' },
    { body: '22', commentType: 'general' },
    { body: '222', commentType: 'quoter_note' },
    { body: '111', commentType: 'general' },
    { body: '0111', commentType: 'general' },
    { body: '0', commentType: 'general' },
    { body: '1', commentType: 'general' },
    { body: '1', commentType: 'general' },
    { body: '1', commentType: 'general' },
    { body: '1', commentType: 'general' },
    { body: '末条评论', commentType: 'general' },
  ].map((item, index) => ({
    id: `e2e-comment-stack-${index}`,
    authorName: '黄彬琳',
    authorUnionId: 'e2e-quoter-union',
    authorAvatarUrl: null,
    body: item.body,
    commentType: item.commentType,
    createdAt: `2026-09-11T03:02:${String(index).padStart(2, '0')}.000Z`,
    attachments: [],
    mentions: [],
  }))
  await mockQuoteDetail(page, quoterUser)
  await page.route(/\/api\/quotes\/[^/]+\/comments(?:\?.*)?$/, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ comments }) })
  })
  await page.goto('/quotes/e2e-local-001')
  const panel = await expectDockedCommentPanel(page)
  await expectCommentBodyUnclipped(panel, '测试')
  await expectCommentBodyUnclipped(panel, '222')
  await expect(panel.getByText('报价员备注')).toBeVisible()
  await expectCommentBodyUnclipped(panel, '末条评论')
})

test('sends a private comment and can later privatize an ordinary one', async ({ page }) => {
  let postedType: string | null = null
  let patchedType: string | null = null
  const comments = [{
    id: 'e2e-comment-own',
    authorName: '测试业务员',
    authorUnionId: 'e2e-sales-union',
    authorAvatarUrl: null,
    body: '先发一条普通评论',
    commentType: 'general',
    createdAt: '2026-09-01T09:01:00.000Z',
    attachments: [],
    mentions: [],
  }]
  await mockQuoteDetail(page)
  await page.route(/\/api\/quotes\/[^/]+\/comments\/[^/?]+$/, async (route) => {
    if (route.request().method() !== 'PATCH') return route.fallback()
    patchedType = (route.request().postDataJSON() as { commentType?: string }).commentType ?? null
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        comment: { ...comments[0], commentType: 'private' },
      }),
    })
  })
  await page.route(/\/api\/quotes\/[^/]+\/comments(?:\?.*)?$/, async (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postData() ?? ''
      const match = body.match(/name="commentType"[\s\S]*?\r?\n\r?\n([^\r\n-]+)/)
      postedType = match?.[1]?.trim() ?? null
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          comment: {
            id: 'e2e-comment-private',
            authorName: '测试业务员',
            authorUnionId: 'e2e-sales-union',
            authorAvatarUrl: null,
            body: '这条仅自己可见',
            commentType: 'private',
            createdAt: '2026-09-01T09:05:00.000Z',
            attachments: [],
            mentions: [],
          },
        }),
      })
      return
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ comments }) })
  })

  await page.goto('/quotes/e2e-local-001')
  const panel = await expectDockedCommentPanel(page)
  await expect(panel.getByText('先发一条普通评论')).toBeVisible()
  await panel.getByRole('button', { name: '设为仅自己可见' }).click()
  await expect(panel.getByText('私密评论')).toBeVisible()
  expect(patchedType).toBe('private')

  await panel.getByRole('button', { name: '评论类型' }).click()
  await page.getByRole('option', { name: /私密评论/ }).click()
  await expect(panel.getByRole('button', { name: '评论类型' })).toHaveText(/私密评论/)
  await panel.locator('[contenteditable="true"]').fill('这条仅自己可见')
  await panel.getByRole('button', { name: '发送评论' }).click()
  await expect(panel.getByText('这条仅自己可见')).toBeVisible()
  expect(postedType).toBe('private')
})
