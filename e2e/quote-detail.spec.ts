import { expect, test, type Page, type Request } from '@playwright/test'
import { makePng } from '../shared/test-image-bytes'
import { expectFieldValue, selectFieldValue } from './fieldSelect'
import { closeHeaderInbox, openHeaderInbox } from './headerInbox'
import { expectDockedCommentPanel, mockEmptyQuoteComments } from './mockComments'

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

const quoterPayload = {
  user: {
    ...userPayload.user,
    unionId: 'e2e-quoter-union',
    name: '测试报价员',
    email: 'quoter@example.com',
    roles: [{ code: 'quoter', name: '报价员' }],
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
  description: '详情保存测试记录',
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

const quoteImagePixel = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

async function readForm(request: Request) {
  return new globalThis.Request('http://localhost', { method: 'POST', headers: request.headers(), body: new Uint8Array(request.postDataBuffer()!) }).formData()
}

test('switches quote product and CAD images under the same preview, like labor details', async ({ page }, testInfo) => {
  if (testInfo.project.name === 'desktop') await page.setViewportSize({ width: 1600, height: 960 })
  const pixel = quoteImagePixel
  const cadSvg = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="520" height="400" viewBox="0 0 520 400"><rect width="520" height="400" fill="#fff"/><g fill="none" stroke="#335c60" stroke-width="2"><circle cx="260" cy="210" r="93"/><circle cx="260" cy="210" r="82"/><path d="M222 130l18-36h40l18 36M167 326h186m-186-8v16m186-16v16m30-217v186m-8-186h16m-16 186h16"/></g><text x="260" y="359" text-anchor="middle" fill="#335c60" font-size="18">⌀ 18 mm</text></svg>')}`
  let imageWrites = 0
  await page.route('**/api/auth/me', (route) => route.fulfill({ json: userPayload }))
  await page.route('**/api/quotes/events', (route) => route.fulfill({ contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes/e2e-quote-001/detail-rows', (route) => route.fulfill({ json: { initialized: true, rows: [] } }))
  await page.route('**/api/quotes/e2e-quote-001/operation-records?*', (route) => route.fulfill({ json: { records: [] } }))
  await page.route('**/api/quotes/e2e-quote-001/pricing-inputs**', (route) => route.fulfill({ json: {
    semiFinishedWeight: '', silverPrice: '', silverPriceSource: 'auto', goldPrice: '', quoteQuantity: '', links: [], activeSilverPrice: null,
    calculation, canEdit: true, canEditLinks: false, canEditGoldPrice: false, canManageSilverPrice: false, showLinks: true, showSemiFinishedWeight: true, showSilverPrice: true, showGoldPrice: false,
  } }))
  await page.route('**/api/quotes/e2e-quote-001/images', (route) => {
    imageWrites += 1
    return route.abort()
  })
  await page.route('**/api/quotes/e2e-quote-001', (route) => route.fulfill({ json: {
    ...quotePayload, canEditImages: true, image: pixel, images: [{ url: pixel, name: '产品图.png' }],
    cadImages: [{ url: `${pixel}#drawing`, name: 'CAD图原件.png' }, { url: cadSvg, name: 'CAD图侧面.svg' }],
  } }))
  await page.goto('/quotes/e2e-quote-001')
  const tabs = page.getByRole('tablist', { name: '报价图片分类' })
  const productTab = tabs.getByRole('tab', { name: '产品图', exact: true })
  const cadTab = tabs.getByRole('tab', { name: 'CAD图 2', exact: true })
  const productPreview = page.getByRole('region', { name: '产品图片预览', exact: true })
  const cadPreview = page.getByRole('region', { name: 'CAD图预览', exact: true })
  const viewer = page.getByRole('dialog').filter({ has: page.getByRole('button', { name: '关闭图片预览', exact: true }) })
  await expect(productTab).toHaveAttribute('aria-selected', 'true')
  await expect(productPreview.getByRole('img', { name: '产品图.png' })).toBeVisible()
  await expect(page.getByRole('button', { name: '添加产品图片' })).toBeVisible()
  await expect(page.getByRole('button', { name: /查看CAD图（/ })).toHaveCount(0)
  await tabs.scrollIntoViewIfNeeded()
  const productBounds = await productPreview.boundingBox()
  const tabBounds = await tabs.boundingBox()
  expect(productBounds).not.toBeNull()
  expect(tabBounds).not.toBeNull()
  expect(tabBounds!.y).toBeGreaterThanOrEqual(productBounds!.y + productBounds!.height)
  expect(tabBounds!.x).toBeCloseTo(productBounds!.x, 0)
  expect(tabBounds!.width).toBeCloseTo(productBounds!.width, 0)
  const productCenter = (await productTab.boundingBox())!
  const cadCenter = (await cadTab.boundingBox())!
  expect((productCenter.x + cadCenter.x + cadCenter.width) / 2).toBeCloseTo(tabBounds!.x + tabBounds!.width / 2, 0)
  await cadTab.focus()
  await page.keyboard.press('Enter')
  await expect(cadTab).toHaveAttribute('aria-selected', 'true')
  await expect(viewer).toHaveCount(0)
  await expect(cadPreview.getByRole('img', { name: 'CAD图原件.png' })).toBeVisible()
  await expect(productPreview).toHaveCount(0)
  expect(await cadPreview.boundingBox()).toEqual(productBounds)
  await expect(page.getByRole('button', { name: '添加产品图片' })).toBeHidden()
  await expect(page.getByRole('button', { name: '替换当前产品图片' })).toBeHidden()
  await expect(page.getByRole('button', { name: '删除当前产品图片' })).toBeHidden()
  const pasteReachedPage = await page.evaluate((bytes) => {
    const clipboard = new DataTransfer()
    clipboard.items.add(new File([new Uint8Array(bytes)], 'clipboard.png', { type: 'image/png' }))
    return document.body.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: clipboard }))
  }, Array.from(makePng(64, 64)))
  expect(pasteReachedPage).toBe(true)
  await cadPreview.getByRole('button', { name: '下一张CAD图' }).click()
  await cadPreview.getByRole('button', { name: '放大查看CAD图侧面.svg' }).click()
  await expect(viewer).toHaveAccessibleName('CAD图侧面.svg')
  await expect(viewer.getByRole('img', { name: 'CAD图侧面.svg' })).toHaveAttribute('src', cadSvg)
  await expect(viewer.getByRole('img', { name: 'CAD图侧面.svg' })).toHaveJSProperty('naturalWidth', 520)
  await viewer.getByRole('button', { name: '关闭图片预览' }).click()
  await page.mouse.move(0, 0)
  await page.screenshot({ path: testInfo.outputPath('quote-cad-detail.png') })
  await productTab.click()
  await expect(productPreview.getByRole('img', { name: '产品图.png' })).toBeVisible()
  await expect(page.getByRole('button', { name: '添加产品图片' })).toBeEnabled()
  await cadTab.click()
  await expect(cadPreview.getByRole('img', { name: 'CAD图原件.png' })).toBeVisible()
  expect(imageWrites).toBe(0)
})

test('disables the empty quote CAD tab and selects CAD when it is the only image', async ({ page }) => {
  const pixel = quoteImagePixel
  await page.route('**/api/auth/me', (route) => route.fulfill({ json: userPayload }))
  await page.route('**/api/quotes/product-only', (route) => route.fulfill({ json: {
    ...quotePayload, feishuRecordId: 'product-only', image: pixel, images: [{ url: pixel, name: '产品图.png' }],
  } }))
  await page.route('**/api/quotes/cad-only', (route) => route.fulfill({ json: {
    ...quotePayload, feishuRecordId: 'cad-only', canEditImages: true,
    cadImages: [{ url: pixel, name: '单张CAD图.png' }],
  } }))
  await page.goto('/quotes/product-only')
  await expect(page.getByRole('tab', { name: '产品图', exact: true })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('tab', { name: 'CAD图（无）', exact: true })).toBeDisabled()
  await page.goto('/quotes/cad-only')
  await expect(page.getByRole('tab', { name: 'CAD图', exact: true })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('img', { name: '单张CAD图.png' })).toBeVisible()
  await page.getByRole('tab', { name: '产品图（无）', exact: true }).click()
  await expect(page.getByText('暂无产品图片', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '添加产品图片' })).toBeEnabled()
  await page.setViewportSize({ width: 375, height: 844 })
  const tabs = page.getByRole('tablist', { name: '报价图片分类' })
  await tabs.getByRole('tab', { name: 'CAD图', exact: true }).click()
  await expect(page.getByRole('img', { name: '单张CAD图.png' })).toBeVisible()
  const bounds = await tabs.boundingBox()
  expect(bounds).not.toBeNull()
  expect(bounds!.x).toBeGreaterThanOrEqual(0)
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(375)
})

test('design developer can replace CAD in quote details before submitting review', async ({ page }) => {
  const recordId = 'cad-replace-before-review'
  const image = 'data:image/png;base64,' + makePng(64, 64).toString('base64')
  let replacementSaved = false
  const developerPayload = {
    user: {
      ...userPayload.user,
      unionId: 'e2e-design-dev-union',
      name: '测试设计开发',
      roles: [{ code: 'sales', name: '业务员' }, { code: 'design_dev', name: '设计开发' }],
    },
  }
  const detailPayload = {
    ...quotePayload,
    feishuRecordId: recordId,
    localId: 'cad-local',
    canEdit: false,
    canEditImages: false,
    canEditCadImages: true,
    canEditForWorkflow: true,
    canAccessForWorkflow: true,
    image,
    images: [{ id: 'asset:product', url: image, name: '产品图.png' }],
    cadImages: [{ id: 'asset:cad-old', url: image, name: '原CAD图.png' }],
  }
  await page.route('**/api/auth/me', (route) => route.fulfill({ json: developerPayload }))
  await page.route('**/api/quotes/' + recordId + '/detail-rows', (route) => route.fulfill({ json: { initialized: true, rows: [] } }))
  await page.route('**/api/quotes/' + recordId + '/operation-records?*', (route) => route.fulfill({ json: { records: [] } }))
  await page.route('**/api/quotes/' + recordId + '/pricing-inputs**', (route) => route.fulfill({ json: {
    semiFinishedWeight: '', silverPrice: '', silverPriceSource: 'auto', goldPrice: '', quoteQuantity: '', links: [], activeSilverPrice: null,
    calculation, canEdit: false, canEditLinks: false, canEditGoldPrice: false, canManageSilverPrice: false, showLinks: true, showSemiFinishedWeight: true, showSilverPrice: true, showGoldPrice: false,
  } }))
  await page.route('**/api/quotes/' + recordId + '/cad-images', async (route) => {
    const form = await readForm(route.request())
    expect(JSON.parse(String(form.get('keep')))).toEqual([])
    expect(JSON.parse(String(form.get('insertAt')))).toEqual([0])
    expect((form.get('file') as File).name).toBe('替换CAD图.png')
    replacementSaved = true
    return route.fulfill({ json: { ...detailPayload, cadImages: [{ id: 'asset:cad-new', url: image, name: '替换CAD图.png' }] } })
  })
  await page.route('**/api/quotes/' + recordId, (route) => route.fulfill({ json: detailPayload }))
  await page.route('**/api/quotes/events', (route) => route.fulfill({ contentType: 'text/event-stream', body: '' }))

  await page.goto('/quotes/' + recordId)
  const cadTab = page.getByRole('tab', { name: 'CAD图', exact: true })
  await cadTab.click()
  await expect(page.getByRole('button', { name: '替换CAD图', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '添加产品图片', exact: true })).toBeHidden()
  await page.getByLabel('选择CAD图文件', { exact: true }).setInputFiles({
    name: '替换CAD图.png',
    mimeType: 'image/png',
    buffer: makePng(64, 64),
  })
  await expect.poll(() => replacementSaved).toBe(true)
  await expect(page.getByRole('img', { name: '替换CAD图.png', exact: true })).toBeVisible()
})

test('mobile quote detail keeps the comment panel below content without horizontal overflow', async ({ page }) => {
  for (const width of [320, 375, 390, 430]) {
    const mobilePage = await page.context().newPage()
    await mobilePage.setViewportSize({ width, height: 844 })
    await mockEmptyQuoteComments(mobilePage)
    await mobilePage.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(userPayload) }))
    await mobilePage.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
    await mobilePage.route('**/api/quotes/e2e-quote-001', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quotePayload) }))
    await mobilePage.route('**/api/quotes/e2e-quote-001/detail-rows', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ initialized: true, rows: [] }) }))
    await mobilePage.route('**/api/quotes/e2e-quote-001/pricing-inputs**', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
      semiFinishedWeight: '', silverPrice: '', silverPriceSource: 'auto', goldPrice: '', quoteQuantity: '', links: [], activeSilverPrice: null,
      calculation, canEdit: true, canEditLinks: false, canEditGoldPrice: false, canManageSilverPrice: false, showLinks: true, showSemiFinishedWeight: true, showSilverPrice: true, showGoldPrice: false,
    }) }))
    await mobilePage.route('**/api/quotes/e2e-quote-001/operation-records', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ records: [] }) }))

    await mobilePage.goto('/quotes/e2e-quote-001')
    await expect(mobilePage.getByRole('heading', { name: '产品信息' })).toBeVisible()
    await expect(mobilePage.locator('aside[aria-label="评论区"]')).toBeVisible()
    const layout = await mobilePage.evaluate(() => {
      const rect = (selector: string) => {
        const element = document.querySelector<HTMLElement>(selector)
        if (!element) return null
        const bounds = element.getBoundingClientRect()
        return { top: bounds.top, bottom: bounds.bottom, scrollWidth: element.scrollWidth, clientWidth: element.clientWidth }
      }
      return { header: rect('[data-app-header-bar]'), page: rect('[data-detail-page]'), product: rect('#quote-product-info'), comments: rect('aside[aria-label="评论区"]'), viewportWidth: document.documentElement.clientWidth, documentWidth: document.documentElement.scrollWidth }
    })
    expect(layout.header?.scrollWidth).toBeLessThanOrEqual((layout.header?.clientWidth ?? 0) + 1)
    expect(layout.page?.scrollWidth).toBeLessThanOrEqual((layout.page?.clientWidth ?? 0) + 1)
    expect(layout.comments?.top ?? -1).toBeGreaterThanOrEqual((layout.product?.bottom ?? 0) - 1)
    expect(layout.documentWidth).toBeLessThanOrEqual(layout.viewportWidth + 1)
    await mobilePage.close()
  }
})

test('shows distinct system and Bitable IDs and removes the workflow summary', async ({ page }) => {
  const bitableUrl = 'https://o5mmr8ceee.feishu.cn/base/test-base?table=test-table&record=e2e-quote-001'
  const quote = { ...quotePayload, bitableRecordUrl: bitableUrl }
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(userPayload) }))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes/e2e-quote-001', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quote) }))
  await page.route('**/api/quotes/e2e-quote-001/detail-rows', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ initialized: true, rows: [] }) }))
  await page.route('**/api/quotes/e2e-quote-001/pricing-inputs**', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ semiFinishedWeight: '', silverPrice: '', silverPriceSource: 'auto', goldPrice: '', quoteQuantity: '', links: [], activeSilverPrice: null, calculation, canEdit: true, canEditLinks: false, canEditGoldPrice: false, canManageSilverPrice: false, showLinks: true, showSemiFinishedWeight: true, showSilverPrice: true, showGoldPrice: false }) }))
  await page.route('**/api/quotes/e2e-quote-001/operation-records', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ records: [] }) }))

  await page.goto('/quotes/e2e-quote-001')
  const header = page.locator('[aria-label="当前记录信息"]')
  await expect(header).toBeVisible()
  await expect(header).toContainText('单据编号')
  await expect(header).toContainText('e2e-local-001')
  await expect(header).toContainText('飞书记录ID')
  const recordLink = header.getByRole('link', { name: '在新标签页打开多维表格记录 e2e-quote-001' })
  await expect(recordLink).toHaveAttribute('href', bitableUrl)
  await expect(recordLink).toHaveAttribute('target', '_blank')
  await expect(page.locator('[data-quote-detail-summary]')).toHaveCount(0)
})

