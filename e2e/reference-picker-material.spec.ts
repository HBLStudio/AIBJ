import { expect, test } from '@playwright/test'
import { listReferenceTable } from '../api/src/quote-reference'
import { calculateQuoteCost, isGoldMaterial, supportsSemiFinishedWeight } from '../shared/quote-calculation'
import { mockEmptyQuoteComments } from './mockComments'

const cases = [
  { material: '不锈钢', style: '素链-项链', group: '链条明细', expected: ['S925'] },
  { material: 'S925', style: '戒指', group: '配件明细', expected: ['S925'] },
  { material: '铜', style: '戒指', group: '配件明细', expected: ['铜'] },
  { material: '14K', style: '素链-项链', group: '链条明细', expected: ['10K', '18K'] },
  { material: '14K金', style: '素链-项链', group: '链条明细', expected: ['10K', '18K'] },
]

for (const item of cases) {
  test(`${item.material} ${item.style} ${item.group} keeps the mapped material candidates`, async ({ page }) => {
    const catalog = ['S925', '铜', '10K', '18K'].map((material, index) => ({
      business_id: `catalog-${index}`,
      payload: { fields: { 金属材质: [material], 链条名称: `测试${material}链条`, 配件SKU: `测试${material}配件`, 单位: 'm', '单位重量(g)': 1, '单位工费(CNY)': 2 } },
    }))
    const pool = { query: async (sql: string, params: unknown[]) => {
      const optionQuery = sql.includes('jsonb_each')
      const scope = params[optionQuery ? 2 : 1]
      const records = sql.includes('金属材质') && Array.isArray(scope)
        ? catalog.filter((row) => scope.includes(row.payload.fields.金属材质[0]))
        : catalog
      if (sql.includes('count(*)')) return { rows: [{ total: records.length }] }
      if (sql.includes('SELECT DISTINCT field.field_key')) return { rows: [{ field_key: '金属材质' }] }
      if (sql.includes('array_agg(DISTINCT option.value')) return { rows: [{ options: records.map((row) => row.payload.fields.金属材质[0]) }] }
      return { rows: records }
    } } as never
    const fields = { 材质: item.material, 款式: item.style, 银价: '13.5', 足金金价: '800' }
    const calculation = calculateQuoteCost(item.material, fields, [])
    const quote = {
      feishuRecordId: 'material-picker', localId: 'material-picker-local', item: '材质候选回归',
      material: item.material, style: item.style, customer: '测试客户', status: '报价审核', amount: '', image: null, images: [],
      submittedAt: '', description: '参考表材质过滤', salesperson: '测试业务员', salespersonUnionId: 'sales-union',
      recognitionResult: null, recognitionDetails: [], canEdit: true, calculation,
    }
    await mockEmptyQuoteComments(page)
    await page.route('**/api/auth/me', route => route.fulfill({ json: { user: { unionId: 'quoter-union', name: '测试报价员', roles: [{ code: 'quoter', name: '报价员' }] } } }))
    await page.route('**/api/quotes/events', route => route.fulfill({ contentType: 'text/event-stream', body: '' }))
    await page.route('**/api/workflow/next**', route => route.fulfill({ json: { recordId: null } }))
    await page.route('**/api/quotes/material-picker-local', route => route.fulfill({ json: quote }))
    await page.route('**/api/quotes/material-picker/operation-records**', route => route.fulfill({ json: { records: [] } }))
    await page.route('**/api/quotes/material-picker/detail-rows**', route => route.fulfill({ json: { initialized: true, rows: [], calculation } }))
    await page.route('**/api/quotes/material-picker/pricing-inputs**', route => route.fulfill({ json: {
      semiFinishedWeight: '0', silverPrice: '13.5', silverPriceSource: 'manual', goldPrice: '800', quoteQuantity: '1', links: [],
      activeSilverPrice: null, calculation, canEdit: true, canEditGoldPrice: true, canEditLinks: true, showLinks: true,
      showSemiFinishedWeight: supportsSemiFinishedWeight(item.material, item.style), showSilverPrice: item.material === 'S925',
      showGoldPrice: isGoldMaterial(item.material), canManageSilverPrice: false,
    } }))
    await page.route('**/api/quotes/material-picker/references/**', async route => {
      const params = new URL(route.request().url()).searchParams
      expect(params.get('previewMaterial')).toBe(item.material)
      const table = await listReferenceTable(pool, item.group, Number(params.get('page')), Number(params.get('pageSize')), params.get('previewMaterial'), params.get('search'), params.get('previewStyle'))
      await route.fulfill({ json: table })
    })

    await page.goto('/quotes/material-picker-local')
    const chip = isGoldMaterial(item.material) ? '链条' : '半成品工费'
    await page.locator(`[data-quote-cost-item="${chip}"]`).click()
    const editor = page.getByRole('dialog', { name: `${chip}明细`, exact: true })
    await expect(editor).toBeVisible()
    await editor.getByRole('button', { name: `从参考表添加${item.group}`, exact: true }).click()
    const picker = page.getByRole('dialog', { name: `添加${item.group}`, exact: true })
    await expect(picker).toBeVisible()
    await expect(picker.locator('tbody tr')).toHaveCount(item.expected.length)
    for (const material of ['S925', '铜', '10K', '18K']) {
      await expect(picker.getByRole('cell', { name: material, exact: true })).toHaveCount(item.expected.includes(material) ? 1 : 0)
    }
    await expect(picker).toContainText(`共 ${item.expected.length} 条`)
    if (item.material === '不锈钢') await page.screenshot({ path: test.info().outputPath('stainless-material-candidates.png') })
    if (item.material === 'S925') {
      await picker.getByRole('button', { name: '关闭参考表选择' }).click()
      await editor.getByRole('button', { name: '取消', exact: true }).click()
      await expect(page.getByLabel('半成品重量', { exact: true })).toBeVisible()
      await expect(page.locator('[data-quote-cost-item="半成品工费"]')).toBeVisible()
    }
  })
}
