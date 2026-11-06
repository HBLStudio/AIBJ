import { expect, test } from '@playwright/test'
import { calculateQuoteCost } from '../shared/quote-calculation'
import { mockEmptyQuoteComments } from './mockComments'

for (const editable of [true, false]) {
  test(`shows unit-suffixed casting weight with ${editable ? 'editable' : 'read-only'} product fields`, async ({ page }, testInfo) => {
    let currentWeight = '3g'
    let customer = '测试客户'
    const patches: Record<string, unknown>[] = []
    const fields = () => ({ 材质: 'S925', 款式: '戒指', 银价: '13.5', 倒模重量: currentWeight, 识别结果: '{"倒模重量":"3g"}' })
    const calculation = () => calculateQuoteCost('S925', fields(), [])
    const quote = () => ({
      businessId: 'BJ202610280045', feishuRecordId: 'e2e-weight-units', localId: 'e2e-weight-units-local',
      material: 'S925', style: '戒指', item: '重量显示回归', customer, status: '审核通过', amount: '¥40.50',
      submittedAt: '', description: '重量单位显示回归', image: null, images: [],
      castingWeight: currentWeight, recognitionResult: fields().识别结果, recognitionDetails: [],
      canEdit: editable, calculation: calculation(),
    })
    await mockEmptyQuoteComments(page)
    await page.route('**/api/auth/me', route => route.fulfill({ json: {
      user: { unionId: 'e2e-quoter-union', name: '测试报价员', roles: [{ code: 'quoter', name: '报价员' }] },
    } }))
    await page.route('**/api/quotes/events', route => route.fulfill({ contentType: 'text/event-stream', body: '' }))
    await page.route('**/api/workflow/next**', route => route.fulfill({ json: { recordId: null } }))
    await page.route('**/api/quotes/*/operation-records**', route => route.fulfill({ json: { records: [] } }))
    await page.route('**/api/quotes/*/detail-rows**', route => route.fulfill({ json: { initialized: true, rows: [], calculation: calculation() } }))
    await page.route('**/api/quotes/*/pricing-inputs**', route => route.fulfill({ json: {
      semiFinishedWeight: '0', silverPrice: '13.5', silverPriceSource: 'auto', goldPrice: '', quoteQuantity: '1', links: [], activeSilverPrice: null,
      calculation: calculation(), canEdit: editable, canEditLinks: editable, canEditGoldPrice: false, canManageSilverPrice: false,
      showLinks: true, showSemiFinishedWeight: true, showSilverPrice: true, showGoldPrice: false,
    } }))
    const quoteRoute = async (route: import('@playwright/test').Route) => {
      if (route.request().method() === 'PATCH') {
        const body = route.request().postDataJSON() as Record<string, unknown>
        patches.push(body)
        if (Object.hasOwn(body, 'castingWeight')) currentWeight = String(body.castingWeight)
        if (Object.hasOwn(body, 'customer')) customer = String(body.customer)
      }
      await route.fulfill({ json: quote() })
    }
    await page.route('**/api/quotes/e2e-weight-units', quoteRoute)
    await page.route('**/api/quotes/BJ202610280045', quoteRoute)

    await page.goto('/quotes/e2e-weight-units')
    const weight = page.getByLabel('倒模重量', { exact: true })
    const save = page.getByRole('button', { name: '保存', exact: true })
    await expect(weight).toHaveValue('3', { timeout: 3000 })
    await expect(weight).toHaveAttribute('type', 'number')
    if (editable) await expect(save).toBeDisabled()
    else await expect(save).toHaveCount(0)
    const silver = page.locator('[data-quote-cost-item="银值"]')
    await expect(silver).toContainText('40.50')
    await page.screenshot({ path: testInfo.outputPath('casting-weight-units.png'), fullPage: true })
    await page.reload()
    await expect(weight).toHaveValue('3')
    if (editable) await expect(save).toBeDisabled()
    else await expect(save).toHaveCount(0)
    expect(patches).toHaveLength(0)

    if (editable) {
      await page.getByLabel('客户名称', { exact: true }).fill('新客户')
      await save.click()
      await expect(save).toBeDisabled()
      expect(patches).toHaveLength(1)
      expect(patches[0]).toEqual({ customer: '新客户' })
      await expect(weight).toHaveValue('3')
      for (const [value, metal] of [['4', '54.00'], ['0', '0.00'], ['', '0.00']]) {
        await weight.fill(value)
        await expect(silver).toContainText(metal)
        await save.click()
        await expect(save).toBeDisabled()
        expect(patches.at(-1)?.castingWeight).toBe(value)
        await page.reload()
        await expect(weight).toHaveValue(value)
        await expect(save).toBeDisabled()
        await expect(silver).toContainText(metal)
      }
    } else {
      await expect(weight).toHaveAttribute('readonly', '')
      for (const value of ['0', '']) {
        currentWeight = value
        await page.reload()
        await expect(weight).toHaveValue(value)
        await expect(silver).toContainText('0.00')
      }
      expect(patches).toHaveLength(0)
    }
  })
}