test('shows a clickable 旧系统ID and opens the legacy quote dialog', async ({ page }) => {
  const legacyQuote = {
    ...quotePayload,
    legacySystemId: 'recLegacyE2E01',
    legacyQuoteUrl: 'https://www.u622068.nyat.app:43428/?recordId=recLegacyE2E01',
  }
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(userPayload) }))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes/e2e-quote-001', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(legacyQuote) }))
  await page.route('**/api/quotes/e2e-quote-001/detail-rows', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ initialized: true, rows: [] }) }))
  await page.route('**/api/quotes/e2e-quote-001/pricing-inputs**', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
    semiFinishedWeight: '', silverPrice: '', silverPriceSource: 'auto', goldPrice: '', quoteQuantity: '', links: [], activeSilverPrice: null,
    calculation, canEdit: true, canEditLinks: false, canEditGoldPrice: false, showLinks: true, showSemiFinishedWeight: true, showSilverPrice: true,
    showGoldPrice: false, canManageSilverPrice: false,
  }) }))
  await page.route('**/api/quotes/e2e-quote-001/operation-records', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ records: [] }) }))
  await page.route('https://www.u622068.nyat.app:43428/**', async (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>Legacy quote</title>' }))

  await page.goto('/quotes/e2e-quote-001')
  await expect(page.getByRole('heading', { name: '产品信息' })).toBeVisible()
  const header = page.getByLabel('当前记录信息', { exact: true })
  await expect(header.getByText('原报价单号', { exact: true })).toBeVisible()
  const link = header.getByRole('link', { name: 'recLegacyE2E01' })
  await expect(link).toHaveAttribute('href', 'https://www.u622068.nyat.app:43428/?recordId=recLegacyE2E01')
  await link.click()
  await expect(page.getByRole('dialog', { name: '旧系统报价 · recLegacyE2E01' })).toBeVisible()
  await expect(page.getByRole('button', { name: '关闭旧系统记录' })).toBeVisible()
})

test('saves the product description from the quote detail page', async ({ page }) => {
  let patchBody: Record<string, unknown> | null = null
  let patchAttempts = 0
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(userPayload) }))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes/e2e-local-001', async (route) => {
    if (route.request().method() === 'PATCH') {
      patchBody = route.request().postDataJSON() as Record<string, unknown>
      patchAttempts += 1
      if (patchAttempts === 1) {
        await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'quote_detail_save_failed', requestId: 'e2e-detail-request-1' }) })
        return
      }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...quotePayload, description: String(patchBody.description ?? '') }) })
      return
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quotePayload) })
  })
  await page.route('**/api/quotes/e2e-quote-001/detail-rows', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ initialized: true, rows: [] }) }))
  await page.route('**/api/quotes/e2e-quote-001/pricing-inputs**', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
    semiFinishedWeight: '', silverPrice: '', silverPriceSource: 'auto', goldPrice: '', quoteQuantity: '', links: [], activeSilverPrice: null,
    calculation, canEdit: true, canEditLinks: false, canEditGoldPrice: false, showLinks: true, showSemiFinishedWeight: true, showSilverPrice: true,
    showGoldPrice: false, canManageSilverPrice: false,
  }) }))
  await page.route('**/api/quotes/e2e-quote-001/operation-records', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ records: [] }) }))

  await page.goto('/quotes/e2e-local-001')
  await expect(page.getByRole('heading', { name: '产品信息' })).toBeVisible()
  await expect(page.getByRole('button', { name: '返回列表' })).toBeVisible()
  await expect(page.getByRole('button', { name: '切换工作台' })).toHaveCount(0)
  await expect(page.locator('[data-record-id-watermark]')).toHaveCount(0)
  const description = page.getByLabel('产品描述')
  await expect(description).toBeEditable()
  await expect(page.getByRole('dialog', { name: '产品描述' })).toHaveCount(0)
  await expect.poll(async () => (await description.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(110)
  await expect.poll(async () => (await description.boundingBox())?.height ?? 0).toBeLessThan(150)
  await description.fill(Array.from({ length: 20 }, (_, index) => `第${index + 1}行产品描述`).join('\n'))
  await expect.poll(async () => (await description.boundingBox())?.height ?? 0).toBeGreaterThan(200)
  await expect.poll(async () => (await description.boundingBox())?.height ?? 0).toBeLessThanOrEqual(280)
  await description.fill('更新后的产品描述')
  await page.locator('#quote-product-info').getByRole('button', { name: '保存' }).click()

  await expect(page.getByRole('alert').filter({ hasText: '保存报价失败' })).toBeVisible()
  await expect(page.getByRole('alert').filter({ hasText: 'e2e-detail-request-1' })).toBeVisible()
  await expect(page.getByRole('status').filter({ hasText: '后台处理中' })).toHaveCount(0)
  const inbox = await openHeaderInbox(page)
  await expect(inbox.getByRole('alert')).toContainText('e2e-detail-request-1')
  await closeHeaderInbox(page)

  await page.locator('#quote-product-info').getByRole('button', { name: '保存' }).click()
  await expect(page.getByRole('status').filter({ hasText: '报价保存成功' })).toBeVisible()
  await expect(page.getByRole('status').filter({ hasText: '产品描述保存成功' })).toHaveCount(0)
  await expect(page.getByRole('status').filter({ hasText: '后台处理中' })).toHaveCount(0)
  expect(patchAttempts).toBe(2)
  expect(patchBody).toEqual({ description: '更新后的产品描述' })
})

async function mockQuoteDetailSaveRoutes(page: Page, onPatch: (body: Record<string, unknown>) => void) {
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(userPayload) }))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes/e2e-local-001', async (route) => {
    if (route.request().method() === 'PATCH') {
      const body = route.request().postDataJSON() as Record<string, unknown>
      onPatch(body)
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...quotePayload, ...body }) })
      return
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quotePayload) })
  })
  await page.route('**/api/quotes/e2e-quote-001/detail-rows', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ initialized: true, rows: [] }) }))
  await page.route('**/api/quotes/e2e-quote-001/pricing-inputs**', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      semiFinishedWeight: '', silverPrice: '', silverPriceSource: 'auto', goldPrice: '', quoteQuantity: '', links: [], activeSilverPrice: null,
      calculation, canEdit: true, canEditLinks: false, canEditGoldPrice: false, showLinks: true, showSemiFinishedWeight: true, showSilverPrice: true,
      showGoldPrice: false, canManageSilverPrice: false,
    }),
  }))
  await page.route('**/api/quotes/e2e-quote-001/operation-records', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ records: [] }) }))
}

test('confirms before leaving quote detail with unsaved changes', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await mockQuoteDetailSaveRoutes(page, () => undefined)

  await page.goto('/quotes/e2e-local-001')
  await expect(page.getByRole('heading', { name: '产品信息' })).toBeVisible()
  await page.getByLabel('客户名称').fill('未保存客户')
  await page.getByRole('button', { name: '返回列表' }).click()

  const warning = page.getByRole('dialog', { name: '有未保存的修改' })
  await expect(warning).toBeVisible()
  await expect(warning.getByText('离开后以下内容不会保存')).toBeVisible()
  await expect(warning.getByText('客户名称', { exact: true })).toBeVisible()
  await expect(warning.getByText('1 项')).toBeVisible()
  const leaveButton = warning.getByRole('button', { name: '仍要离开' })
  await expect(leaveButton).toHaveCSS('color', 'rgb(169, 74, 54)')
  await expect(leaveButton).toHaveCSS('background-color', 'rgb(255, 255, 255)')
  await page.screenshot({ path: `outputs/quote-unsaved-dialog-${test.info().project.name}.png` })
  await expect(page).toHaveURL(/\/quotes\/e2e-local-001$/)
  await warning.getByRole('button', { name: '继续编辑' }).click()
  await expect(warning).toHaveCount(0)

  await page.getByRole('button', { name: '返回列表' }).click()
  await page.getByRole('dialog', { name: '有未保存的修改' }).getByRole('button', { name: '仍要离开' }).click()
  await expect(page).toHaveURL(/\/quotes$/)
})

test('does not auto-save quote edits until the operation setting is turned on', async ({ page }) => {
  const patches: Record<string, unknown>[] = []
  await mockQuoteDetailSaveRoutes(page, (body) => { patches.push(body) })

  await page.goto('/quotes/e2e-local-001')
  await expect(page.getByRole('heading', { name: '产品信息' })).toBeVisible()
  const customer = page.getByLabel('客户名称')
  await customer.fill('未开启自动保存的客户')
  await page.waitForTimeout(1200)
  expect(patches).toEqual([])

  await page.locator('#quote-product-info').getByRole('button', { name: '保存' }).click()
  await expect(page.getByRole('status').filter({ hasText: '报价保存成功' })).toBeVisible()
  expect(patches).toEqual([{ customer: '未开启自动保存的客户' }])
})

test('auto-saves quote edits after the operation setting is enabled', async ({ page }) => {
  const patches: Record<string, unknown>[] = []
  await mockQuoteDetailSaveRoutes(page, (body) => { patches.push(body) })

  await page.goto('/quotes/e2e-local-001')
  await expect(page.getByRole('heading', { name: '产品信息' })).toBeVisible()
  await page.goto('/settings')
  await expect(page.getByRole('checkbox', { name: '详情自动保存' })).not.toBeChecked()
  await page.getByRole('checkbox', { name: '详情自动保存' }).check()
  await page.goto('/quotes/e2e-local-001')

  await page.getByLabel('客户名称').fill('自动保存客户')
  await expect.poll(() => patches.at(-1) ?? null).toEqual({ customer: '自动保存客户' })
  await expect(page.getByRole('status').filter({ hasText: '报价保存成功' })).toHaveCount(0)
  await expect(page.locator('#quote-product-info').getByRole('button', { name: '保存' })).toBeDisabled()
})

test('auto-saving casting weight keeps the product image and pricing fields on screen', async ({ page }) => {
  const quoteWithImage = {
    ...quotePayload,
    images: [{ url: 'https://example.com/ring.png', name: '产品图', id: 'img-1' }],
    image: 'https://example.com/ring.png',
    recognitionResult: JSON.stringify({ 倒模重量: '2.4', 规格: '美码7', 品质要求: '高品质' }),
  }
  const patches: Record<string, unknown>[] = []
  let pricingLoads = 0
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(userPayload) }))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes/e2e-local-001', async (route) => {
    if (route.request().method() === 'PATCH') {
      const body = route.request().postDataJSON() as Record<string, unknown>
      patches.push(body)
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ...quoteWithImage,
          ...body,
          images: [{ url: 'https://example.com/ring-v2.png', name: '产品图', id: 'img-1' }],
          image: 'https://example.com/ring-v2.png',
        }),
      })
      return
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quoteWithImage) })
  })
  await page.route('**/api/quotes/e2e-quote-001/detail-rows', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ initialized: true, rows: [] }) }))
  await page.route('**/api/quotes/e2e-quote-001/pricing-inputs**', async (route) => {
    pricingLoads += 1
    if (pricingLoads > 1) await new Promise((resolve) => setTimeout(resolve, 400))
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        semiFinishedWeight: '0', silverPrice: '15.5', silverPriceSource: 'auto', goldPrice: '', quoteQuantity: '1', links: [], activeSilverPrice: null,
        calculation, canEdit: true, canEditLinks: false, canEditGoldPrice: false, showLinks: true, showSemiFinishedWeight: true, showSilverPrice: true,
        showGoldPrice: false, canManageSilverPrice: false,
      }),
    })
  })
  await page.route('**/api/quotes/e2e-quote-001/operation-records', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ records: [] }) }))

  await page.goto('/quotes/e2e-local-001')
  await expect(page.getByRole('heading', { name: '产品信息' })).toBeVisible()
  const productInfo = page.locator('#quote-product-info')
  await expect(productInfo.getByRole('img', { name: '产品图' })).toHaveAttribute('src', 'https://example.com/ring.png')
  await expect(productInfo.getByLabel('银价')).toBeVisible()
  await expect(page.getByText('正在加载报价输入...')).toHaveCount(0)

  await page.goto('/settings')
  await page.getByRole('checkbox', { name: '详情自动保存' }).check()
  await page.goto('/quotes/e2e-local-001')
  await expect(page.getByRole('heading', { name: '产品信息' })).toBeVisible()

  await productInfo.getByLabel('倒模重量').fill('2.5')
  await expect.poll(() => patches.at(-1) ?? null).toEqual({ castingWeight: '2.5' })
  await expect(page.getByText('正在加载报价输入...')).toHaveCount(0)
  await expect(productInfo.getByLabel('银价')).toBeVisible()
  await expect(productInfo.getByRole('img', { name: '产品图' })).toHaveAttribute('src', 'https://example.com/ring.png')
})

test('redirects a recognizing quote detail URL back to the list', async ({ page }) => {
  const recognizingQuote = {
    ...quotePayload,
    recognitionStatus: '识别中',
    recognitionStartedAt: null,
    recognitionCompletedAt: null,
  }
  await page.addInitScript(() => {
    class MockEventSource extends EventTarget {
      readonly url: string
      constructor(url: string) {
        super()
        this.url = url
        queueMicrotask(() => this.dispatchEvent(new Event('open')))
      }
      close() {}
    }
    window.EventSource = MockEventSource as unknown as typeof EventSource
  })
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(userPayload) }))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes/e2e-local-001', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(recognizingQuote) }))
  await page.route('**/api/quotes?*', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      quotes: [recognizingQuote],
      total: 1,
      summary: { all: 1, businessConfirmation: 1, quoteReview: 0, approved: 0, returned: 0 },
    }),
  }))

  await page.goto('/quotes/e2e-local-001')
  await expect(page).toHaveURL(/\/quotes$/)
  await expect(page.getByRole('heading', { name: '产品信息' })).toHaveCount(0)
  await expect(page.getByRole('status').filter({ hasText: '正在识别，完成后可打开' })).toBeVisible()
  await expect(page.locator('[data-quote-recognition-banner]')).toHaveText('本页 1 条正在识别')
})

test('keeps a read-only quote non-editable for the salesperson', async ({ page }) => {
  const readOnlyQuote = { ...quotePayload, status: '报价审核', canEdit: false }
  const readOnlyStoneRows = {
    initialized: true,
    rows: [{
      id: 'e2e-readonly-stone-row',
      groupKey: '石头明细',
      sourceType: 'custom',
      auxiliaryInfo: '石头材质：锆石',
      unitPrice: '10',
      quantity: '1',
      subtotal: '10',
      note: '',
      fieldValues: { unitPrice: '10', quantity: '1', subtotal: '10' },
    }],
  }
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(userPayload) }))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes/e2e-local-001', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(readOnlyQuote) }))
  await page.route('**/api/quotes/e2e-quote-001/detail-rows', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(readOnlyStoneRows) }))
  await page.route('**/api/quotes/e2e-quote-001/pricing-inputs**', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
    semiFinishedWeight: '', silverPrice: '', silverPriceSource: 'auto', goldPrice: '', quoteQuantity: '', links: [], activeSilverPrice: null,
    calculation, canEdit: false, canEditLinks: false, canEditGoldPrice: false, showLinks: false, showSemiFinishedWeight: false, showSilverPrice: true,
    showGoldPrice: false, canManageSilverPrice: false,
  }) }))
  await page.route('**/api/quotes/e2e-quote-001/operation-records', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ records: [] }) }))

  await page.goto('/quotes/e2e-local-001')
  await expect(page.getByRole('heading', { name: '产品信息' })).toBeVisible()
  await expect(page.getByRole('button', { name: '保存', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '复用其他报价明细', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '删除第1行' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '修改第1行明细' })).toHaveCount(0)
  const description = page.getByLabel('产品描述')
  await expect(description).toHaveValue('详情保存测试记录')
  await expect(description).not.toBeEditable()
  await expect(page.getByRole('dialog', { name: '产品描述' })).toHaveCount(0)
  await expect(page.getByRole('combobox', { name: '品质要求' })).toBeDisabled()
  await expectFieldValue(page.getByRole('combobox', { name: '品质要求' }), '高品质')
  const productInfo = page.locator('#quote-product-info')
  await expect(productInfo.getByRole('combobox', { name: '材质' })).toBeDisabled()
  await expect(productInfo.getByRole('combobox', { name: '款式' })).toBeDisabled()
  await expect(productInfo.getByLabel('倒模重量', { exact: true })).not.toBeEditable()
  await expect(productInfo.getByLabel('半成品重量', { exact: true })).toHaveCount(0)
  await expect(productInfo.getByLabel('银价', { exact: true })).not.toBeEditable()
  await expect(productInfo.getByLabel('报价数量', { exact: true })).not.toBeEditable()
  await expect(page.locator('#quote-product-info [data-workspace-action-bar]').getByRole('button', { name: '加急', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '提交审核' })).toHaveCount(0)
})

