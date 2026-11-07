import { expect, test } from '@playwright/test'
import { mapLaborDetail } from '../api/src/labor-workspace-map'
import type { LaborQueryRow } from '../api/src/labor-workspace-access'

test('labor comments show the production business note once and respect clearing it', async ({ page }) => {
  const row = {
    id: 'labor-note-test', production_quote_id: 'pq-note-test', feishu_record_id: 'labor-note-test',
    fields: { SKU: 'NOTE-TEST', 业务备注: '旧工费快照', 跟单备注: '工费跟单说明', 材质: 'S925' },
    production_order_payload: { remark: '统一的生产业务说明' },
    labor_status: '报价处理', labor_type: '原始工费', contract_status: '未下发',
    supplier_name: '测试供应商', quoter_union_id: 'note-quoter', quoter_name: '测试报价员',
    sync_status: 'synced', updated_at: '2026-11-07T00:00:00.000Z', created_at: '2026-11-07T00:00:00.000Z',
  } as LaborQueryRow
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.addInitScript(() => {
    window.EventSource = class extends EventTarget { close() {} } as unknown as typeof EventSource
  })
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname
    if (route.request().method() !== 'GET') throw new Error('Unexpected mutation: ' + path)
    if (path === '/api/auth/me') return route.fulfill({ json: { user: {
      unionId: 'note-quoter', name: '测试报价员', roles: [{ code: 'quoter', name: '报价员' }],
    } } })
    if (path === '/api/labor-fee-confirmations/labor-note-test') return route.fulfill({ json: mapLaborDetail(row) })
    if (path.endsWith('/detail-rows')) return route.fulfill({ json: { initialized: true, rows: [] } })
    if (path.endsWith('/comments')) return route.fulfill({ json: { comments: [{
      id: 'supplier-note', authorUnionId: 'note-quoter', authorName: '测试报价员', body: '共用供应商说明',
      commentType: 'supplier_note', source: 'labor', sourceKey: 'excel_supplier_note',
      createdAt: '2026-11-07T00:00:00.000Z', attachments: [], mentions: [],
    }] } })
    if (path === '/api/silver-prices') return route.fulfill({ json: { active: null, periods: [] } })
    return route.fulfill({ json: { records: [], comments: [], users: [], labels: {}, notifications: [], unreadCount: 0, recordId: null } })
  })
  await page.goto('/labor-fee/labor-note-test')
  const banner = page.getByRole('region', { name: '生产单业务备注', exact: true })
  await expect(banner).toHaveCount(1)
  await expect(banner).toContainText('统一的生产业务说明')
  await expect(page.getByText('旧工费快照', { exact: true })).toHaveCount(0)
  await expect(page.getByText('共用供应商说明', { exact: true })).toBeVisible()
  await expect(page.getByText('供应商备注', { exact: true })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('production-business-note.png'), fullPage: true })
  row.production_order_payload = { remark: '' }
  await page.reload()
  await expect(page.getByRole('heading', { name: '产品信息', exact: true })).toBeVisible()
  await expect(page.getByText('共用供应商说明', { exact: true })).toBeVisible()
  await expect(banner).toHaveCount(0)
  await expect(page.getByText('旧工费快照', { exact: true })).toHaveCount(0)
  expect(errors).toEqual([])
})
