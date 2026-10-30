import { expect, type Locator, type Page } from '@playwright/test'

export async function mockEmptyQuoteComments(page: Page) {
  await page.route(/\/api\/quotes\/[^/?]+\/comments(?:\?.*)?$/, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ comments: [] }) })
  })
}

export async function expectDockedCommentPanel(page: Page) {
  const panel = page.getByRole('complementary', { name: '评论区' })
  await expect(panel).toBeVisible()
  await expect(page.getByRole('button', { name: '展开评论区' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '收起评论区' })).toHaveCount(0)
  const product = page.getByRole('heading', { name: '产品信息' })
  await expect(product).toBeVisible()
  const productBox = await product.boundingBox()
  const panelBox = await panel.boundingBox()
  expect(productBox).toBeTruthy()
  expect(panelBox).toBeTruthy()
  const desktop = (page.viewportSize()?.width ?? 0) >= 1280
  if (desktop) expect(panelBox!.x).toBeGreaterThan(productBox!.x)
  else expect(panelBox!.y).toBeGreaterThan(productBox!.y + productBox!.height)
  const send = panel.getByRole('button', { name: '发送评论' })
  await expect(send).toBeVisible()
  if (!desktop) await send.scrollIntoViewIfNeeded()
  const sendBox = await send.boundingBox()
  const viewport = page.viewportSize()
  expect(sendBox).toBeTruthy()
  expect(viewport).toBeTruthy()
  expect(sendBox!.y).toBeGreaterThanOrEqual(0)
  expect(sendBox!.y + sendBox!.height).toBeLessThanOrEqual(viewport!.height + 1)
  const typePicker = panel.getByRole('button', { name: '评论类型' })
  if (await typePicker.count()) {
    await expect(typePicker).toBeVisible()
    const typeBox = await typePicker.boundingBox()
    expect(typeBox).toBeTruthy()
    expect(typeBox!.y).toBeGreaterThanOrEqual(0)
    expect(typeBox!.y + typeBox!.height).toBeLessThanOrEqual(viewport!.height + 1)
  }
  return panel
}

export async function expectCommentBodyUnclipped(panel: Locator, bodyText: string) {
  const body = panel.locator('[data-comment-body]').filter({ hasText: bodyText }).first()
  await body.scrollIntoViewIfNeeded()
  await expect(body).toContainText(bodyText)
  await expect.poll(async () => body.evaluate((element) => {
    const bodyBox = element.getBoundingClientRect()
    const card = element.closest('article')
    if (!card) return 0
    const cardBox = card.getBoundingClientRect()
    const insideCard = bodyBox.top >= cardBox.top - 1 && bodyBox.bottom <= cardBox.bottom + 1
    return insideCard ? bodyBox.height : 0
  })).toBeGreaterThan(8)
}