test('urgent quote detail keeps a header chip and a white product card', async ({ page }) => {
  const urgentQuote = { ...quotePayload, status: '报价审核', canEdit: false, urgentAt: '2026-09-29T01:00:00.000Z' }
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(userPayload) }))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes/e2e-local-001', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(urgentQuote) }))
  await page.route('**/api/quotes/e2e-quote-001/detail-rows', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ initialized: true, rows: [] }) }))
  await page.route('**/api/quotes/e2e-quote-001/pricing-inputs**', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
    semiFinishedWeight: '', silverPrice: '', silverPriceSource: 'auto', goldPrice: '', quoteQuantity: '', links: [], activeSilverPrice: null,
    calculation, canEdit: false, canEditLinks: false, canEditGoldPrice: false, showLinks: false, showSemiFinishedWeight: false, showSilverPrice: true,
    showGoldPrice: false, canManageSilverPrice: false,
  }) }))
  await page.route('**/api/quotes/e2e-quote-001/operation-records', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ records: [] }) }))

  await page.goto('/quotes/e2e-local-001')
  const header = page.getByLabel('当前记录信息', { exact: true })
  await expect(header.getByText('【加急】')).toBeVisible()
  await expect(header).toHaveClass(/border-border-strong/)
  await expect(header).not.toHaveClass(/bg-\[#fff5f2\]/)
  await expect(page.locator('#quote-product-info')).not.toHaveClass(/bg-\[#fff5f2\]/)
  await expect(page.locator('#quote-product-info')).not.toHaveAttribute('data-urgent')
})

test('lets the salesperson edit casting weight and quote quantity but not silver price', async ({ page }) => {
  const salesQuote = { ...quotePayload, style: '耳钉', material: 'S925', canEdit: true }
  let patchBody: Record<string, unknown> | null = null
  let pricingBody: Record<string, unknown> | null = null
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(userPayload) }))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes/e2e-local-001', async (route) => {
    if (route.request().method() === 'PATCH') {
      patchBody = route.request().postDataJSON() as Record<string, unknown>
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(salesQuote) })
      return
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(salesQuote) })
  })
  await page.route('**/api/quotes/e2e-quote-001/detail-rows', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ initialized: true, rows: [] }) }))
  await page.route('**/api/quotes/e2e-quote-001/pricing-inputs**', async (route) => {
    if (route.request().method() === 'PUT') {
      const body = route.request().postDataJSON() as Record<string, unknown>
      pricingBody = body
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
        semiFinishedWeight: '0.36', silverPrice: '16', silverPriceSource: 'auto', goldPrice: '', quoteQuantity: String(body.quoteQuantity ?? '5'), links: [], activeSilverPrice: { id: 'active', price: '16', effective_at: '2026-09-01T00:00:00.000Z', ended_at: null },
        calculation, canEdit: true, canEditLinks: false, canEditGoldPrice: false, canEditSilverPrice: false, showLinks: false, showSemiFinishedWeight: true, showSilverPrice: true,
        showGoldPrice: false, canManageSilverPrice: false,
      }) })
      return
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
      semiFinishedWeight: '0.36', silverPrice: '16', silverPriceSource: 'auto', goldPrice: '', quoteQuantity: '2', links: [], activeSilverPrice: { id: 'active', price: '16', effective_at: '2026-09-01T00:00:00.000Z', ended_at: null },
      calculation, canEdit: true, canEditLinks: false, canEditGoldPrice: false, canEditSilverPrice: false, showLinks: false, showSemiFinishedWeight: true, showSilverPrice: true,
      showGoldPrice: false, canManageSilverPrice: false,
    }) })
  })
  await page.route('**/api/quotes/e2e-quote-001/operation-records', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ records: [] }) }))

  await page.goto('/quotes/e2e-local-001')
  const productInfo = page.locator('#quote-product-info')
  await expect(productInfo.getByLabel('倒模重量', { exact: true })).toBeEditable()
  await expect(productInfo.getByLabel('半成品重量', { exact: true })).toHaveValue('0.36')
  await expect(productInfo.getByLabel('半成品重量', { exact: true })).not.toBeEditable()
  await expect(productInfo.getByLabel('银价', { exact: true })).toHaveValue('16')
  await expect(productInfo.getByLabel('银价', { exact: true })).not.toBeEditable()
  await expect(productInfo.getByLabel('报价数量', { exact: true })).toBeEditable()
  await expect(productInfo.getByRole('button', { name: '管理银价' })).toHaveCount(0)
  await expect(productInfo.getByRole('button', { name: '选择上架款K金素链' })).toHaveCount(0)
  await expect(productInfo.getByRole('button', { name: '查看和编辑链接' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '复用其他报价明细', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '保存', exact: true })).toBeVisible()
  await expect(page.locator('#quote-product-info [data-workspace-action-bar]').getByRole('button')).toHaveText(['保存', '提交审核', '加急提交'])
  await expect(page.locator('#quote-product-info [data-workspace-action-bar]').getByRole('button', { name: '提交审核' })).toHaveCSS('background-color', 'rgb(18, 122, 95)')
  await expect(page.locator('#quote-product-info [data-workspace-action-bar]').getByRole('button', { name: '保存', exact: true })).toHaveClass(/border-border-strong/)

  await productInfo.getByLabel('倒模重量', { exact: true }).fill('5')
  await productInfo.getByLabel('报价数量', { exact: true }).fill('5')
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.getByRole('status').filter({ hasText: '报价保存成功' })).toBeVisible()
  expect(patchBody).toEqual({ castingWeight: '5' })
  expect(pricingBody).toEqual({ quoteQuantity: '5' })
})

test('saves a writable quote with Ctrl+S instead of the browser save dialog', async ({ page }) => {
  const salesQuote = { ...quotePayload, style: '耳钉', material: 'S925', canEdit: true }
  let patchBody: Record<string, unknown> | null = null
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(userPayload) }))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes/e2e-local-001', async (route) => {
    if (route.request().method() === 'PATCH') {
      patchBody = route.request().postDataJSON() as Record<string, unknown>
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(salesQuote) })
      return
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(salesQuote) })
  })
  await page.route('**/api/quotes/e2e-quote-001/detail-rows', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ initialized: true, rows: [] }) }))
  await page.route('**/api/quotes/e2e-quote-001/pricing-inputs**', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
    semiFinishedWeight: '0.36', silverPrice: '16', silverPriceSource: 'auto', goldPrice: '', quoteQuantity: '2', links: [], activeSilverPrice: { id: 'active', price: '16', effective_at: '2026-09-01T00:00:00.000Z', ended_at: null },
    calculation, canEdit: true, canEditLinks: false, canEditGoldPrice: false, canEditSilverPrice: false, showLinks: false, showSemiFinishedWeight: true, showSilverPrice: true,
    showGoldPrice: false, canManageSilverPrice: false,
  }) }))
  await page.route('**/api/quotes/e2e-quote-001/operation-records', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ records: [] }) }))

  await page.goto('/quotes/e2e-local-001')
  const productInfo = page.locator('#quote-product-info')
  await expect(page.getByRole('button', { name: '保存', exact: true })).toBeDisabled()
  await page.keyboard.press('Control+s')
  await expect(page.getByRole('status').filter({ hasText: '报价保存成功' })).toHaveCount(0)
  expect(patchBody).toBeNull()

  await productInfo.getByLabel('倒模重量', { exact: true }).fill('5')
  await expect(page.getByRole('button', { name: '保存', exact: true })).toBeEnabled()
  await page.keyboard.press('Control+s')
  await expect(page.getByRole('status').filter({ hasText: '报价保存成功' })).toBeVisible()
  expect(patchBody).toEqual({ castingWeight: '5' })
})

test('lets the salesperson edit material and style when the quote is writable', async ({ page }) => {
  const salesQuote = { ...quotePayload, style: '耳钉', material: 'S925', canEdit: true }
  let currentQuote = { ...salesQuote }
  let patchBody: Record<string, unknown> | null = null
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(userPayload) }))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes/e2e-local-001', async (route) => {
    if (route.request().method() === 'PATCH') {
      const body = route.request().postDataJSON() as Record<string, unknown>
      patchBody = body
      currentQuote = {
        ...currentQuote,
        ...(typeof body.material === 'string' ? { material: body.material } : {}),
        ...(typeof body.style === 'string' ? { style: body.style } : {}),
      }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(currentQuote) })
      return
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(currentQuote) })
  })
  await page.route('**/api/quotes/e2e-quote-001/detail-rows', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ initialized: true, rows: [] }) }))
  await page.route('**/api/quotes/e2e-quote-001/pricing-inputs**', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
    semiFinishedWeight: '', silverPrice: '16', silverPriceSource: 'auto', goldPrice: '', quoteQuantity: '', links: [], activeSilverPrice: { id: 'active', price: '16', effective_at: '2026-09-01T00:00:00.000Z', ended_at: null },
    calculation, canEdit: true, canEditLinks: false, canEditGoldPrice: false, canEditSilverPrice: false, showLinks: false, showSemiFinishedWeight: true, showSilverPrice: true,
    showGoldPrice: false, canManageSilverPrice: false,
  }) }))
  await page.route('**/api/quotes/e2e-quote-001/operation-records', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ records: [] }) }))

  await page.goto('/quotes/e2e-local-001')
  const productInfo = page.locator('#quote-product-info')
  const material = productInfo.getByRole('combobox', { name: '材质' })
  const style = productInfo.getByRole('combobox', { name: '款式' })
  await expect(material).toBeEnabled()
  await expect(style).toBeEnabled()
  await selectFieldValue(material, '合金')
  await selectFieldValue(style, '戒指')
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.getByRole('status').filter({ hasText: '报价保存成功' })).toBeVisible()
  expect(patchBody).toEqual({ material: '合金', style: '戒指' })
  await expectFieldValue(material, '合金')
  await expectFieldValue(style, '戒指')
})

test('lets hoop and stud earrings add optional chain details', async ({ page }) => {
  const hoopQuote = { ...quotePayload, style: '耳圈', material: 'S925', canEdit: true }
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(userPayload) }))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes/e2e-local-001', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(hoopQuote) }))
  await page.route('**/api/quotes/e2e-quote-001/detail-rows', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ initialized: true, rows: [] }) }))
  await page.route('**/api/quotes/e2e-quote-001/pricing-inputs**', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
    semiFinishedWeight: '0.36', silverPrice: '16', silverPriceSource: 'auto', goldPrice: '', quoteQuantity: '2', links: [], activeSilverPrice: { id: 'active', price: '16', effective_at: '2026-09-01T00:00:00.000Z', ended_at: null },
    calculation, canEdit: true, canEditLinks: false, canEditGoldPrice: false, canEditSilverPrice: false, showLinks: false, showSemiFinishedWeight: true, showSilverPrice: true,
    showGoldPrice: false, canManageSilverPrice: false,
  }) }))
  await page.route('**/api/quotes/e2e-quote-001/operation-records', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ records: [] }) }))

  await page.goto('/quotes/e2e-local-001')
  await page.getByRole('heading', { name: '产品信息' }).waitFor()
  await page.getByRole('button', { name: '添加明细' }).click()
  await expect(page.getByRole('button', { name: '链条明细' })).toBeVisible()
  await expect(page.getByRole('button', { name: '配件明细' })).toBeVisible()
  await page.keyboard.press('Escape')

  const ringQuote = { ...quotePayload, style: '戒指', material: 'S925', canEdit: true }
  await page.route('**/api/quotes/e2e-local-001', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(ringQuote) }))
  await page.reload()
  await page.getByRole('heading', { name: '产品信息' }).waitFor()
  await page.getByRole('button', { name: '添加明细' }).click()
  await expect(page.getByRole('button', { name: '石头明细' })).toBeVisible()
  await expect(page.getByRole('button', { name: '链条明细' })).toHaveCount(0)
})

test('hides semi-finished weight when the style has neither chains nor accessories', async ({ page }) => {
  const ringQuote = { ...quotePayload, style: '戒指', material: 'S925', canEdit: true }
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(userPayload) }))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes/e2e-local-001', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(ringQuote) }))
  await page.route('**/api/quotes/e2e-quote-001/detail-rows', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ initialized: true, rows: [] }) }))
  await page.route('**/api/quotes/e2e-quote-001/pricing-inputs**', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
    semiFinishedWeight: '0', silverPrice: '16', silverPriceSource: 'auto', goldPrice: '', quoteQuantity: '', links: [], activeSilverPrice: { id: 'active', price: '16', effective_at: '2026-09-01T00:00:00.000Z', ended_at: null },
    calculation, canEdit: true, canEditLinks: false, canEditGoldPrice: false, canEditSilverPrice: false, showLinks: false, showSemiFinishedWeight: false, showSilverPrice: true,
    showGoldPrice: false, canManageSilverPrice: false,
  }) }))
  await page.route('**/api/quotes/e2e-quote-001/operation-records', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ records: [] }) }))

  await page.goto('/quotes/e2e-local-001')
  const productInfo = page.locator('#quote-product-info')
  await expect(productInfo.getByLabel('倒模重量', { exact: true })).toBeVisible()
  await expect(productInfo.getByLabel('半成品重量', { exact: true })).toHaveCount(0)
  await expect(productInfo.getByLabel('银价', { exact: true })).toHaveValue('16')
})

test('live-updates semi-finished weight from chain length and accessory quantity', async ({ page }) => {
  const salesQuote = { ...quotePayload, style: '素链-项链', material: 'S925', item: 'E2E 测试项链', canEdit: true }
  const chainRow = {
    id: 'e2e-weight-chain',
    groupKey: '链条明细',
    sourceType: 'reference',
    auxiliaryInfo: '链条名称：软金龙',
    unitPrice: '',
    quantity: '',
    subtotal: '',
    note: '',
    fieldValues: { unitWeight: '7.69', unit: 'cm', length: '50' },
  }
  const accessoryRow = {
    id: 'e2e-weight-accessory',
    groupKey: '配件明细',
    sourceType: 'reference',
    auxiliaryInfo: '配件SKU：花束耳堵',
    unitPrice: '',
    quantity: '2',
    subtotal: '',
    note: '',
    fieldValues: { unitWeight: '0.18', unit: '对', quantity: '2' },
  }
  const accessoryRow2 = {
    id: 'e2e-weight-accessory-2',
    groupKey: '配件明细',
    sourceType: 'reference',
    auxiliaryInfo: '配件SKU：无字印耳针',
    unitPrice: '',
    quantity: '2',
    subtotal: '',
    note: '',
    fieldValues: { unitWeight: '0.11', unit: '对', quantity: '2' },
  }
  const liveCalculation = {
    ...calculation,
    inputs: {
      material: 'S925',
      fields: { 材质: 'S925', 款式: '素链-项链', 银价: '16' },
      rows: [chainRow, accessoryRow, accessoryRow2],
    },
  }
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(userPayload) }))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes/e2e-local-001', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(salesQuote) }))
  await page.route('**/api/quotes/e2e-quote-001/detail-rows', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ initialized: true, rows: [chainRow, accessoryRow, accessoryRow2], calculation: liveCalculation }),
  }))
  await page.route('**/api/quotes/e2e-quote-001/pricing-inputs**', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      semiFinishedWeight: '0.58', silverPrice: '16', silverPriceSource: 'auto', goldPrice: '', quoteQuantity: '30', links: [], activeSilverPrice: null,
      calculation: liveCalculation, canEdit: true, canEditLinks: false, canEditGoldPrice: false, canEditSilverPrice: false, showLinks: false, showSemiFinishedWeight: true, showSilverPrice: true,
      showGoldPrice: false, canManageSilverPrice: false,
    }),
  }))
  await page.route('**/api/quotes/e2e-quote-001/operation-records', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ records: [] }) }))

  await page.goto('/quotes/e2e-local-001')
  await expect(page.getByRole('heading', { name: '产品信息' })).toBeVisible()
  const productInfo = page.locator('#quote-product-info')
  const accessoryGroup = page.locator(`[id="quote-detail-group-${encodeURIComponent('配件明细')}"]`)
  const chainGroup = page.locator(`[id="quote-detail-group-${encodeURIComponent('链条明细')}"]`)
  await accessoryGroup.scrollIntoViewIfNeeded()
  await expect(accessoryGroup.getByText('2 项', { exact: true })).toBeVisible()
  await chainGroup.scrollIntoViewIfNeeded()
  await expect(chainGroup.getByText('1 项', { exact: true })).toBeVisible()
  await expect(productInfo.getByLabel('半成品重量', { exact: true })).toHaveValue('4.43')
  await expect(productInfo.getByLabel('半成品重量', { exact: true })).not.toHaveValue('0.58')

  await accessoryGroup.locator('tbody tr').nth(0).locator('input').fill('50')
  await expect(productInfo.getByLabel('半成品重量', { exact: true })).toHaveValue('13.07')

  await chainGroup.locator('tbody tr').first().locator('input').fill('100')
  await expect(productInfo.getByLabel('半成品重量', { exact: true })).toHaveValue('16.91')
})

