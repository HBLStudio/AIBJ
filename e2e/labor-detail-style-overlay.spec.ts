import { expect, test } from '@playwright/test'
import { calculateQuoteCost } from '../shared/quote-calculation'
import { selectFieldValue } from './fieldSelect'

test('changing an unsaved style does not reload and replace the detail draft', async ({ page }) => {
  await page.route('**/api/auth/me', (route) => route.fulfill({ json: { user: { unionId: 'e2e-quoter-union', name: '测试报价员', roles: [{ code: 'quoter', name: '报价员' }] } } }))
  await page.route('**/api/labor-fee-confirmations?*', (route) => route.fulfill({ json: { records: [], summary: { total: 0, byStatus: {} } } }))
  await page.route('**/api/labor-fee-confirmations/e2e-labor-001', (route) => route.fulfill({ json: {
    id: 'e2e-labor-local-001', feishuRecordId: 'e2e-labor-001', sku: 'E2E style overlay', quantity: '1', productionRequirements: '',
    supplierName: '测试供应商', laborType: '原始工费', laborStatus: '报价处理', contractStatus: '未下发',
    quoter: { unionId: 'e2e-quoter-union', name: '测试报价员' }, salesperson: { unionId: 'e2e-sales-union', name: '测试业务员' },
    follower: { unionId: 'e2e-follow-union', name: '测试跟单员' }, finalAmount: 0, syncStatus: 'synced', updatedAt: '2026-10-20T00:00:00.000Z',
    material: 'S925', style: '套链（链条+吊坠）', specification: '', castingWeight: '', silverPrice: '', semiFinishedWeight: '',
    qualityRequirement: '普通品质', laborFee: '0', supplierPlateFee: '0', orderType: '大货',
    productImages: [], packagingImages: [], logoImages: [], cadImages: [],
  } }))
  const rows = [{ id: 'e2e-stone-row', groupKey: '石头明细', sourceType: 'custom', auxiliaryInfo: '石头材质：锆石', unitPrice: '5', quantity: '2', subtotal: '', note: '', fieldValues: { unitPrice: '5', quantity: '2' } }]
  const calculation = calculateQuoteCost('S925', { 材质: 'S925', 款式: '套链（链条+吊坠）' }, rows)
  const detailRowReads: string[] = []
  await page.route('**/api/labor-fee-confirmations/e2e-labor-001/detail-rows**', async (route) => {
    detailRowReads.push(route.request().url())
    await route.fulfill({ json: { initialized: true, rows, calculation } })
  })
  await page.route('**/api/labor-fee-confirmations/e2e-labor-001/operation-records', (route) => route.fulfill({ json: { records: [] } }))
  await page.route('**/api/labor-fee-confirmations/e2e-labor-001/comments', (route) => route.fulfill({ json: { comments: [] } }))
  await page.route('**/api/silver-prices', (route) => route.fulfill({ json: { active: null, periods: [] } }))
  await page.route('**/api/workflow/next**', (route) => route.fulfill({ json: { recordId: null } }))

  await page.goto('/labor-fee/e2e-labor-001')
  const style = page.locator('#labor-product-info').getByRole('combobox', { name: '款式' })
  await expect(style).toHaveText('套链（链条+吊坠）')
  await expect(page.locator('[data-quote-cost-formula] [data-quote-cost-item="石头成本"]')).toContainText('10.00')
  await expect.poll(() => detailRowReads.length).toBeGreaterThan(0)
  await page.waitForTimeout(250)
  const initialReadCount = detailRowReads.length

  await selectFieldValue(style, '素链-项链')
  await expect(style).toHaveText('素链-项链')
  await page.waitForTimeout(250)
  expect(detailRowReads).toHaveLength(initialReadCount)
  await selectFieldValue(style, '套链（链条+吊坠）')
  await expect(style).toHaveText('套链（链条+吊坠）')
  await expect(page.locator('[data-quote-cost-formula] [data-quote-cost-item="石头成本"]')).toContainText('10.00')
  expect(detailRowReads).toHaveLength(initialReadCount)
})
