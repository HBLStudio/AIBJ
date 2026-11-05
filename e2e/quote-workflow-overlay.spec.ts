import { expect, test } from '@playwright/test'
import { calculateQuoteCost } from '../shared/quote-calculation'
import { mockEmptyQuoteComments } from './mockComments'

test('quote workflow dialog covers the viewport outside the sticky detail toolbar', async ({ page }, testInfo) => {
  const recordId = 'e2e-workflow-overlay'
  const calculation = calculateQuoteCost('S925', { 材质: 'S925', 款式: '戒指' }, [])
  const quote = {
    feishuRecordId: recordId, localId: recordId, item: '弹窗布局验证戒指',
    material: 'S925', style: '戒指', customer: '测试客户', status: '报价审核',
    amount: '¥0.00', image: null, images: [], canEdit: true,
    description: '报价处理弹窗布局验证', recognitionResult: null, recognitionDetails: [], calculation,
  }
  let mutations = 0
  await page.route('**/api/**', route => {
    if (route.request().method() !== 'GET') mutations += 1
    return route.fulfill({ json: {} })
  })
  await mockEmptyQuoteComments(page)
  await page.route('**/api/auth/me', route => route.fulfill({ json: {
    user: { unionId: 'e2e-quoter-union', name: '测试报价员', roles: [{ code: 'quoter', name: '报价员' }] },
  } }))
  await page.route('**/api/quotes/events', route => route.fulfill({ contentType: 'text/event-stream', body: '' }))
  await page.route(`**/api/quotes/${recordId}`, route => route.fulfill({ json: quote }))
  await page.route(`**/api/quotes/${recordId}/detail-rows**`, route => route.fulfill({ json: { initialized: true, rows: [] } }))
  await page.route(`**/api/quotes/${recordId}/operation-records**`, route => route.fulfill({ json: { records: [] } }))
  await page.route(`**/api/quotes/${recordId}/pricing-inputs**`, route => route.fulfill({ json: {
    semiFinishedWeight: '', silverPrice: '', silverPriceSource: 'auto', goldPrice: '',
    quoteQuantity: '', links: [], activeSilverPrice: null, calculation,
    canEdit: true, canEditLinks: false, canEditGoldPrice: false, canManageSilverPrice: false,
    showLinks: false, showSemiFinishedWeight: true, showSilverPrice: true, showGoldPrice: false,
  } }))
  await page.route('**/api/quote-assignees?**', route => route.fulfill({ json: {
    users: [{ unionId: 'e2e-other-quoter', name: '另一位报价员', quoteReviewCount: 0 }], defaultUnionId: '',
  } }))

  await page.goto(`/quotes/${recordId}`)
  const trigger = page.getByRole('button', { name: '处理报价', exact: true })
  await trigger.click()
  const dialog = page.getByRole('dialog', { name: '处理报价', exact: true })
  const overlay = page.locator('body > .ui-overlay').filter({ has: dialog })
  await expect(overlay).toHaveCount(1)
  await dialog.evaluate(async element => {
    await Promise.all(element.getAnimations({ subtree: true }).map(animation => animation.finished))
  })
  const viewport = page.viewportSize()!
  const overlayBox = await overlay.boundingBox()
  expect(overlayBox).toEqual({ x: 0, y: 0, width: viewport.width, height: viewport.height })
  const dialogBox = (await dialog.boundingBox())!
  expect(Math.abs(dialogBox.x + dialogBox.width / 2 - viewport.width / 2)).toBeLessThan(2)
  expect(Math.abs(dialogBox.y + dialogBox.height / 2 - viewport.height / 2)).toBeLessThan(2)
  await expect(dialog.getByRole('heading', { name: '处理报价', exact: true })).toBeVisible()
  await expect(dialog.getByRole('button', { name: '关闭弹窗' })).toBeFocused()
  await expect(dialog.getByRole('button', { name: '确认通过' })).toBeEnabled()
  expect(await overlay.evaluate(element => [
    [8, 8], [window.innerWidth - 8, 8],
    [8, window.innerHeight - 8], [window.innerWidth - 8, window.innerHeight - 8],
  ].every(([x, y]) => document.elementFromPoint(x, y) === element))).toBe(true)
  await page.screenshot({ path: testInfo.outputPath('quote-workflow-fullscreen.png') })

  await page.keyboard.press('Shift+Tab')
  await expect(dialog.getByRole('button', { name: '确认通过' })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(dialog.getByRole('button', { name: '关闭弹窗' })).toBeFocused()
  await dialog.getByRole('button', { name: '退回', exact: true }).click()
  await expect(dialog.getByRole('button', { name: '确认退回' })).toBeDisabled()
  await dialog.getByRole('textbox', { name: '退回备注（必填）' }).fill('需要补充报价说明')
  await expect(dialog.getByRole('button', { name: '确认退回' })).toBeEnabled()
  await dialog.getByRole('button', { name: '转交', exact: true }).click()
  await expect(dialog.getByRole('button', { name: '确认转交' })).toBeDisabled()
  await dialog.getByRole('button', { name: '转交报价员', exact: true }).click()
  await dialog.getByRole('option', { name: /另一位报价员/ }).click()
  await dialog.getByRole('textbox', { name: '转交说明（必填）' }).fill('请协助处理')
  await expect(dialog.getByRole('button', { name: '确认转交' })).toBeEnabled()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(trigger).toBeFocused()
  await trigger.click()
  await overlay.click({ position: { x: 8, y: 8 } })
  await expect(dialog).toBeHidden()
  await expect(trigger).toBeFocused()
  expect(mutations).toBe(0)
})
