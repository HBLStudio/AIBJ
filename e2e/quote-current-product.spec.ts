import { expect, test } from '@playwright/test'
import { calculateQuoteCost } from '../shared/quote-calculation'
import { ensureCastingFeeRow, type QuoteDetailRow } from '../api/src/quote-detail-rows'

test('latest product fields survive saving and reload while recognition stays at its first version', async ({ page }) => {
  let castingWeight = '23.5'
  let specification = '链长：8inch'
  let pricingWeightMismatch: { current: number; priced: number } | null = null
  const recognitionResult = '{"倒模重量":"20","规格":"链长：7inch","品质要求":"普通品质"}'
  const fields = () => ({ 材质: 'S925', 款式: '耳夹', 银价: '16', 倒模重量: castingWeight, 规格: specification, 识别结果: recognitionResult })
  let rows: QuoteDetailRow[] = ensureCastingFeeRow([], fields(), 'S925', '耳夹')
  const calculation = () => calculateQuoteCost('S925', fields(), rows)
  const writes: string[] = []
  await page.route('**/api/**', async route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (path === '/api/auth/me') return route.fulfill({ json: { user: { unionId: 'test-current-user', name: '测试报价员', roles: [{ code: 'quoter', name: '报价员' }] } } })
    if (path.endsWith('/events')) return route.fulfill({ contentType: 'text/event-stream', body: '' })
    if (path === '/api/quotes/current-product') {
      if (request.method() === 'PATCH') {
        const body = request.postDataJSON()
        if (body.castingWeight !== undefined) castingWeight = body.castingWeight
        if (body.specification !== undefined) specification = body.specification
        rows = ensureCastingFeeRow(rows, fields(), 'S925', '耳夹')
        writes.push(castingWeight)
      }
      return route.fulfill({ json: {
        localId: 'current-product', feishuRecordId: 'current-product', item: '版本测试耳夹', description: '验证最新版本',
        material: 'S925', style: '耳夹', status: '报价审核', canEdit: true, image: null, images: [], customer: '测试客户',
        castingWeight, specification, qualityRequirement: '高品质', recognitionResult, recognitionDetails: [], pricingWeightMismatch, calculation: calculation(),
      } })
    }
    if (path.endsWith('/detail-rows')) {
      if (request.method() === 'PUT') rows = request.postDataJSON().rows
      return route.fulfill({ json: { initialized: true, rows, calculation: calculation() } })
    }
    if (path.endsWith('/pricing-inputs')) return route.fulfill({ json: {
      calculation: calculation(), canEdit: true, canEditLinks: false, links: [], showLinks: false,
      showSemiFinishedWeight: true, showSilverPrice: true, showGoldPrice: false, semiFinishedWeight: '0',
      silverPrice: '16', silverPriceSource: 'manual', goldPrice: '', quoteQuantity: '1', activeSilverPrice: null,
    } })
    return route.fulfill({ json: { records: [], comments: [], periods: [], active: null } })
  })
  await page.goto('/quotes/current-product')
  await expect(page.getByLabel('倒模重量', { exact: true })).toHaveValue('23.5')
  await expect(page.getByLabel('规格', { exact: true })).toHaveValue('链长：8inch')
  await expect(page.getByRole('button', { name: '保存', exact: true })).toBeDisabled()
  for (const value of ['25', '0', '']) {
    await page.getByLabel('倒模重量', { exact: true }).fill(value)
    await page.getByRole('button', { name: '保存', exact: true }).click()
    await expect.poll(() => writes.at(-1)).toBe(value)
    await expect(page.getByRole('button', { name: '保存', exact: true })).toBeDisabled()
    await page.reload()
    await expect(page.getByLabel('倒模重量', { exact: true })).toHaveValue(value)
    await expect(page.getByLabel('规格', { exact: true })).toHaveValue('链长：8inch')
  }
  expect(writes).toEqual(['25', '0', ''])
  pricingWeightMismatch = { current: 23.5, priced: 20 }
  castingWeight = '23.5'
  await page.reload()
  await expect(page.getByRole('status').filter({ hasText: '上次保存的计价使用 20g' })).toBeVisible()
  await expect(page.getByLabel('倒模重量', { exact: true })).toHaveValue('23.5')
  expect(writes).toEqual(['25', '0', ''])
})