test('lets the salesperson add, replace, and delete quote detail rows', async ({ page }) => {
  const salesQuote = {
    ...quotePayload,
    style: '素链-项链',
    material: '9K',
    item: 'E2E 测试项链',
    canEdit: true,
  }
  const chainRow = {
    id: 'e2e-chain-row',
    groupKey: '链条明细',
    sourceType: 'reference',
    auxiliaryInfo: '',
    unitPrice: '',
    quantity: '16',
    subtotal: '',
    note: '',
    fieldValues: { unit: 'inch', length: '16', unitWeight: '7.69' },
  }
  const accessoryRow = {
    id: 'e2e-accessory-row',
    groupKey: '配件明细',
    sourceType: 'reference',
    auxiliaryInfo: '配件SKU：(SQ5MXZ)弹簧扣+(CT002)字印片',
    unitPrice: '',
    quantity: '1',
    subtotal: '0',
    note: '',
    fieldValues: { unitWeight: '0.12', unit: '套', quantity: '1' },
  }
  let savedRows: Array<{ id?: string; groupKey?: string; referenceBusinessId?: string }> | null = null
  const chainReference = {
    category: '链条表',
    records: [{
      businessId: 'LT-9K-ADD',
      fields: [
        { label: '链条名称', value: '软金龙加一条' },
        { label: '单位重量(g)', value: '7.69' },
        { label: '单位', value: 'm' },
      ],
      images: [],
    }, {
      businessId: 'LT-9K-EXTRA',
      fields: [
        { label: '链条名称', value: '软金龙第二条' },
        { label: '单位重量(g)', value: '6.2' },
        { label: '单位', value: 'm' },
      ],
      images: [],
    }],
    page: 1,
    pageSize: 30,
    total: 2,
    columns: ['链条名称', '单位重量(g)', '单位'],
    availableColumns: ['链条名称', '单位重量(g)', '单位'],
    filterFields: [],
    hiddenColumns: [],
  }
  const accessoryReference = {
    category: '配件表',
    records: [{
      businessId: 'PJ-9K-REPLACE',
      fields: [
        { label: '配件SKU', value: '替换后的弹簧扣' },
        { label: '单位重量(g)', value: '0.2' },
        { label: '单位', value: '套' },
      ],
      images: [],
    }],
    page: 1,
    pageSize: 30,
    total: 1,
    columns: ['配件SKU', '单位重量(g)', '单位', '图片'],
    availableColumns: ['配件SKU', '单位重量(g)', '单位', '图片'],
    filterFields: [],
    hiddenColumns: [],
  }
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(userPayload) }))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes/e2e-local-001', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(salesQuote) }))
  await page.route('**/api/quotes/e2e-quote-001/detail-rows', async (route) => {
    if (route.request().method() === 'PUT') {
      savedRows = (route.request().postDataJSON() as { rows: Array<{ id?: string; groupKey?: string; referenceBusinessId?: string }> }).rows
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ initialized: true, rows: savedRows }) })
      return
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ initialized: true, rows: [chainRow, accessoryRow] }) })
  })
  await page.route('**/api/quotes/e2e-quote-001/pricing-inputs**', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
    semiFinishedWeight: '', silverPrice: '', silverPriceSource: 'auto', goldPrice: '', quoteQuantity: '', links: [], activeSilverPrice: null,
    calculation, canEdit: true, canEditLinks: false, canEditGoldPrice: false, showLinks: false, showSemiFinishedWeight: true, showSilverPrice: true,
    showGoldPrice: false, canManageSilverPrice: false,
  }) }))
  await page.route('**/api/quotes/e2e-quote-001/operation-records', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ records: [] }) }))
  await page.route('**/api/quotes/e2e-quote-001/references/**', async (route) => {
    const groupKey = decodeURIComponent(new URL(route.request().url()).pathname.split('/').pop() ?? '')
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(groupKey === '配件明细' ? accessoryReference : chainReference) })
  })

  await page.goto('/quotes/e2e-local-001')
  await expect(page.getByRole('heading', { name: '产品信息' })).toBeVisible()
  const chainGroup = page.locator(`[id="quote-detail-group-${encodeURIComponent('链条明细')}"]`)
  const accessoryGroup = page.locator(`[id="quote-detail-group-${encodeURIComponent('配件明细')}"]`)
  await expect(chainGroup.getByRole('button', { name: '修改第1行明细' })).toBeVisible()
  await expect(chainGroup.getByRole('button', { name: '删除第1行' })).toBeVisible()
  await expect(chainGroup.getByRole('button', { name: '从参考表添加链条明细' })).toBeVisible()
  await expect(accessoryGroup.getByRole('button', { name: '修改第1行明细' })).toBeVisible()
  await expect(accessoryGroup.getByRole('button', { name: '删除第1行' })).toBeVisible()
  await expect(page.getByRole('button', { name: '添加链条明细其他项' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '添加配件明细其他项' })).toHaveCount(0)
  await expect(chainGroup.locator('thead').getByText('备注', { exact: true })).toBeVisible()
  await expect(chainGroup.locator('tbody tr').first().locator('input')).toHaveCount(1)

  await chainGroup.getByRole('button', { name: '从参考表添加链条明细' }).click()
  const addPicker = page.getByRole('dialog', { name: '添加链条明细' })
  await expect(addPicker).toBeVisible()
  await expect(addPicker.locator('thead').getByText('选择', { exact: true })).toHaveCount(0)
  await expect(addPicker.getByRole('checkbox', { name: '全选当前页参考记录' })).toBeVisible()
  await addPicker.getByRole('checkbox', { name: '勾选LT-9K-ADD' }).click()
  await expect(addPicker.getByText('已选 1 条')).toBeVisible()
  await expect(addPicker.getByRole('button', { name: '添加已选参考记录' })).toBeEnabled()
  await addPicker.getByRole('row', { name: /选择LT-9K-EXTRA/ }).dblclick()
  await expect(addPicker).toBeHidden()
  await chainGroup.scrollIntoViewIfNeeded()
  await expect(chainGroup.getByText('3 项', { exact: true })).toBeVisible()
  await expect(chainGroup.getByText(/软金龙加一条/)).toBeVisible()
  await expect(chainGroup.getByText(/软金龙第二条/)).toBeVisible()

  await accessoryGroup.getByRole('button', { name: '修改第1行明细' }).click()
  const replacePicker = page.getByRole('dialog', { name: '替换配件明细' })
  await expect(replacePicker).toBeVisible()
  await expect(replacePicker.locator('thead').getByText('图片', { exact: true })).toBeVisible()
  await expect(replacePicker.locator('thead').getByText('选择', { exact: true })).toHaveCount(0)
  await expect(replacePicker.getByRole('button', { name: '添加已选参考记录' })).toHaveCount(0)
  await replacePicker.getByRole('row', { name: '选择PJ-9K-REPLACE' }).click()
  await expect(replacePicker).toBeHidden()
  await expect(accessoryGroup.getByText(/替换后的弹簧扣/)).toBeVisible()
  await expect(accessoryGroup.getByText('(SQ5MXZ)弹簧扣+(CT002)字印片')).toHaveCount(0)

  await chainGroup.getByRole('button', { name: '删除第1行' }).click()
  await expect(chainGroup.getByText('2 项', { exact: true })).toBeVisible()
  await expect(chainGroup.getByRole('button', { name: '删除第3行' })).toHaveCount(0)

  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.getByRole('status').filter({ hasText: '报价保存成功' })).toBeVisible()
  await expect(page.getByRole('status').filter({ hasText: '保存报价已完成' })).toHaveCount(0)
  await expect(page.getByRole('status').filter({ hasText: '后台处理中' })).toHaveCount(0)
  expect(savedRows).not.toBeNull()
  expect(savedRows?.map((row) => row.groupKey).sort()).toEqual(['配件明细', '链条明细', '链条明细'])
  expect(savedRows?.some((row) => row.id === 'e2e-chain-row')).toBe(false)
  expect(savedRows?.some((row) => row.referenceBusinessId === 'LT-9K-ADD')).toBe(true)
  expect(savedRows?.some((row) => row.referenceBusinessId === 'LT-9K-EXTRA')).toBe(true)
  expect(savedRows?.some((row) => row.id === 'e2e-accessory-row' && row.referenceBusinessId === 'PJ-9K-REPLACE')).toBe(true)
})

test('shows the purchase-cost formula to the salesperson as view-only', async ({ page }) => {
  const feeRows = [
    {
      id: 'e2e-setting-fee',
      groupKey: '镶工费',
      sourceType: 'custom',
      auxiliaryInfo: '',
      unitPrice: '20',
      quantity: '1',
      subtotal: '20',
      note: '',
      fieldValues: { unitPrice: '20', quantity: '1', subtotal: '20' },
    },
    {
      id: 'e2e-stone-cost',
      groupKey: '石头明细',
      sourceType: 'custom',
      auxiliaryInfo: '石头材质：锆石',
      unitPrice: '10',
      quantity: '1',
      subtotal: '10',
      note: '',
      fieldValues: { unitPrice: '10', quantity: '1', subtotal: '10' },
    },
    {
      id: 'e2e-plate-fee',
      groupKey: '版费',
      sourceType: 'custom',
      auxiliaryInfo: '',
      unitPrice: '250',
      quantity: '1',
      subtotal: '250',
      note: '',
      fieldValues: { unitPrice: '250', quantity: '1', subtotal: '250' },
    },
  ]
  const salesCalculation = {
    ...calculation,
    breakdown: { ...calculation.breakdown, 镶工费: 20, 石头成本: 10, 版费: 250 },
    totals: { 工费合计: 20, 电镀费合计: 0, 石头成本合计: 10 },
    inputs: { material: 'S925', fields: { 材质: 'S925', 款式: '戒指' }, rows: feeRows },
  }
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(userPayload) }))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes/e2e-local-001', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...quotePayload, calculation: salesCalculation }) }))
  await page.route('**/api/quotes/e2e-quote-001/detail-rows', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ initialized: true, rows: feeRows, calculation: salesCalculation }),
  }))
  await page.route('**/api/quotes/e2e-quote-001/pricing-inputs**', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      semiFinishedWeight: '', silverPrice: '', silverPriceSource: 'auto', goldPrice: '', quoteQuantity: '', links: [], activeSilverPrice: null,
      calculation: salesCalculation, canEdit: true, canEditLinks: false, canEditGoldPrice: false, showLinks: false, showSemiFinishedWeight: false, showSilverPrice: true,
      showGoldPrice: false, canManageSilverPrice: false,
    }),
  }))
  await page.route('**/api/quotes/e2e-quote-001/operation-records', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ records: [] }) }))

  await page.goto('/quotes/e2e-local-001')
  await expect(page.getByRole('heading', { name: '产品信息' })).toBeVisible()
  const formula = page.locator('[data-quote-cost-formula]')
  await expect(formula).toBeVisible()
  await expect(formula.getByText('采购成本', { exact: true })).toBeVisible()
  await expect(formula.getByText('采购系数', { exact: true })).toBeVisible()
  const formulaEnd = formula.locator('[data-formula-cluster="end"]')
  await expect(formulaEnd).toContainText(')')
  await expect(formulaEnd).toContainText('×')
  await expect(formulaEnd.getByText('采购系数', { exact: true })).toBeVisible()
  const formulaEndBox = await formulaEnd.boundingBox()
  expect(formulaEndBox?.height ?? 0).toBeLessThan(80)
  const settingFee = formula.locator('[data-quote-cost-item="镶工费"]')
  await expect(settingFee).toBeVisible()
  await expect(settingFee).toHaveText(/20\.00/)
  await expect(page.getByRole('button', { name: /镶工费/ })).toHaveCount(0)
  await settingFee.click()
  await expect(page.getByRole('dialog', { name: '镶工费明细' })).toHaveCount(0)
  await settingFee.hover()
  await expect(page.getByRole('tooltip')).toContainText('镶工费明细')
  const totals = page.locator('[data-quote-cost-totals]')
  await expect(totals).toBeVisible()
  await expect(totals.locator('div').filter({ hasText: /^20\.00工费合计$/ })).toBeVisible()
  await expect(totals.locator('div').filter({ hasText: /^0\.00电镀费合计$/ })).toBeVisible()
  await expect(totals.locator('div').filter({ hasText: /^10\.00石头成本合计$/ })).toBeVisible()
  await expect(totals.locator('div').filter({ hasText: /^250\.00版费$/ })).toBeVisible()
  await expect(totals.getByRole('button', { name: /版费/ })).toHaveCount(0)
  await totals.locator('div').filter({ hasText: /^250\.00版费$/ }).click()
  await expect(page.getByRole('dialog', { name: '版费明细' })).toHaveCount(0)
  await expect(page.locator(`[id="quote-detail-group-${encodeURIComponent('镶工费')}"]`)).toHaveCount(0)
  await expect(page.locator(`[id="quote-detail-group-${encodeURIComponent('版费')}"]`)).toHaveCount(0)
  const stoneGroup = page.locator(`[id="quote-detail-group-${encodeURIComponent('石头明细')}"]`)
  await expect(stoneGroup).toBeVisible()
  await expect(stoneGroup.locator('thead').getByText('单价', { exact: true })).toBeVisible()
  await expect(stoneGroup.locator('thead').getByText('小计', { exact: true })).toBeVisible()
  await expect(stoneGroup.locator('thead').getByText('备注', { exact: true })).toBeVisible()
  await expect(stoneGroup.getByText('合计', { exact: true })).toBeVisible()
  await expect(stoneGroup.locator('tbody tr').first().locator('input')).toHaveCount(1)
  await expect(stoneGroup.locator('tbody tr').first().locator('input')).toHaveValue('1')
})

test('keeps server recognition fallback pricing for an uninitialized copper quote', async ({ page }) => {
  const recognitionResult = JSON.stringify({ 倒模重量: '2.8g', 报价数量: '60' })
  const rows = [
    ['倒模费', 1.12], ['石头明细', 1.4], ['执抛费', 2], ['镶工费', 0.2], ['其他费', 0.2], ['链条明细', 0.27],
  ].map(([groupKey, subtotal], index) => ({
    id: `recognition:${index}`, groupKey, sourceType: 'custom', quantity: '1', unitPrice: String(subtotal),
    subtotal: String(subtotal), auxiliaryInfo: '', note: '',
  }))
  const copperCalculation = {
    ...calculation,
    breakdown: {
      ...calculation.breakdown,
      倒模费: 1.12,
      石头成本: 1.4,
      执抛费: 2,
      镶工费: 0.2,
      其他费: 0.2,
      半成品工费: 0.27,
    },
    subtotal: 5.19,
    multiplier: 1.04,
    result: 5.4,
    inputs: { material: '铜', fields: { 材质: '铜', 款式: '套链（链条+吊坠）', 识别结果: recognitionResult }, rows },
  }
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quoterPayload) }))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes/e2e-local-001', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      ...quotePayload,
      material: '铜',
      style: '套链（链条+吊坠）',
      recognitionResult,
      calculation: { ...calculation, result: 1.16 },
    }),
  }))
  await page.route('**/api/quotes/e2e-quote-001/detail-rows', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ initialized: false, rows, calculation: copperCalculation }),
  }))
  await page.route('**/api/quotes/e2e-quote-001/pricing-inputs**', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      semiFinishedWeight: '', silverPrice: '', silverPriceSource: 'auto', goldPrice: '', quoteQuantity: '60', links: [], activeSilverPrice: null,
      calculation: copperCalculation, canEdit: true, canEditLinks: false, canEditGoldPrice: false, showLinks: true, showSemiFinishedWeight: false,
      showSilverPrice: false, showGoldPrice: false, canManageSilverPrice: false,
    }),
  }))
  await page.route('**/api/quotes/e2e-quote-001/operation-records', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ records: [] }) }))

  await page.goto('/quotes/e2e-local-001')
  await expect(page.getByRole('heading', { name: '产品信息' })).toBeVisible()
  const formula = page.locator('[data-quote-cost-formula]')
  await expect(formula.getByText('采购成本', { exact: true }).locator('..')).toContainText('5.40')
  await expect(formula.locator('[data-quote-cost-item="石头成本"]')).toContainText('1.40')
})

