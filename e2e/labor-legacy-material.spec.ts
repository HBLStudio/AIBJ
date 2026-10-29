import { expect, test } from '@playwright/test'
import type { LaborQueryRow } from '../api/src/labor-workspace-access'
import { mapLaborDetail } from '../api/src/labor-workspace-map'
import { listReferenceTable } from '../api/src/quote-reference'
import { calculateQuoteCost } from '../shared/quote-calculation'

for (const material of ['S925银', '不锈钢304', '304不锈钢', 'SUS304不锈钢']) {
test(material + ' necklace set selects only the mapped silver chains and accessories', async ({ page }) => {
  const canonical = material === 'S925银' ? 'S925' : '不锈钢'
  const fields = { 材质: material, 款式: '套链（链条+吊坠）', 倒模重量: '2.5', 银价: '14', 下单数量: '30' }
  const detail = mapLaborDetail({
    id: 'legacy-silver-local', production_quote_id: 'legacy-silver-quote', feishu_record_id: 'legacy-silver',
    production_record_id: null, supplier_name: '测试供应商', labor_type: '更新工费', labor_status: '报价处理',
    contract_status: '未下发', quoter_union_id: 'quoter-union', quoter_name: '测试报价员',
    purchaser_union_id: null, purchaser_name: null, final_amount: 0, final_price: null, final_plate_fee: null,
    sync_status: 'synced', updated_at: '2026-10-29T00:00:00.000Z', fields,
  } as LaborQueryRow)
  const calculation = calculateQuoteCost(detail.material!, { ...fields, 材质: detail.material }, [])
  const catalog = ['S925', '铜', '14K'].map((material, index) => ({
    business_id: 'catalog-' + index,
    payload: { fields: { 金属材质: [material], 链条名称: material + '测试链条', 配件SKU: material + '测试配件', 单位: 'cm', '单位重量(g)': 0.1, '单位工费(CNY)': 2 } },
  }))
  const pool = { query: async (sql: string, params: unknown[]) => {
    const scope = params[sql.includes('jsonb_each') ? 2 : 1]
    expect(scope).toEqual(['S925'])
    const records = catalog.filter(row => (scope as string[]).includes(row.payload.fields.金属材质[0]))
    if (sql.includes('count(*)')) return { rows: [{ total: records.length }] }
    if (sql.includes('SELECT DISTINCT field.field_key')) return { rows: [{ field_key: '金属材质' }] }
    if (sql.includes('array_agg(DISTINCT option.value')) return { rows: [{ options: ['S925'] }] }
    return { rows: records }
  } } as never

  await page.route('**/api/auth/me', route => route.fulfill({ json: { user: { unionId: 'quoter-union', name: '测试报价员', roles: [{ code: 'quoter', name: '报价员' }] } } }))
  await page.route('**/api/labor-fee-confirmations?*', route => route.fulfill({ json: { records: [], summary: { total: 0, byStatus: {} } } }))
  await page.route('**/api/labor-fee-confirmations/legacy-silver', route => route.fulfill({ json: detail }))
  await page.route('**/api/labor-fee-confirmations/legacy-silver/detail-rows**', route => route.fulfill({ json: { initialized: true, rows: [], calculation } }))
  await page.route('**/api/labor-fee-confirmations/legacy-silver/operation-records**', route => route.fulfill({ json: { records: [] } }))
  await page.route('**/api/labor-fee-confirmations/legacy-silver/comments**', route => route.fulfill({ json: { comments: [] } }))
  await page.route('**/api/silver-prices', route => route.fulfill({ json: { active: null, periods: [] } }))
  await page.route('**/api/workflow/next**', route => route.fulfill({ json: { recordId: null } }))
  await page.route('**/api/labor-fee-confirmations/legacy-silver/references/**', async route => {
    const url = new URL(route.request().url())
    const group = decodeURIComponent(url.pathname.split('/').at(-1)!)
    expect(url.searchParams.get('previewMaterial')).toBe(canonical)
    expect(url.searchParams.get('previewStyle')).toBe(fields.款式)
    const table = await listReferenceTable(pool, group, 1, 50, url.searchParams.get('previewMaterial'), undefined, url.searchParams.get('previewStyle'))
    await route.fulfill({ json: table })
  })

  await page.goto('/labor-fee/legacy-silver')
  await expect(page.locator('#labor-product-info').getByRole('combobox', { name: '材质', exact: true })).toHaveText(canonical)
  const castingWeight = page.getByRole('textbox', { name: '倒模重量', exact: true })
  if (canonical === 'S925') await expect(castingWeight).toHaveValue('2.5')
  else await expect(castingWeight).toHaveCount(0)
  await page.locator('[data-quote-cost-formula] [data-quote-cost-item="半成品工费"]').click()
  const editor = page.getByRole('dialog', { name: '半成品工费明细', exact: true })
  await expect(editor).toBeVisible()
  for (const group of ['链条明细', '配件明细']) {
    await editor.getByRole('button', { name: '从参考表添加' + group, exact: true }).click()
    const picker = page.getByRole('dialog', { name: '添加' + group, exact: true })
    await expect(picker.locator('tbody tr')).toHaveCount(1)
    await expect(picker.getByRole('cell', { name: 'S925', exact: true })).toHaveCount(1)
    await expect(picker.getByRole('cell', { name: '铜', exact: true })).toHaveCount(0)
    await expect(picker.getByRole('cell', { name: '14K', exact: true })).toHaveCount(0)
    await expect(picker).toContainText('共 1 条')
    await picker.locator('tbody input[type="checkbox"]').check()
    await picker.getByRole('button', { name: '添加已选参考记录', exact: true }).click()
    await expect(picker).toHaveCount(0)
    await expect(editor).toContainText(group === '链条明细' ? 'S925测试链条' : 'S925测试配件')
  }
  await editor.getByRole('button', { name: '取消', exact: true }).click()
  if (canonical === 'S925') await expect(castingWeight).toHaveValue('2.5')
  else await expect(castingWeight).toHaveCount(0)
})
}
