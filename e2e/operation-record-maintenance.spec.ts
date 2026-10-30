import { expect, test } from '@playwright/test'
import { mapOperationRecord } from '../api/src/quote-operation-records'
import { calculateQuoteCost } from '../shared/quote-calculation'

const calculation = calculateQuoteCost('S925', { 材质: 'S925', 款式: '石位链-项链' }, [])
const records = [
  { action: 'quote.create', actor: '测试业务员', reason: null },
  { action: 'quote.submit_review', actor: '测试业务员', reason: null },
  { action: 'quote.pricing.save', actor: '测试报价员', reason: null },
  { action: 'labor.return', actor: '测试报价员', reason: '请补充供应商报价' },
  { action: 'ops.production_workspace.clear', actor: null, reason: 'user_confirmed_workbench_clear' },
].map((row, index) => mapOperationRecord({
  id: `audit-${index + 1}`,
  action: row.action,
  actor_name: row.actor,
  actor_union_id: row.actor ? 'test-actor-union' : null,
  before_value: null,
  after_value: { reason: row.reason },
  created_at: `2026-10-24T11:25:${37 + index}.518Z`,
}))

for (const scope of ['quotes', 'labor-fee-confirmations'] as const) {
  test(`${scope} shows historical clearing as system maintenance in summary and expanded history`, async ({ page }, testInfo) => {
    const writes: string[] = []
    const views: Array<string | null> = []
    await page.route('**/api/**', async route => {
      const request = route.request()
      const url = new URL(request.url())
      const path = url.pathname
      if (request.method() !== 'GET') {
        writes.push(`${request.method()} ${path}`)
        return route.fulfill({ status: 405, json: { error: 'test_read_only' } })
      }
      if (path === '/api/auth/me') return route.fulfill({ json: { user: {
        unionId: 'maintenance-test-user', name: '测试报价员', roles: [{ code: 'quoter', name: '报价员' }],
      } } })
      if (path.endsWith('/events')) return route.fulfill({ contentType: 'text/event-stream', body: '' })
      if (path === `/api/${scope}/maintenance-record`) return route.fulfill({ json: scope === 'quotes' ? {
        localId: 'maintenance-record', feishuRecordId: 'maintenance-record', item: '历史报价',
        material: 'S925', style: '石位链-项链', status: '审核通过', canEdit: false,
        customer: '测试客户', description: '', image: null, images: [], calculation,
      } : {
        id: 'maintenance-record', feishuRecordId: 'maintenance-record', sku: 'GSN2689-P',
        material: 'S925', style: '石位链-项链', laborType: '原始工费',
        laborStatus: '审核通过', contractStatus: '未下发',
        productImages: [], packagingImages: [], logoImages: [], cadImages: [],
      } })
      if (path.endsWith('/operation-records')) {
        const view = url.searchParams.get('view')
        views.push(view)
        return route.fulfill({ json: {
          records: view === 'summary' ? [...records.slice(0, 2), ...records.slice(-2)] : records,
          total: records.length, nextCursor: null,
        } })
      }
      if (path.endsWith('/pricing-inputs')) return route.fulfill({ json: {
        calculation, canEdit: false, canEditLinks: false, links: [],
        showLinks: true, showSilverPrice: true, silverPrice: '13', silverPriceSource: 'auto',
      } })
      if (path.endsWith('/detail-rows')) return route.fulfill({ json: { initialized: true, rows: [], calculation } })
      return route.fulfill({ json: { records: [], comments: [], active: null, periods: [] } })
    })
    await page.goto(scope === 'quotes' ? '/quotes/maintenance-record' : '/labor-fee/maintenance-record')
    const timeline = page.locator('section').filter({ has: page.getByRole('heading', { name: '操作记录', exact: true }) }).last()
    const maintenance = timeline.getByRole('listitem').filter({ hasText: '清理生产工作台' })
    await expect(maintenance).toBeVisible()
    await expect(maintenance.getByText('系统维护', { exact: true })).toBeVisible()
    await expect(maintenance.getByText('系统', { exact: true })).toBeVisible()
    await expect(maintenance).toContainText('历史生产单已从工作台清理，保留审计记录。')
    await expect(maintenance).toContainText('10-24 19:25:41')
    await expect(maintenance.getByLabel('第 5 次系统维护记录')).toBeVisible()
    await expect(maintenance.getByText('审批', { exact: true })).toHaveCount(0)
    await expect(maintenance.getByText('保存', { exact: true })).toHaveCount(0)
    await expect(timeline).not.toContainText('user_confirmed_workbench_clear')
    await expect(timeline.getByText('保存报价', { exact: true })).toHaveCount(0)
    await timeline.getByRole('button', { name: '查看更多操作记录', exact: true }).click()
    await expect(timeline.getByRole('listitem')).toHaveCount(5)
    await expect(maintenance.getByText('系统维护', { exact: true })).toBeVisible()
    await expect(timeline.getByText('创建', { exact: true })).toHaveCount(1)
    await expect(timeline.getByText('审批', { exact: true })).toHaveCount(2)
    await expect(timeline.getByText('保存', { exact: true })).toHaveCount(1)
    await expect(timeline).toContainText('保存报价计价信息')
    await expect(timeline).toContainText('请补充供应商报价')
    await expect(timeline).not.toContainText('user_confirmed_workbench_clear')
    expect([...new Set(views)]).toEqual(['summary', null])
    expect(views.at(-1)).toBe(null)
    expect(writes).toEqual([])
    await timeline.screenshot({ path: testInfo.outputPath('maintenance.png'), animations: 'disabled' })
  })
}