test('replaces the submitting toast when quote save partially fails', async ({ page }) => {
  const salesQuote = {
    ...quotePayload,
    style: '素链-项链',
    material: '9K',
    item: 'E2E 测试项链',
    canEdit: true,
  }
  const chainRow = {
    id: 'e2e-partial-chain-row',
    groupKey: '链条明细',
    sourceType: 'reference',
    auxiliaryInfo: '',
    unitPrice: '',
    quantity: '16',
    subtotal: '',
    note: '',
    fieldValues: { unit: 'inch', length: '16', unitWeight: '7.69' },
  }
  let patchAttempts = 0
  let detailPutAttempts = 0
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(userPayload) }))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes/e2e-local-001', async (route) => {
    if (route.request().method() === 'PATCH') {
      patchAttempts += 1
      const body = route.request().postDataJSON() as Record<string, unknown>
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...salesQuote, customer: String(body.customer ?? '') }) })
      return
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(salesQuote) })
  })
  await page.route('**/api/quotes/e2e-quote-001/detail-rows', async (route) => {
    if (route.request().method() === 'PUT') {
      detailPutAttempts += 1
      await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'quote_detail_save_failed', requestId: 'e2e-detail-jsonb-1' }) })
      return
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ initialized: true, rows: [chainRow] }) })
  })
  await page.route('**/api/quotes/e2e-quote-001/pricing-inputs**', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
    semiFinishedWeight: '', silverPrice: '', silverPriceSource: 'auto', goldPrice: '', quoteQuantity: '', links: [], activeSilverPrice: null,
    calculation, canEdit: true, canEditLinks: false, canEditGoldPrice: false, showLinks: false, showSemiFinishedWeight: true, showSilverPrice: true,
    showGoldPrice: false, canManageSilverPrice: false,
  }) }))
  await page.route('**/api/quotes/e2e-quote-001/operation-records', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ records: [] }) }))

  await page.goto('/quotes/e2e-local-001')
  await expect(page.getByRole('heading', { name: '产品信息' })).toBeVisible()
  await page.getByLabel('客户名称').fill('部分失败客户')
  const chainGroup = page.locator(`[id="quote-detail-group-${encodeURIComponent('链条明细')}"]`)
  await chainGroup.getByRole('button', { name: '删除第1行' }).click()
  await page.getByRole('button', { name: '保存', exact: true }).click()
  const failureToast = page.getByRole('alert').filter({ hasText: '保存报价失败' })
  await expect(failureToast).toHaveCount(1)
  await expect(failureToast).toContainText('部分内容保存失败')
  await expect(failureToast).toContainText('明细保存失败')
  await expect(failureToast).toContainText('e2e-detail-jsonb-1')
  await expect(page.getByRole('alert').filter({ hasText: '报价保存失败，请检查后重试' })).toHaveCount(0)
  await expect(page.getByRole('status').filter({ hasText: '后台处理中' })).toHaveCount(0)
  await expect(page.getByRole('status').filter({ hasText: '报价保存成功' })).toHaveCount(0)
  await expect(page.getByRole('alert').filter({ hasText: '保存报价已提交' })).toHaveCount(0)
  expect(patchAttempts).toBe(1)
  expect(detailPutAttempts).toBe(1)
})

test('shows one failure toast when only detail save fails', async ({ page }) => {
  const salesQuote = {
    ...quotePayload,
    style: '素链-项链',
    material: '9K',
    item: 'E2E 测试项链',
    canEdit: true,
  }
  const chainRow = {
    id: 'e2e-length-chain-row',
    groupKey: '链条明细',
    sourceType: 'reference',
    auxiliaryInfo: '',
    unitPrice: '',
    quantity: '16',
    subtotal: '',
    note: '',
    fieldValues: { unit: 'inch', length: '16', unitWeight: '1.57' },
  }
  const accessoryRow = {
    id: 'e2e-length-accessory-row',
    groupKey: '配件明细',
    sourceType: 'reference',
    auxiliaryInfo: '配件SKU：(SQ5MXZ)弹簧扣+(CT002)字印片',
    unitPrice: '',
    quantity: '1',
    subtotal: '',
    note: '',
    fieldValues: { unitWeight: '0.12', unit: '套', quantity: '1' },
  }
  let patchAttempts = 0
  let detailPutAttempts = 0
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(userPayload) }))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes/e2e-local-001', async (route) => {
    if (route.request().method() === 'PATCH') {
      patchAttempts += 1
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(salesQuote) })
      return
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(salesQuote) })
  })
  await page.route('**/api/quotes/e2e-quote-001/detail-rows', async (route) => {
    if (route.request().method() === 'PUT') {
      detailPutAttempts += 1
      await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'quote_detail_save_failed', requestId: 'e2e-detail-jsonb-2' }) })
      return
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ initialized: true, rows: [chainRow, accessoryRow] }) })
  })
  await page.route('**/api/quotes/e2e-quote-001/pricing-inputs**', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
    semiFinishedWeight: '', silverPrice: '', silverPriceSource: 'auto', goldPrice: '', quoteQuantity: '', links: [], activeSilverPrice: null,
    calculation, canEdit: true, canEditLinks: false, canEditGoldPrice: false, showLinks: false, showSemiFinishedWeight: true, showSilverPrice: true,
    showGoldPrice: false, canManageSilverPrice: false,
  }) }))
  await page.route('**/api/quotes/e2e-quote-001/operation-records', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ records: [] }) }))

  await page.goto('/quotes/e2e-local-001')
  await expect(page.getByRole('heading', { name: '产品信息' })).toBeVisible()
  const chainGroup = page.locator(`[id="quote-detail-group-${encodeURIComponent('链条明细')}"]`)
  await chainGroup.getByRole('spinbutton').fill('160')
  await page.getByRole('button', { name: '保存', exact: true }).click()
  const failureToast = page.getByRole('alert').filter({ hasText: '保存报价失败' })
  await expect(failureToast).toHaveCount(1)
  await expect(failureToast).toContainText('明细保存失败')
  await expect(failureToast).toContainText('e2e-detail-jsonb-2')
  await expect(page.getByRole('alert').filter({ hasText: '报价保存失败，请检查后重试' })).toHaveCount(0)
  await expect(page.getByRole('status').filter({ hasText: '后台处理中' })).toHaveCount(0)
  expect(patchAttempts).toBe(0)
  expect(detailPutAttempts).toBe(1)
})

test('hides gold chain and accessory subtotal in the formula editor', async ({ page }) => {
  const adminUser = {
    user: {
      unionId: 'e2e-admin-union',
      name: '测试管理员',
      enName: null,
      email: 'admin@example.com',
      avatarUrl: null,
      roles: [{ code: 'super_admin', name: '超级管理员' }],
    },
  }
  const goldQuote = {
    ...quotePayload,
    style: '素链-项链',
    material: '9K',
    item: 'E2E 金链',
    status: '报价审核',
    canEdit: true,
  }
  const goldCalculation = {
    ...calculation,
    breakdown: { ...calculation.breakdown, 金值: 12.34, 链条: 0, 配件: 0 },
    inputs: { material: '9K', fields: { 材质: '9K', 款式: '素链-项链', 足金金价: '780' }, rows: [] },
  }
  const goldRows = {
    initialized: true,
    rows: [
      {
        id: 'e2e-gold-chain',
        groupKey: '链条明细',
        sourceType: 'reference',
        auxiliaryInfo: '链条名称：(ZC030170S65) 嘴唇链\n链条规格：0.3*1.7mm',
        unitPrice: '',
        quantity: '',
        subtotal: '12',
        note: '',
        fieldValues: { stock: '#', unitWeight: '1.57', unit: 'cm', length: '50' },
      },
      {
        id: 'e2e-gold-accessory',
        groupKey: '配件明细',
        sourceType: 'reference',
        auxiliaryInfo: '配件SKU：(SQ5MXZ) 弹簧扣',
        unitPrice: '',
        quantity: '1',
        subtotal: '8',
        note: '',
        fieldValues: { stock: '#', unitWeight: '0.12', unit: '套', quantity: '1' },
      },
    ],
  }
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(adminUser) }))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes/e2e-local-001', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(goldQuote) }))
  await page.route('**/api/quotes/e2e-quote-001/detail-rows', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(goldRows) }))
  await page.route('**/api/quotes/e2e-quote-001/pricing-inputs**', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
    semiFinishedWeight: '0.12', silverPrice: '', silverPriceSource: 'auto', goldPrice: '780', quoteQuantity: '', links: [], activeSilverPrice: null,
    calculation: goldCalculation, canEdit: true, canEditLinks: true, canEditGoldPrice: true, showLinks: true, showSemiFinishedWeight: true, showSilverPrice: false,
    showGoldPrice: true, canManageSilverPrice: false,
  }) }))
  await page.route('**/api/quotes/e2e-quote-001/operation-records', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ records: [] }) }))

  await page.goto('/quotes/e2e-local-001')
  await expect(page.getByRole('heading', { name: '产品信息' })).toBeVisible()
  await expect(page.getByRole('button', { name: /半成品工费/ })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /12\.00\s*链条$/ })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /8\.00\s*配件$/ })).toHaveCount(0)
  await page.getByRole('button', { name: /0\.00\s*链条$/ }).click()
  const chainDialog = page.getByRole('dialog', { name: '链条明细' })
  await expect(chainDialog).toBeVisible()
  await expect(chainDialog.getByText('小计', { exact: true })).toHaveCount(0)
  await expect(chainDialog.getByText('合计', { exact: true })).toHaveCount(0)
  await expect(chainDialog.getByText('现货标识', { exact: true })).toBeVisible()
  await expect(chainDialog.getByText('长度', { exact: true })).toBeVisible()
  await chainDialog.getByRole('button', { name: '关闭费用明细编辑' }).click()
  await expect(chainDialog).toBeHidden()

  await page.getByRole('button', { name: /0\.00\s*配件$/ }).click()
  const accessoryDialog = page.getByRole('dialog', { name: '配件明细' })
  await expect(accessoryDialog).toBeVisible()
  await expect(accessoryDialog.getByText('小计', { exact: true })).toHaveCount(0)
  await expect(accessoryDialog.getByText('合计', { exact: true })).toHaveCount(0)
  await expect(accessoryDialog.getByText('现货标识', { exact: true })).toBeVisible()
  await expect(accessoryDialog.getByText('数量', { exact: true })).toBeVisible()
})

test('shows a traceable error when review assignees cannot load', async ({ page }) => {
  let assigneeRequests = 0
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(userPayload) }))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes/e2e-local-001', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quotePayload) }))
  await page.route('**/api/quotes/e2e-quote-001/detail-rows', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ initialized: true, rows: [] }) }))
  await page.route('**/api/quotes/e2e-quote-001/pricing-inputs**', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
    semiFinishedWeight: '', silverPrice: '', silverPriceSource: 'auto', goldPrice: '', quoteQuantity: '', links: [], activeSilverPrice: null,
    calculation, canEdit: true, canEditLinks: false, canEditGoldPrice: false, showLinks: false, showSemiFinishedWeight: true, showSilverPrice: true,
    showGoldPrice: false, canManageSilverPrice: false,
  }) }))
  await page.route('**/api/quotes/e2e-quote-001/operation-records', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ records: [] }) }))
  await page.route('**/api/quote-assignees?recordId=e2e-quote-001', async (route) => {
    assigneeRequests += 1
    // 500 is not auto-retried; 503 GET would be retried by requestJson and inflate the count.
    await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'target_quoter_invalid', requestId: 'e2e-assignee-load-1' }) })
  })

  await page.goto('/quotes/e2e-local-001')
  await page.getByRole('button', { name: '提交审核' }).click()
  const dialog = page.getByRole('dialog', { name: '提交审核' })
  await expect(page.locator('[data-operation-toast]').getByRole('alert')).toContainText('所选报价员不可用，请重新选择。 请求 ID：e2e-assignee-load-1')
  await expect(dialog.getByRole('alert')).toHaveCount(0)
  await expect(dialog.getByRole('button', { name: '提交审核' })).toBeDisabled()
  expect(assigneeRequests).toBe(1)
})

test('lets a salesperson choose another quoter after the quote was returned', async ({ page }) => {
  let submitted: Record<string, unknown> | null = null
  const returnedQuote = { ...quotePayload, status: '退回业务' }
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(userPayload) }))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes/e2e-local-001', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(returnedQuote) }))
  await page.route('**/api/quotes/e2e-quote-001/detail-rows', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ initialized: true, rows: [] }) }))
  await page.route('**/api/quotes/e2e-quote-001/pricing-inputs**', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
    semiFinishedWeight: '', silverPrice: '', silverPriceSource: 'auto', goldPrice: '', quoteQuantity: '', links: [], activeSilverPrice: null,
    calculation, canEdit: true, canEditLinks: false, canEditGoldPrice: false, showLinks: false, showSemiFinishedWeight: true, showSilverPrice: true,
    showGoldPrice: false, canManageSilverPrice: false,
  }) }))
  await page.route('**/api/quotes/e2e-quote-001/operation-records', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ records: [] }) }))
  await page.route('**/api/quote-assignees?recordId=e2e-quote-001', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
      users: [
        { unionId: 'e2e-quoter-a', name: '报价员甲', avatarUrl: null, quoteReviewCount: 3 },
        { unionId: 'e2e-quoter-b', name: '报价员乙', avatarUrl: null, quoteReviewCount: 0 },
      ],
      defaultUnionId: 'e2e-quoter-a',
    }) })
  })
  await page.route('**/api/quotes/e2e-quote-001/actions', async (route) => {
    submitted = route.request().postDataJSON() as Record<string, unknown>
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ action: 'submit_review', status: '报价审核', version: 2 }) })
  })

  await page.goto('/quotes/e2e-local-001')
  await page.getByRole('button', { name: '提交审核' }).click()
  const dialog = page.getByRole('dialog', { name: '提交审核' })
  await expect(dialog.getByText('接收报价员')).toBeVisible()
  await expect(dialog.getByText('也可以改选其他报价员')).toHaveCount(0)
  await expect(dialog.getByText('该报价只能提交给原报价员，不能改选其他人。')).toHaveCount(0)
  const picker = dialog.locator('button[aria-haspopup="listbox"]')
  await expect(picker).toBeEnabled()
  await expect(picker.getByText('报价员甲', { exact: true })).toBeVisible()
  await expect(picker.getByText('审核中 3')).toBeVisible()
  await picker.click()
  await expect(dialog.getByRole('option', { name: '报价员甲 审核中 3' })).toBeVisible()
  await expect(dialog.getByRole('option', { name: '报价员乙 审核中 0' })).toBeVisible()
  await dialog.getByRole('option', { name: '报价员乙' }).click()
  await dialog.getByRole('button', { name: '提交审核' }).click()
  await expect(page.getByRole('status').filter({ hasText: '提交审核已完成' })).toBeVisible()
  expect(submitted).toEqual({ action: 'submit_review', targetUnionId: 'e2e-quoter-b' })
})

test('lists each transfer quoter once even if the assignee API repeats them', async ({ page }) => {
  const reviewQuote = { ...quotePayload, status: '报价审核', canEdit: true }
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quoterPayload) }))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes/e2e-local-001', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(reviewQuote) }))
  await page.route('**/api/quotes/e2e-quote-001/detail-rows', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ initialized: true, rows: [] }) }))
  await page.route('**/api/quotes/e2e-quote-001/pricing-inputs**', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
    semiFinishedWeight: '', silverPrice: '', silverPriceSource: 'auto', goldPrice: '', quoteQuantity: '', links: [], activeSilverPrice: null,
    calculation, canEdit: true, canEditLinks: false, canEditGoldPrice: false, showLinks: false, showSemiFinishedWeight: true, showSilverPrice: true,
    showGoldPrice: false, canManageSilverPrice: false,
  }) }))
  await page.route('**/api/quotes/e2e-quote-001/operation-records', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ records: [] }) }))
  await page.route('**/api/quote-assignees?recordId=e2e-quote-001', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
      users: [
        { unionId: 'on_wang', name: '王沈翔', quoteReviewCount: 0 },
        { unionId: 'on_huang_a', name: '黄彬琳', quoteReviewCount: 0 },
        { unionId: 'on_huang_b', name: '黄彬琳', quoteReviewCount: 0 },
        { unionId: 'on_ling', name: '黄晓玲', quoteReviewCount: 0 },
        { unionId: 'on_ling', name: '黄晓玲', quoteReviewCount: 0 },
      ],
      defaultUnionId: null,
    }) })
  })

  await page.goto('/quotes/e2e-local-001')
  await page.getByRole('button', { name: '审核报价' }).click()
  const dialog = page.getByRole('dialog', { name: '审核报价' })
  await dialog.getByRole('button', { name: '转交' }).click()
  await dialog.getByRole('button', { name: '转交报价员' }).click()
  const list = dialog.getByRole('listbox', { name: '选择报价员' })
  await expect(list.getByRole('option', { name: /王沈翔/ })).toHaveCount(1)
  await expect(list.getByRole('option', { name: /黄彬琳/ })).toHaveCount(1)
  await expect(list.getByRole('option', { name: /黄晓玲/ })).toHaveCount(1)
})

