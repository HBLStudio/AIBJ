import { expect, test } from '@playwright/test'
import { calculateQuoteCost } from '../shared/quote-calculation'
import { mapLaborDetail } from '../api/src/labor-workspace-map'
import type { LaborQueryRow } from '../api/src/labor-workspace-access'

test('saved labor weight overrides linked quote after reload, including zero and clearing', async ({ page }, testInfo) => {
  let weight = '3'
  const writes: string[] = []
  const related = { payload: { fields: { 材质: 'S925', 款式: '吊坠', 倒模重量: '3', 识别结果: '{"倒模重量":"2"}' } }, final_amount: null }
  const fields = () => ({ 材质: 'S925', 款式: '吊坠', 银价: '16', 倒模重量: weight })
  const rows = [{ id: 'other', groupKey: '其他费', sourceType: 'custom' as const, unitPrice: '1', quantity: '1', subtotal: '1', auxiliaryInfo: '', note: '' }]
  const row = (): LaborQueryRow => ({
    id: 'test-weight', production_quote_id: 'test-pq', feishu_record_id: 'recWeight', production_record_id: null,
    labor_type: '原始工费', labor_status: '报价处理', contract_status: '未下发', supplier_name: '测试供应商',
    quoter_union_id: 'e2e-quoter', quoter_name: '测试报价员', purchaser_union_id: null, purchaser_name: null,
    final_amount: 0, sync_status: 'synced', updated_at: '2026-11-05T00:00:00Z', created_at: '2026-11-05T00:00:00Z', fields: fields(),
  })
  await page.route('**/api/**', async route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (path === '/api/auth/me') return route.fulfill({ json: { user: { unionId: 'e2e-quoter', name: '测试报价员', roles: [{ code: 'quoter', name: '报价员' }] } } })
    if (path.endsWith('/events')) return route.fulfill({ contentType: 'text/event-stream', body: '' })
    if (path === '/api/labor-fee-confirmations/recWeight') {
      if (request.method() === 'PUT') {
        const saved = request.postDataJSON().fields
        if (Object.hasOwn(saved, '倒模重量')) { weight = saved.倒模重量; writes.push(weight) }
        return route.fulfill({ json: { ok: true } })
      }
      return route.fulfill({ json: mapLaborDetail(row(), related) })
    }
    if (path.endsWith('/detail-rows')) return route.fulfill({ json: { initialized: true, rows, calculation: calculateQuoteCost('S925', fields(), rows) } })
    return route.fulfill({ json: { records: [], comments: [], periods: [], active: null, recordId: null } })
  })
  await page.goto('/labor-fee/recWeight')
  const input = page.getByLabel('倒模重量', { exact: true })
  const silverValue = page.locator('[data-quote-cost-formula] [data-quote-cost-item="银值"]')
  await expect(input).toHaveValue('3')
  await expect(silverValue).toContainText('48.00')
  for (const value of ['5', '0', '5', '']) {
    await input.fill(value)
    await expect(silverValue).toContainText(value === '5' ? '80.00' : '0.00')
    const put = page.waitForResponse(response => response.request().method() === 'PUT' && new URL(response.url()).pathname === '/api/labor-fee-confirmations/recWeight')
    await page.getByRole('button', { name: '保存', exact: true }).click()
    expect((await put).ok()).toBeTruthy()
    await expect(page.getByRole('status').filter({ hasText: '保存工费已完成' }).last()).toBeVisible()
    await page.reload()
    await expect(input).toHaveValue(value)
    await expect(silverValue).toContainText(value === '5' ? '80.00' : '0.00')
  }
  expect(writes).toEqual(['5', '0', '5', ''])
  expect(related.payload.fields.倒模重量).toBe('3')
  await input.scrollIntoViewIfNeeded()
  await page.screenshot({ path: testInfo.outputPath('labor-weight-cleared.png'), fullPage: true })
})
