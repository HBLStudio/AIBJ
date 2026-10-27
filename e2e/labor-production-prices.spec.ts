import { expect, test } from '@playwright/test'
import { mapLaborDetail } from '../api/src/labor-workspace-map'
import type { LaborQueryRow } from '../api/src/labor-workspace-access'

for (const scenario of [
  { name: 'system production RMB prices', origin: 'local_production_order', price: '90', fee: '35' },
  { name: 'system production zero prices', origin: 'local_production_order', price: '0', fee: '0' },
  { name: 'original quotation prices', origin: 'feishu', price: '999', fee: '888' },
]) {
  test(`labor confirmation displays ${scenario.name}`, async ({ page }, testInfo) => {
    const detail = mapLaborDetail({
      id: 'labor-prices', production_quote_id: 'pq-prices', feishu_record_id: null, production_record_id: 'order-prices',
      supplier_name: '测试供应商', labor_type: '原始工费', labor_status: '报价处理', contract_status: '未下发',
      quoter_union_id: 'union-quoter', quoter_name: '测试报价员', purchaser_union_id: null, purchaser_name: null,
      final_amount: null, sync_status: 'synced', created_at: '2026-10-27', updated_at: '2026-10-27',
      production_source_origin: scenario.origin,
      production_order_payload: { salePrice: 12.5, saleCurrency: 'USD', salePriceRmb: scenario.price, customerVersionFee: scenario.fee },
      fields: { SKU: 'PRICE-TEST', 材质: '不锈钢', 款式: '戒指', 销售价格: '111', 业务报给客户的版费: '222' },
    } as LaborQueryRow, { payload: { fields: { 销售价格: '999', 业务报给客户的版费: '888' } }, final_amount: null })
    await page.context().route('**/api/**', async (route) => {
      const path = new URL(route.request().url()).pathname
      let body: unknown = {}
      if (path === '/api/auth/me') body = { user: { unionId: 'union-quoter', name: '测试报价员', roles: [{ code: 'quoter', name: '报价员' }] } }
      else if (path === '/api/labor-fee-confirmations/labor-prices') body = detail
      else if (path.endsWith('/detail-rows')) body = { initialized: true, rows: [] }
      else if (path.endsWith('/operation-records')) body = { records: [] }
      else if (path.endsWith('/comments')) body = { comments: [] }
      else if (path === '/api/silver-prices') body = { active: null, periods: [] }
      else if (path === '/api/workflow/next') body = { recordId: null }
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
    })
    await page.goto('/labor-fee/labor-prices')
    const confirmation = page.locator('section[aria-labelledby="labor-fee-confirmation-title"]')
    await expect(confirmation.locator('label').filter({ hasText: '销售价格' }).locator('div')).toHaveText(scenario.price)
    await expect(confirmation.locator('label').filter({ hasText: '业务报给客户的版费' }).locator('div')).toHaveText(scenario.fee)
    await expect(confirmation.locator('label span')).toHaveText(['销售价格', '业务报给客户的版费', '最终价格', '最终版费'])
    if (scenario.origin === 'local_production_order' && scenario.price !== '0') {
      await confirmation.scrollIntoViewIfNeeded()
      await page.screenshot({ path: testInfo.outputPath('labor-production-prices.png') })
    }
  })
}