test('allows the quoter to edit pricing and open quote review actions', async ({ page }) => {
  let assigneeRequests = 0
  let pricingPutRequests = 0
  let workflowRequests = 0
  const requestOrder: string[] = []
  const quoterUser = {
    user: {
      ...userPayload.user,
      unionId: 'e2e-quoter-union',
      name: '测试报价员',
      roles: [{ code: 'quoter', name: '报价员' }],
    },
  }
  const quoterQuote = { ...quotePayload, status: '报价审核', canEdit: true, salesperson: '测试业务员' }
  const stoneRows = {
    initialized: true,
    rows: [{
      id: 'e2e-stone-row',
      groupKey: '石头明细',
      sourceType: 'custom',
      auxiliaryInfo: '石头材质：锆石',
      unitPrice: '10',
      quantity: '1',
      subtotal: '10',
      note: '',
      fieldValues: { unitPrice: '10', quantity: '1', subtotal: '10' },
    }],
  }
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quoterUser) }))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes/e2e-local-001', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quoterQuote) }))
  await page.route('**/api/quotes/e2e-quote-001/detail-rows', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(stoneRows) }))
  await page.route('**/api/quotes/e2e-quote-001/pricing-inputs**', async (route) => {
    if (route.request().method() === 'PUT') {
      pricingPutRequests += 1
      requestOrder.push('pricing')
      if (pricingPutRequests === 1) {
        await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'quote_pricing_save_failed', requestId: 'e2e-pricing-save-1' }) })
        return
      }
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
    semiFinishedWeight: '1.2', silverPrice: '8.5', silverPriceSource: 'manual', goldPrice: '780', quoteQuantity: '2', links: ['https://example.com/spec'], activeSilverPrice: null,
    calculation, canEdit: true, canEditLinks: true, canEditGoldPrice: true, showLinks: true, showSemiFinishedWeight: true, showSilverPrice: true,
    showGoldPrice: true, canManageSilverPrice: false,
    }) })
  })
  await page.route('**/api/quote-assignees?recordId=e2e-quote-001', async (route) => {
    assigneeRequests += 1
    await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'quote_assignee_load_failed' }) })
  })
  await page.route('**/api/quotes/e2e-quote-001/operation-records', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ records: [] }) }))
  await page.route('**/api/quotes/e2e-quote-001/actions', async (route) => {
    workflowRequests += 1
    requestOrder.push('workflow')
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ action: 'approve', status: '审核通过', version: 2 }) })
  })

  await page.goto('/quotes/e2e-local-001')
  await expect(page.getByRole('heading', { name: '产品信息' })).toBeVisible()
  await expect(page.getByRole('button', { name: '保存', exact: true })).toBeVisible()
  await expect(page.getByLabel('报价数量')).toBeEditable()
  await expect(page.getByLabel('足金金价')).toBeEditable()
  await expect(page.getByRole('button', { name: '查看和编辑链接' })).toBeVisible()

  const formulaTrigger = page.getByRole('button', { name: /石头成本/ })
  await expect(formulaTrigger).toBeVisible()
  await formulaTrigger.click()
  const formulaDialog = page.getByRole('dialog', { name: '石头明细' })
  await expect(formulaDialog).toBeVisible()
  await formulaDialog.evaluate(async (element) => {
    await document.fonts.ready
    await Promise.all(element.getAnimations({ subtree: true }).map((animation) => animation.finished))
  })
  const detailScroller = formulaDialog.locator('div.overflow-x-auto').first()
  const deleteButton = formulaDialog.getByRole('button', { name: '删除第1行' })
  await expect(deleteButton).toBeVisible()
  const beforeScroll = await deleteButton.boundingBox()
  const scrollState = await detailScroller.evaluate((element) => {
    element.scrollLeft = element.scrollWidth
    return { scrollLeft: element.scrollLeft, scrollWidth: element.scrollWidth, clientWidth: element.clientWidth }
  })
  expect(scrollState.scrollWidth).toBeGreaterThanOrEqual(scrollState.clientWidth)
  expect(beforeScroll).not.toBeNull()
  const afterScroll = await deleteButton.boundingBox()
  expect(afterScroll).not.toBeNull()
  expect(Math.abs((afterScroll?.x ?? 0) - (beforeScroll?.x ?? 0))).toBeLessThan(2)
  await expect(formulaDialog.getByRole('button', { name: '关闭费用明细编辑' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(formulaDialog).toBeHidden()
  await expect(formulaTrigger).toBeFocused()

  const workflowTrigger = page.getByRole('button', { name: '审核报价' })
  await workflowTrigger.click()
  const dialog = page.getByRole('dialog', { name: '审核报价' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('button', { name: '关闭弹窗' })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(dialog.getByRole('button', { name: '通过', exact: true })).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(dialog.getByRole('button', { name: '关闭弹窗' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(workflowTrigger).toBeFocused()
  await workflowTrigger.click()
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('button', { name: '通过', exact: true })).toBeVisible()
  await expect(dialog.getByRole('button', { name: '确认通过' })).toBeEnabled()
  expect(assigneeRequests).toBe(0)

  await page.getByLabel('报价数量').fill('3')
  await page.getByRole('button', { name: '确认通过' }).click()
  await expect(page.getByRole('alert').filter({ hasText: '审核通过失败' })).toBeVisible()
  await expect(page.getByRole('status').filter({ hasText: '后台处理中' })).toHaveCount(0)
  expect(workflowRequests).toBe(0)
  expect(requestOrder).toEqual(['pricing'])

  await workflowTrigger.click()
  await expect(dialog).toBeVisible()
  await page.getByRole('button', { name: '确认通过' }).click()
  await expect(page.getByRole('status').filter({ hasText: '审核通过已完成' })).toBeVisible()
  await expect(page.getByRole('status').filter({ hasText: '报价保存成功' })).toHaveCount(0)
  await expect(page.getByRole('status').filter({ hasText: '后台处理中' })).toHaveCount(0)
  expect(pricingPutRequests).toBe(2)
  expect(workflowRequests).toBe(1)
  expect(requestOrder).toEqual(['pricing', 'pricing', 'workflow'])
})

test('saves pending gold price before product fields when approving a quote', async ({ page }) => {
  const requestOrder: string[] = []
  let pricingBody: Record<string, unknown> | null = null
  let productPatchBody: Record<string, unknown> | null = null
  let workflowRequests = 0
  const reviewQuote = {
    ...quotePayload,
    material: '18K',
    status: '报价审核',
    canEdit: true,
  }
  const reviewCalculation = {
    ...calculation,
    inputs: { material: '18K', fields: { 材质: '18K', 款式: '戒指', 足金金价: '780' }, rows: [] },
  }
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quoterPayload) }))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes/e2e-local-001', async (route) => {
    if (route.request().method() === 'PATCH') {
      requestOrder.push('product')
      productPatchBody = route.request().postDataJSON() as Record<string, unknown>
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...reviewQuote, customer: String(productPatchBody.customer ?? reviewQuote.customer) }) })
      return
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(reviewQuote) })
  })
  await page.route('**/api/quotes/e2e-quote-001', async (route) => {
    if (route.request().method() === 'PATCH') {
      requestOrder.push('product')
      productPatchBody = route.request().postDataJSON() as Record<string, unknown>
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...reviewQuote, customer: String(productPatchBody.customer ?? reviewQuote.customer) }) })
      return
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(reviewQuote) })
  })
  await page.route('**/api/quotes/e2e-quote-001/detail-rows', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ initialized: true, rows: [] }) }))
  await page.route('**/api/quotes/e2e-quote-001/pricing-inputs**', async (route) => {
    if (route.request().method() === 'PUT') {
      requestOrder.push('pricing')
      pricingBody = route.request().postDataJSON() as Record<string, unknown>
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
      semiFinishedWeight: '', silverPrice: '', silverPriceSource: 'auto', goldPrice: String(pricingBody?.goldPrice ?? '780'), quoteQuantity: '', links: [], activeSilverPrice: null,
      calculation: reviewCalculation, canEdit: true, canEditLinks: true, canEditGoldPrice: true, showLinks: true, showSemiFinishedWeight: true, showSilverPrice: false,
      showGoldPrice: true, canManageSilverPrice: false,
    }) })
  })
  await page.route('**/api/quote-assignees?recordId=e2e-quote-001', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ users: [], defaultUnionId: null }) }))
  await page.route('**/api/quotes/e2e-quote-001/operation-records', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ records: [] }) }))
  await page.route('**/api/quotes/e2e-quote-001/actions', async (route) => {
    workflowRequests += 1
    requestOrder.push('workflow')
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ action: 'approve', status: '审核通过', version: 2 }) })
  })

  await page.goto('/quotes/e2e-local-001')
  await expect(page.getByRole('heading', { name: '产品信息' })).toBeVisible()
  await page.getByLabel('客户名称').fill('审核前保存客户')
  await expect(page.getByLabel('客户名称')).toHaveValue('审核前保存客户')
  await expect(page.getByRole('button', { name: '保存', exact: true })).toBeEnabled()
  await page.getByLabel('足金金价').fill('898.56')
  await page.getByRole('button', { name: '审核报价' }).click()
  await page.getByRole('dialog', { name: '审核报价' }).getByRole('button', { name: '确认通过' }).click()

  await expect(page.getByRole('status').filter({ hasText: '审核通过已完成' })).toBeVisible()
  expect(pricingBody).toMatchObject({ goldPrice: '898.56' })
  expect(productPatchBody).toMatchObject({ customer: '审核前保存客户' })
  expect(requestOrder).toEqual(['pricing', 'product', 'workflow'])
  expect(workflowRequests).toBe(1)
})

test('shows the docked comment panel and sends a quote comment', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  let sendAttempts = 0
  const comments = [{ id: 'e2e-comment-001', authorName: '测试业务员', authorUnionId: 'e2e-sales-union', authorAvatarUrl: null, body: '已有评论', createdAt: '2026-09-01T09:01:00.000Z', attachments: [], mentions: [] }]
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(userPayload) }))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes/e2e-local-001', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quotePayload) }))
  await page.route('**/api/quotes/e2e-quote-001/detail-rows', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ initialized: true, rows: [] }) }))
  await page.route('**/api/quotes/e2e-quote-001/pricing-inputs**', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
    semiFinishedWeight: '', silverPrice: '', silverPriceSource: 'auto', goldPrice: '', quoteQuantity: '', links: [], activeSilverPrice: null,
    calculation, canEdit: true, canEditLinks: false, canEditGoldPrice: false, showLinks: false, showSemiFinishedWeight: true, showSilverPrice: true,
    showGoldPrice: false, canManageSilverPrice: false,
  }) }))
  await page.route('**/api/quotes/e2e-quote-001/operation-records', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ records: [] }) }))
  await page.route('**/api/quotes/*/comments/mention-candidates**', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ users: [] }) })
  })
  await page.route('**/api/quotes/*/comments', async (route) => {
    if (route.request().method() === 'POST') {
      sendAttempts += 1
      if (sendAttempts === 1) {
        // 500 matches comment_create_failed; 503 would be auto-retried by requestJsonWithIdempotency.
        await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'comment_create_failed', requestId: 'e2e-comments-send-1' }) })
        return
      }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ comment: { id: 'e2e-comment-002', authorName: '测试业务员', authorUnionId: 'e2e-sales-union', authorAvatarUrl: null, body: '请确认报价明细', createdAt: '2026-09-01T09:02:00.000Z', attachments: [], mentions: [] } }) })
      return
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ comments }) })
  })

  await page.goto('/quotes/e2e-local-001')
  const panel = await expectDockedCommentPanel(page)
  await expect(panel.getByText('已有评论')).toBeVisible()
  const editor = panel.locator('[contenteditable="true"]')
  await editor.fill('请确认报价明细')
  await panel.getByRole('button', { name: '发送评论' }).click()
  await expect(page.locator('[data-operation-toast]').getByRole('alert').filter({ hasText: 'e2e-comments-send-1' })).toContainText('评论发送失败，请稍后重试。 请求 ID：e2e-comments-send-1')
  await expect(panel).not.toContainText('e2e-comments-send-1')
  await expect(editor).toHaveText('请确认报价明细')
  await panel.getByRole('button', { name: '重试发送' }).click()
  await expect(panel.getByText('请确认报价明细')).toBeVisible()
  expect(sendAttempts).toBe(2)
})

test('shows a traceable comment load error and recovers on retry', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  let commentsReady = false
  const comments = [{ id: 'e2e-comment-retry', authorName: '测试业务员', authorUnionId: 'e2e-sales-union', authorAvatarUrl: null, body: '恢复后的评论', createdAt: '2026-09-01T09:03:00.000Z', attachments: [], mentions: [] }]
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(userPayload) }))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes/e2e-local-001', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quotePayload) }))
  await page.route('**/api/quotes/e2e-quote-001/detail-rows', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ initialized: true, rows: [] }) }))
  await page.route('**/api/quotes/e2e-quote-001/pricing-inputs**', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
    semiFinishedWeight: '', silverPrice: '', silverPriceSource: 'auto', goldPrice: '', quoteQuantity: '', links: [], activeSilverPrice: null,
    calculation, canEdit: true, canEditLinks: false, canEditGoldPrice: false, showLinks: false, showSemiFinishedWeight: true, showSilverPrice: true,
    showGoldPrice: false, canManageSilverPrice: false,
  }) }))
  await page.route('**/api/quotes/e2e-quote-001/operation-records', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ records: [] }) }))
  await page.route('**/api/quotes/*/comments/mention-candidates**', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ users: [] }) })
  })
  await page.route('**/api/quotes/*/comments', async (route) => {
    if (route.request().method() !== 'GET') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ comments: [] }) })
      return
    }
    if (!commentsReady) {
      // 500 is not auto-retried; 503 GET would be retried by requestJson and hide the error UI.
      await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'comment_load_failed', requestId: 'e2e-comments-load-1' }) })
      return
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ comments }) })
  })

  await page.goto('/quotes/e2e-local-001')
  const panel = await expectDockedCommentPanel(page)
  await expect(page.locator('[data-operation-toast]').getByRole('alert').filter({ hasText: 'e2e-comments-load-1' })).toContainText('评论加载失败，请稍后重试。 请求 ID：e2e-comments-load-1')
  await expect(panel).not.toContainText('e2e-comments-load-1')
  commentsReady = true
  await panel.getByRole('button', { name: '重试加载' }).click()
  await expect(panel.getByText('恢复后的评论')).toBeVisible()
})

test('supports comment mentions and image attachments', async ({ page }) => {
  const mentionUsers = [
    { unionId: 'e2e-quoter-union', name: '测试报价员', avatarUrl: null, roleName: '报价员' },
    { unionId: 'e2e-admin-union', name: '黄彬琳', avatarUrl: null, roleName: '超级管理员' },
    { unionId: 'e2e-sales-union', name: '测试业务员', avatarUrl: null, roleName: '业务员' },
  ]
  const mentions = [mentionUsers[0]]
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(userPayload) }))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes/e2e-local-001', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quotePayload) }))
  await page.route('**/api/quotes/e2e-quote-001/detail-rows', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ initialized: true, rows: [] }) }))
  await page.route('**/api/quotes/e2e-quote-001/pricing-inputs**', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
    semiFinishedWeight: '', silverPrice: '', silverPriceSource: 'auto', goldPrice: '', quoteQuantity: '', links: [], activeSilverPrice: null,
    calculation, canEdit: true, canEditLinks: false, canEditGoldPrice: false, showLinks: false, showSemiFinishedWeight: true, showSilverPrice: true,
    showGoldPrice: false, canManageSilverPrice: false,
  }) }))
  await page.route('**/api/quotes/e2e-quote-001/operation-records', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ records: [] }) }))
  await page.route('**/api/quotes/*/comments/mention-candidates**', async (route) => {
    const query = new URL(route.request().url()).searchParams.get('query') ?? ''
    const users = mentionUsers.filter((user) => !query || user.name.includes(query))
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ users }) })
  })
  await page.route('**/api/quotes/*/comments', async (route) => {
    if (route.request().method() === 'POST') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ comment: { id: 'e2e-comment-mention', authorName: '测试业务员', authorUnionId: 'e2e-sales-union', authorAvatarUrl: null, body: '@测试报价员 请确认附件', createdAt: '2026-09-01T09:04:00.000Z', attachments: [{ id: 'e2e-attachment', name: '报价凭证.png', contentType: 'image/png', url: '/attachment.png' }], mentions } }) })
      return
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ comments: [] }) })
  })

  await page.goto('/quotes/e2e-local-001')
  const panel = await expectDockedCommentPanel(page)
  const editor = panel.locator('[contenteditable="true"]')
  await editor.fill('@')
  const picker = panel.getByRole('listbox', { name: '提及人员' })
  await expect(picker.getByLabel('搜索名字')).toBeVisible()
  await expect(picker.getByText('测试报价员')).toBeVisible()
  await expect(picker.getByText('黄彬琳')).toBeVisible()
  await picker.getByLabel('搜索名字').fill('黄')
  await expect(picker.getByText('黄彬琳')).toBeVisible()
  await expect(picker.getByText('测试报价员')).toHaveCount(0)
  await picker.getByLabel('搜索名字').fill('测试报价员')
  await expect(picker.getByText('测试报价员')).toBeVisible()
  await picker.locator('button').filter({ hasText: '测试报价员' }).click()
  await expect(editor).toContainText('@测试报价员')
  await panel.locator('input[type="file"]').setInputFiles({ name: '报价凭证.png', mimeType: 'image/png', buffer: Buffer.from('fake-image') })
  await expect(panel.getByAltText('报价凭证.png')).toBeVisible()
  await editor.press('End')
  await editor.press('Enter')
  await editor.type('请确认附件')
  await panel.getByRole('button', { name: '发送评论' }).click()
  await expect(panel.getByText('@测试报价员 请确认附件', { exact: true }).last()).toBeVisible()
  await expect(panel.getByAltText('报价凭证.png').last()).toBeVisible()
})

test('locks quote detail editing after a load failure and recovers on retry', async ({ page }) => {
  let retryLoads = 0
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(userPayload) }))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes/e2e-local-001', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quotePayload) }))
  await page.route('**/api/quotes/e2e-quote-001/detail-rows*', async (route) => {
    if (!new URL(route.request().url()).searchParams.has('reload')) {
      // 500 is not auto-retried; 503 GET would be retried by requestJson and hide the error UI.
      await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'quote_detail_load_failed', requestId: 'e2e-detail-load-1' }) })
      return
    }
    retryLoads += 1
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ initialized: true, rows: [] }) })
  })
  await page.route('**/api/quotes/e2e-quote-001/pricing-inputs**', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
    semiFinishedWeight: '', silverPrice: '', silverPriceSource: 'auto', goldPrice: '', quoteQuantity: '', links: [], activeSilverPrice: null,
    calculation, canEdit: true, canEditLinks: false, canEditGoldPrice: false, showLinks: false, showSemiFinishedWeight: true, showSilverPrice: true,
    showGoldPrice: false, canManageSilverPrice: false,
  }) }))
  await page.route('**/api/quotes/e2e-quote-001/operation-records', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ records: [] }) }))

  await page.goto('/quotes/e2e-local-001')
  await expect(page.getByText('报价详情暂时不可用，请稍后重试。 请求 ID：e2e-detail-load-1')).toBeVisible()
  await expect(page.getByRole('button', { name: '添加明细' })).toBeDisabled()
  await page.getByRole('button', { name: '重试加载' }).click()
  await expect(page.getByText('已加载')).toBeVisible()
  expect(retryLoads).toBe(1)
})

test('retries a reference picker load failure without closing the detail page', async ({ page }) => {
  let referenceLoads = 0
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(userPayload) }))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes/e2e-local-001', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quotePayload) }))
  await page.route('**/api/quotes/e2e-quote-001/detail-rows', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ initialized: true, rows: [] }) }))
  await page.route('**/api/quotes/e2e-quote-001/pricing-inputs**', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
    semiFinishedWeight: '', silverPrice: '', silverPriceSource: 'auto', goldPrice: '', quoteQuantity: '', links: [], activeSilverPrice: null,
    calculation, canEdit: true, canEditLinks: false, canEditGoldPrice: false, showLinks: false, showSemiFinishedWeight: true, showSilverPrice: true,
    showGoldPrice: false, canManageSilverPrice: false,
  }) }))
  await page.route('**/api/quotes/e2e-quote-001/operation-records', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ records: [] }) }))
  await page.route('**/api/quotes/e2e-quote-001/references/*', async (route) => {
    referenceLoads += 1
    if (referenceLoads === 1) {
      // 500 is not auto-retried; 503 GET would be retried by requestJson and hide the error UI.
      await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'reference_load_failed', requestId: 'e2e-reference-load-1' }) })
      return
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ category: '链条表', records: [], page: 1, pageSize: 30, total: 0, columns: [], availableColumns: [], filterFields: [], hiddenColumns: [] }) })
  })

  await page.goto('/quotes/e2e-local-001')
  await page.getByRole('heading', { name: '产品信息' }).waitFor()
  const addDetailTrigger = page.getByRole('button', { name: '添加明细' })
  await addDetailTrigger.click()
  const stoneDetailTrigger = page.getByRole('button', { name: '石头明细' })
  await stoneDetailTrigger.click()
  const picker = page.getByRole('dialog', { name: '添加石头明细' })
  await expect(picker.getByLabel('搜索参考记录')).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(picker.getByRole('button', { name: '关闭参考表选择' })).toBeFocused()
  await expect(page.locator('[data-operation-toast]').getByRole('alert').filter({ hasText: 'e2e-reference-load-1' })).toContainText('加载参考表失败，请稍后重试。 请求 ID：e2e-reference-load-1')
  await expect(picker.getByRole('alert')).toHaveCount(0)
  await picker.getByRole('button', { name: '重试加载参考表' }).click()
  await expect.poll(() => referenceLoads).toBe(2)
  await expect(picker.getByText('没有匹配的参考记录')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(picker).toBeHidden()
  await expect(addDetailTrigger).toBeFocused()
})

for (const material of ['不锈钢', 'PT950', 'PT900']) {
test(`opens quote sync for newly enabled ${material} materials`, async ({ page }, testInfo) => {
  const stainlessQuote = { ...quotePayload, material, style: '素链-手链', canEdit: true }
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quoterPayload) }))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes/e2e-local-001', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(stainlessQuote) }))
  await page.route('**/api/quotes/e2e-quote-001/detail-rows', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ initialized: true, rows: [] }) }))
  await page.route('**/api/quotes/e2e-quote-001/pricing-inputs**', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
    semiFinishedWeight: '', silverPrice: '', silverPriceSource: 'auto', goldPrice: '', quoteQuantity: '', links: [], activeSilverPrice: null,
    calculation, canEdit: true, canEditLinks: true, canEditGoldPrice: false, showLinks: true, showSemiFinishedWeight: false, showSilverPrice: false,
    showGoldPrice: false, canManageSilverPrice: false,
  }) }))
  await page.route('**/api/quotes/e2e-quote-001/operation-records**', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ records: [] }) }))
  await page.route('**/api/quotes/e2e-quote-001/sync-candidates**', async (route) => route.fulfill({ json: { candidates: [], page: 1, pageSize: 20, total: 0 } }))

  await page.goto('/quotes/e2e-local-001')
  await expect(page.getByRole('heading', { name: '产品信息' })).toBeVisible()
  await expect(page.getByRole('button', { name: '保存', exact: true })).toBeVisible()
  await page.getByRole('button', { name: '复用其他报价明细', exact: true }).click()
  const modal = page.getByRole('dialog', { name: '从其他报价同步' })
  await expect(modal.getByText('没有匹配的可同步报价')).toBeVisible()
  await expect(modal).toContainText(material === '不锈钢' ? 'S925、合金、铜或不锈钢' : 'K金及铂金')
  await expect(page.locator('[data-operation-toast]').getByRole('alert')).toHaveCount(0)
  await page.screenshot({ path: testInfo.outputPath('enabled-material-sync.png') })
  await modal.getByRole('button', { name: '工费审核', exact: true }).click()
  await expect(modal).toContainText('全部报价员、所有状态')
})
}

test('shows quote sync for k-gold materials and includes platinum candidates', async ({ page }) => {
  const goldQuote = { ...quotePayload, material: '10K', style: '戒指', canEdit: true }
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quoterPayload) }))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes/e2e-local-001', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(goldQuote) }))
  await page.route('**/api/quotes/e2e-quote-001/detail-rows', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ initialized: true, rows: [] }) }))
  await page.route('**/api/quotes/e2e-quote-001/pricing-inputs**', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
    semiFinishedWeight: '', silverPrice: '', silverPriceSource: 'auto', goldPrice: '500', quoteQuantity: '', links: [], activeSilverPrice: null,
    calculation, canEdit: true, canEditLinks: true, canEditGoldPrice: true, showLinks: true, showSemiFinishedWeight: false, showSilverPrice: false,
    showGoldPrice: true, canManageSilverPrice: false,
  }) }))
  await page.route('**/api/quotes/e2e-quote-001/operation-records', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ records: [] }) }))
  await page.route('**/api/quotes/e2e-quote-001/sync-candidates**', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ candidates: [], page: 1, pageSize: 20, total: 0 }) })
  })

  await page.goto('/quotes/e2e-local-001')
  await expect(page.getByRole('heading', { name: '产品信息' })).toBeVisible()
  await expect(page.locator('#quote-product-info [data-workspace-action-bar]').getByRole('button')).toHaveText(['复用报价明细', '保存'])
  await expect(page.locator('#quote-product-info [data-workspace-action-bar]').getByRole('button', { name: '保存', exact: true })).toBeDisabled()
  await page.getByRole('button', { name: '复用其他报价明细', exact: true }).click()
  const modal = page.getByRole('dialog', { name: '从其他报价同步' })
  await expect(modal).toContainText('仅显示同一款式且材质为 K金及铂金（9K、10K、14K、18K、24K、PT950、PT900）的报价')
  await expect(modal).not.toContainText('S925、合金或铜')
})

test('retries sync candidate load failure without closing the modal', async ({ page }) => {
  let candidateLoads = 0
  let retryRequested = false
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quoterPayload) }))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes/e2e-local-001', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quotePayload) }))
  await page.route('**/api/quotes/e2e-quote-001/detail-rows', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ initialized: true, rows: [] }) }))
  await page.route('**/api/quotes/e2e-quote-001/pricing-inputs**', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
    semiFinishedWeight: '', silverPrice: '', silverPriceSource: 'auto', goldPrice: '', quoteQuantity: '', links: [], activeSilverPrice: null,
    calculation, canEdit: true, canEditLinks: false, canEditGoldPrice: false, showLinks: false, showSemiFinishedWeight: true, showSilverPrice: true,
    showGoldPrice: false, canManageSilverPrice: false,
  }) }))
  await page.route('**/api/quotes/e2e-quote-001/operation-records', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ records: [] }) }))
  await page.route('**/api/quotes/e2e-quote-001/sync-candidates**', async (route) => {
    candidateLoads += 1
    if (!retryRequested) {
      await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'sync_candidates_load_failed', requestId: 'e2e-sync-candidates-1' }) })
      return
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ candidates: [], page: 1, pageSize: 20, total: 0 }) })
  })

  await page.goto('/quotes/e2e-local-001')
  await page.getByRole('heading', { name: '产品信息' }).waitFor()
  await page.getByRole('button', { name: '复用其他报价明细', exact: true }).click()
  const modal = page.getByRole('dialog', { name: '从其他报价同步' })
  await expect(modal).toContainText('仅显示同一款式且材质为 S925、合金、铜或不锈钢的报价。')
  await expect(page.locator('[data-operation-toast]').getByRole('alert').filter({ hasText: 'e2e-sync-candidates-1' })).toContainText('加载可同步报价失败，请稍后重试。 请求 ID：e2e-sync-candidates-1')
  await expect(modal.getByRole('alert')).toHaveCount(0)
  retryRequested = true
  await modal.getByRole('button', { name: '重试加载可同步报价' }).click()
  await expect.poll(() => candidateLoads).toBeGreaterThanOrEqual(2)
  await expect(modal.getByText('没有匹配的可同步报价')).toBeVisible()
  expect(candidateLoads).toBeGreaterThanOrEqual(2)
})

test('summarizes operation records and expands the timeline', async ({ page }) => {
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(userPayload) }))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes/e2e-local-001', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quotePayload) }))
  await page.route('**/api/quotes/e2e-quote-001/detail-rows', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ initialized: true, rows: [] }) }))
  await page.route('**/api/quotes/e2e-quote-001/pricing-inputs**', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
    semiFinishedWeight: '', silverPrice: '', silverPriceSource: 'auto', goldPrice: '', quoteQuantity: '', links: [], activeSilverPrice: null,
    calculation, canEdit: true, canEditLinks: false, canEditGoldPrice: false, showLinks: false, showSemiFinishedWeight: true, showSilverPrice: true,
    showGoldPrice: false, canManageSilverPrice: false,
  }) }))
  await page.route('**/api/quotes/e2e-quote-001/operation-records*', async (route) => {
    const records = Array.from({ length: 6 }, (_, index) => ({ id: `operation-${index + 1}`, kind: index === 0 ? 'create' : 'save', label: index === 0 ? '创建报价' : '保存报价', actorName: `操作人 ${index + 1}`, actorUnionId: `operator-${index + 1}`, beforeStatus: null, afterStatus: null, reason: null, createdAt: `2026-09-01T09:0${index}:00.000Z` }))
    const view = new URL(route.request().url()).searchParams.get('view')
    const result = view === 'summary' ? [records[0], records[1], records[4], records[5]] : records
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ records: result, total: 6, page: 1, pageSize: view === 'summary' ? 4 : 50 }) })
  })

  await page.goto('/quotes/e2e-local-001')
  await expect(page.getByRole('heading', { name: '操作记录' })).toBeVisible()
  const operationSection = page.getByRole('heading', { name: '操作记录' }).locator('..').locator('..')
  await expect(operationSection).toContainText('已展示最早 2 次和最近 2 次，中间省略 2 次')
  await expect(operationSection).toContainText('操作人 1')
  await expect(operationSection).toContainText('操作人 6')
  await expect(operationSection).not.toContainText('操作人 3')
  await expect(operationSection.getByTitle('第 1 次创建记录')).toBeVisible()
  await expect(operationSection.getByTitle('第 5 次保存记录')).toBeVisible()
  await page.getByRole('button', { name: '查看更多操作记录' }).click()
  await expect(operationSection).toContainText('操作人 3')
  await expect(operationSection).not.toContainText('已展示最早 2 次和最近 2 次')
  await expect(page.getByRole('button', { name: '上一页操作记录' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '下一页操作记录' })).toHaveCount(0)
})

test('shows a historical import operation record for an old-system quote', async ({ page }) => {
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(userPayload) }))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes/e2e-local-001', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quotePayload) }))
  await page.route('**/api/quotes/e2e-quote-001/detail-rows', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ initialized: true, rows: [] }) }))
  await page.route('**/api/quotes/e2e-quote-001/pricing-inputs**', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
    semiFinishedWeight: '', silverPrice: '', silverPriceSource: 'auto', goldPrice: '', quoteQuantity: '', links: [], activeSilverPrice: null,
    calculation, canEdit: true, canEditLinks: false, canEditGoldPrice: false, showLinks: false, showSemiFinishedWeight: true, showSilverPrice: true,
    showGoldPrice: false, canManageSilverPrice: false,
  }) }))
  await page.route('**/api/quotes/e2e-quote-001/operation-records*', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      records: [
        {
          id: 'operation-import',
          kind: 'create',
          label: '历史记录导入',
          actorName: '黄彬琳',
          actorUnionId: 'e2e-admin-union',
          beforeStatus: null,
          afterStatus: null,
          reason: null,
          createdAt: '2026-09-09T09:45:12.000Z',
        },
        {
          id: 'operation-save',
          kind: 'save',
          label: '保存报价明细',
          actorName: '黄晓玲',
          actorUnionId: 'e2e-quoter-union',
          beforeStatus: null,
          afterStatus: null,
          reason: null,
          createdAt: '2026-09-21T09:50:00.000Z',
        },
      ],
      total: 2,
      page: 1,
      pageSize: 4,
    }),
  }))

  await page.goto('/quotes/e2e-local-001')
  await expect(page.getByRole('heading', { name: '操作记录' })).toBeVisible()
  const operationSection = page.getByRole('heading', { name: '操作记录' }).locator('..').locator('..')
  await expect(operationSection).toContainText('历史记录导入')
  await expect(operationSection).toContainText('黄彬琳')
  await expect(operationSection.getByTitle('第 1 次创建记录')).toBeVisible()
  await expect(operationSection).toContainText('保存报价明细')
  await expect(operationSection).not.toContainText('暂无创建、审批或保存记录')
})

test('shows the original Feishu record id on a copied quote operation record', async ({ page }) => {
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(userPayload) }))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes/e2e-local-001', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quotePayload) }))
  await page.route('**/api/quotes/e2e-quote-001/detail-rows', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ initialized: true, rows: [] }) }))
  await page.route('**/api/quotes/e2e-quote-001/pricing-inputs**', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
    semiFinishedWeight: '', silverPrice: '', silverPriceSource: 'auto', goldPrice: '', quoteQuantity: '', links: [], activeSilverPrice: null,
    calculation, canEdit: true, canEditLinks: false, canEditGoldPrice: false, showLinks: false, showSemiFinishedWeight: true, showSilverPrice: true,
    showGoldPrice: false, canManageSilverPrice: false,
  }) }))
  await page.route('**/api/quotes/e2e-quote-001/operation-records*', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      records: [{
        id: 'operation-copy',
        kind: 'save',
        label: '复制报价',
        actorName: '邹小红',
        actorUnionId: 'e2e-sales-union',
        beforeStatus: null,
        afterStatus: null,
        reason: null,
        sourceRecordId: 'recvSourceQuote',
        createdAt: '2026-09-18T07:50:03.000Z',
      }],
      total: 1,
      page: 1,
      pageSize: 4,
    }),
  }))

  await page.goto('/quotes/e2e-local-001')
  await expect(page.getByRole('heading', { name: '操作记录' })).toBeVisible()
  const operationSection = page.getByRole('heading', { name: '操作记录' }).locator('..').locator('..')
  await expect(operationSection).toContainText('复制报价')
  await expect(operationSection).toContainText('原记录 ID')
  const sourceLink = operationSection.getByRole('link', { name: 'recvSourceQuote' })
  await expect(sourceLink).toBeVisible()
  await expect(sourceLink).toHaveAttribute('href', '/quotes/recvSourceQuote')
  await expect(operationSection).not.toContainText('11111111-1111-4111-8111-111111111111')
})

test('locks sync actions while applying a draft and refreshes the saved quote', async ({ page }) => {
  let quoteLoads = 0
  let applyRequests = 0
  let detailPutRequests = 0
  let pricingPutRequests = 0
  const refreshedQuote = { ...quotePayload, amount: '¥12.00' }
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quoterPayload) }))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  const fulfillQuote = async (route: Parameters<Parameters<typeof page.route>[1]>[0]) => {
    quoteLoads += 1
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quoteLoads > 1 ? refreshedQuote : quotePayload) })
  }
  await page.route('**/api/quotes/e2e-local-001', fulfillQuote)
  await page.route('**/api/quotes/e2e-quote-001', fulfillQuote)
  await page.route('**/api/quotes/e2e-quote-001/detail-rows', async (route) => {
    if (route.request().method() === 'PUT') detailPutRequests += 1
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ initialized: true, rows: [] }) })
  })
  await page.route('**/api/quotes/e2e-quote-001/pricing-inputs**', async (route) => {
    if (route.request().method() === 'PUT') pricingPutRequests += 1
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        semiFinishedWeight: '', silverPrice: '', silverPriceSource: 'auto', goldPrice: '', quoteQuantity: '', links: [], activeSilverPrice: null,
        calculation, canEdit: true, canEditLinks: false, canEditGoldPrice: false, showLinks: false, showSemiFinishedWeight: true, showSilverPrice: true,
        showGoldPrice: false, canManageSilverPrice: false,
      }),
    })
  })
  await page.route('**/api/quotes/e2e-quote-001/operation-records', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ records: [] }) }))
  await page.route('**/api/quotes/e2e-quote-001/sync-candidates**', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ candidates: [{ recordId: 'e2e-source-001', customer: '同步后的客户', status: '业务确认', description: '同步源报价', updatedAt: '2026-09-01T09:00:00.000Z' }], page: 1, pageSize: 20, total: 1 }) }))
  await page.route('**/api/quotes/e2e-quote-001/sync-drafts', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
    draftId: 'e2e-sync-draft-001', source: { recordId: 'e2e-source-001', customer: '同步后的客户', updatedAt: '2026-09-01T09:00:00.000Z' },
    product: { customer: '测试客户', specification: '', qualityRequirement: '', castingWeight: '' },
    rows: [{ id: 's-stone', groupKey: '石头明细', unitPrice: '7' }],
    pricing: { silverPrice: '16', silverPriceSource: 'auto', goldPrice: '', quoteQuantity: '2', links: [] },
  }) }))
  await page.route('**/api/quotes/e2e-quote-001/sync-drafts/apply', async (route) => {
    applyRequests += 1
    await new Promise((resolve) => setTimeout(resolve, 250))
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ applied: true, draftId: 'e2e-sync-draft-001', version: 2 }) })
  })

  await page.goto('/quotes/e2e-local-001')
  await expect(page.getByRole('heading', { name: '产品信息' })).toBeVisible()
  const syncTrigger = page.getByRole('button', { name: '复用其他报价明细', exact: true })
  await syncTrigger.click()
  const modal = page.getByRole('dialog', { name: '从其他报价同步' })
  await expect(modal.getByLabel('搜索候选报价')).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(modal.getByRole('button', { name: '工费审核', exact: true })).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(modal.getByRole('button', { name: '珠宝报价', exact: true })).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(modal.getByRole('button', { name: '关闭同步报价' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(modal).toBeHidden()
  await expect(syncTrigger).toBeFocused()
  await syncTrigger.click()
  await modal.getByRole('button', { name: '选择e2e-source-001' }).click()
  await expect(page.getByText('已载入倒模重量、报价明细和备注，请点击保存后写入报价')).toBeVisible()
  await expect(page.getByLabel('客户名称')).toHaveValue('测试客户')
  const syncButton = page.getByRole('button', { name: '复用其他报价明细', exact: true })
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect(syncButton).toBeDisabled()
  await expect(page.getByRole('button', { name: '保存中...' })).toBeVisible()
  await expect(page.getByLabel('客户名称')).toHaveValue('测试客户')
  await expect.poll(() => quoteLoads).toBeGreaterThanOrEqual(2)
  expect(applyRequests).toBe(1)
  expect(detailPutRequests).toBe(0)
  expect(pricingPutRequests).toBe(0)
  expect(quoteLoads).toBeGreaterThanOrEqual(2)
})

test('switches among multiple quote product images in the detail pane', async ({ page }) => {
  const pixel = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
  const multiImageQuote = {
    ...quotePayload,
    image: `${pixel}#front`,
    images: [
      { url: `${pixel}#front`, name: '正面.png' },
      { url: `${pixel}#side`, name: '侧面.png' },
    ],
  }
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(userPayload) }))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes/e2e-local-001', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(multiImageQuote) }))
  await page.route('**/api/quotes/e2e-quote-001/detail-rows', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ initialized: true, rows: [] }) }))
  await page.route('**/api/quotes/e2e-quote-001/pricing-inputs**', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      semiFinishedWeight: '', silverPrice: '', silverPriceSource: 'auto', goldPrice: '', quoteQuantity: '', links: [], activeSilverPrice: null,
      calculation, canEdit: true, canEditLinks: false, canEditGoldPrice: false, showLinks: true, showSemiFinishedWeight: true, showSilverPrice: true,
      showGoldPrice: false, canManageSilverPrice: false,
    }),
  }))
  await page.route('**/api/quotes/e2e-quote-001/operation-records', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ records: [] }) }))

  await page.goto('/quotes/e2e-local-001')
  await expect(page.getByRole('heading', { name: '产品信息' })).toBeVisible()
  const pane = page.locator('#quote-product-info')
  await expect(pane.getByRole('img', { name: '正面.png' })).toBeVisible()
  await expect(pane.getByText('1 / 2')).toBeVisible()
  await pane.getByRole('button', { name: '下一张产品图片' }).click()
  await expect(pane.getByRole('img', { name: '侧面.png' })).toBeVisible()
  await expect(pane.getByText('2 / 2')).toBeVisible()
  await pane.getByRole('button', { name: '放大查看侧面.png' }).click()
  const viewer = page.getByRole('dialog').filter({ has: page.getByRole('button', { name: '关闭图片预览', exact: true }) })
  await expect(viewer.getByRole('img', { name: '侧面.png' })).toBeVisible()
  await viewer.getByRole('button', { name: '下一张图片' }).click()
  await expect(viewer.getByRole('img', { name: '正面.png' })).toBeVisible()
})

test('lets a salesperson add and delete product images only when the quote is editable', async ({ page }) => {
  const pixel = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
  const first = { url: `${pixel}#front`, name: '正面.png', id: 'asset:front' }
  const second = { url: `${pixel}#added`, name: 'added.png', id: 'asset:added' }
  let current = {
    ...quotePayload,
    canEditImages: true,
    image: first.url,
    images: [first],
  }
  let imagePuts = 0
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(userPayload) }))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes/e2e-local-001', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(current) }))
  await page.route('**/api/quotes/e2e-quote-001/images', async (route) => {
    imagePuts += 1
    current = imagePuts === 1
      ? { ...current, images: [first, second], image: first.url }
      : { ...current, images: [first], image: first.url }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(current) })
  })
  await page.route('**/api/quotes/e2e-quote-001/detail-rows', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ initialized: true, rows: [] }) }))
  await page.route('**/api/quotes/e2e-quote-001/pricing-inputs**', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      semiFinishedWeight: '', silverPrice: '', silverPriceSource: 'auto', goldPrice: '', quoteQuantity: '', links: [], activeSilverPrice: null,
      calculation, canEdit: true, canEditLinks: false, canEditGoldPrice: false, showLinks: true, showSemiFinishedWeight: true, showSilverPrice: true,
      showGoldPrice: false, canManageSilverPrice: false,
    }),
  }))
  await page.route('**/api/quotes/e2e-quote-001/operation-records', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ records: [] }) }))

  await page.goto('/quotes/e2e-local-001')
  const pane = page.locator('#quote-product-info')
  await expect(pane.getByRole('button', { name: '添加产品图片' })).toBeVisible()
  await expect(pane.getByRole('button', { name: '删除当前产品图片' })).toBeDisabled()
  const imageData = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 64
    canvas.getContext('2d')!.fillRect(0, 0, 64, 64)
    return canvas.toDataURL('image/png').split(',')[1]!
  })
  await pane.getByLabel('添加产品图片文件').setInputFiles({
    name: 'added.png',
    mimeType: 'image/png',
    buffer: Buffer.from(imageData, 'base64'),
  })
  await expect.poll(() => imagePuts).toBe(1)
  await expect(pane.getByText('2 / 2')).toBeVisible()
  await expect(pane.getByRole('button', { name: '删除当前产品图片' })).toBeEnabled()
  await pane.getByRole('button', { name: '删除当前产品图片' }).click()
  await page.getByRole('dialog', { name: '删除产品图片' }).getByRole('button', { name: '删除' }).click()
  await expect.poll(() => imagePuts).toBe(2)
  await expect(pane.getByText('2 / 2')).toHaveCount(0)
  await expect(pane.getByRole('button', { name: '删除当前产品图片' })).toBeDisabled()

  current = { ...quotePayload, canEdit: true, canEditImages: false, status: '报价审核', image: first.url, images: [first] }
  await page.goto('/quotes/e2e-local-001')
  await expect(page.getByRole('heading', { name: '产品信息' })).toBeVisible()
  await expect(page.locator('#quote-product-info').getByRole('button', { name: '添加产品图片' })).toHaveCount(0)
})

test('uses numeric compare and image empty filters in the reference picker', async ({ page }) => {
  const quoterPayload = {
    user: {
      unionId: 'e2e-quoter-union',
      name: '测试报价员',
      enName: null,
      email: 'quoter@example.com',
      avatarUrl: null,
      roles: [{ code: 'quoter', name: '报价员' }],
    },
  }
  const referenceRequests: string[] = []
  const referenceBody = {
    category: '石头表',
    records: [{
      businessId: 'ST-001',
      fields: [
        { label: '石头材质', value: '锆石' },
        { label: '石头规格', value: '1.5mm' },
        { label: '单价(CNY)', value: '0.08' },
      ],
      images: [{ label: '图片', url: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', name: 'stone.png' }],
    }],
    page: 1,
    pageSize: 30,
    total: 1,
    columns: ['石头材质', '石头规格', '单价(CNY)', '图片'],
    availableColumns: ['石头材质', '石头规格', '单价(CNY)', '图片'],
    filterFields: [
      { label: '石头材质', type: 'select', options: ['锆石'] },
      { label: '石头规格', type: 'text', options: [] },
      { label: '单价(CNY)', type: 'number', options: [] },
      { label: '图片', type: 'image', options: [] },
    ],
    hiddenColumns: [],
  }
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(quoterPayload) }))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes/e2e-local-001', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...quotePayload, canEdit: true }) }))
  await page.route('**/api/quotes/e2e-quote-001/detail-rows', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ initialized: true, rows: [] }) }))
  await page.route('**/api/quotes/e2e-quote-001/pricing-inputs**', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
    semiFinishedWeight: '', silverPrice: '', silverPriceSource: 'auto', goldPrice: '', quoteQuantity: '', links: [], activeSilverPrice: null,
    calculation, canEdit: true, canEditLinks: false, canEditGoldPrice: false, showLinks: false, showSemiFinishedWeight: true, showSilverPrice: true,
    showGoldPrice: false, canManageSilverPrice: false,
  }) }))
  await page.route('**/api/quotes/e2e-quote-001/operation-records', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ records: [] }) }))
  await page.route('**/api/quotes/e2e-quote-001/references/**', async (route) => {
    referenceRequests.push(route.request().url())
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(referenceBody) })
  })

  await page.goto('/quotes/e2e-local-001')
  await page.getByRole('heading', { name: '产品信息' }).waitFor()
  await page.getByRole('button', { name: /石头成本/ }).click()
  const formulaDialog = page.getByRole('dialog', { name: '石头明细' })
  await expect(formulaDialog).toBeVisible()
  await formulaDialog.getByRole('button', { name: '从参考表添加石头明细' }).click()
  const picker = page.getByRole('dialog', { name: '添加石头明细' })
  await expect(picker.getByRole('button', { name: '筛选单价(CNY)' })).toBeVisible()
  const priceHeader = picker.getByRole('columnheader', { name: /单价\(CNY\)/ })
  const priceTitle = priceHeader.locator('span').first()
  const priceFilter = picker.getByRole('button', { name: '筛选单价(CNY)' })
  const titleBox = await priceTitle.boundingBox()
  const filterBox = await priceFilter.boundingBox()
  expect(titleBox && filterBox).toBeTruthy()
  expect(filterBox!.x - (titleBox!.x + titleBox!.width)).toBeLessThan(16)
  await picker.getByRole('button', { name: '筛选单价(CNY)' }).click()
  const numberFilter = page.getByRole('dialog', { name: '列筛选' })
  await expect(numberFilter.getByRole('button', { name: '按数值' })).toBeVisible()
  await expect(numberFilter.getByText('包含内容')).toHaveCount(0)
  await expect(numberFilter.getByText('包含文本')).toHaveCount(0)
  await numberFilter.locator('select').selectOption('greaterThan')
  await numberFilter.getByPlaceholder('输入数值').fill('0.05')
  await numberFilter.getByRole('button', { name: '应用' }).click()
  await expect.poll(() => {
    const url = referenceRequests.at(-1)
    return url ? new URL(url).searchParams.get('columnFilters') : null
  }).toContain('"operator":"greaterThan"')

  await picker.getByRole('button', { name: '筛选图片' }).click()
  const imageFilter = page.getByRole('dialog', { name: '列筛选' })
  await expect(imageFilter.getByRole('button', { name: '为空', exact: true })).toBeVisible()
  await expect(imageFilter.getByRole('button', { name: '不为空', exact: true })).toBeVisible()
  await expect(imageFilter.getByRole('button', { name: '包含文本' })).toHaveCount(0)
  await expect(imageFilter.getByText('包含内容')).toHaveCount(0)
  await imageFilter.getByRole('button', { name: '不为空', exact: true }).click()
  await imageFilter.getByRole('button', { name: '应用' }).click()
  await expect.poll(() => {
    const url = referenceRequests.at(-1)
    return url ? JSON.parse(new URL(url).searchParams.get('columnFilters') ?? '[]') : []
  }).toEqual(expect.arrayContaining([
    expect.objectContaining({ field: '单价(CNY)', operator: 'greaterThan', values: ['0.05'] }),
    expect.objectContaining({ field: '图片', empty: 'not_empty' }),
  ]))
})
