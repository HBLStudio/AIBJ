import { expect, test } from '@playwright/test'
import { mockScopedQuoteOperations } from './quote-test-scope-fixture'
import { owner } from './test-record-scope-fixture'

test.setTimeout(60_000)

for (const scope of ['regular', 'test'] as const) {
  test(`${scope}: direct labor detail keeps its authorized range for synchronization and next`, async ({ page }, info) => {
    await mockScopedQuoteOperations(page, scope)
    const requests: URL[] = []
    const nextId = scope === 'test' ? 'GF202611130902' : 'GF202611130903'
    let synced = false
    await page.route('**/api/**', async route => {
      const url = new URL(route.request().url()), path = url.pathname
      const next = path.includes(nextId)
      if (path === '/api/workflow/next') {
        requests.push(url)
        return route.fulfill({ json: { recordId: nextId } })
      }
      if (!path.startsWith('/api/labor-fee-confirmations/')) return route.fallback()
      if (path.endsWith('/sync-candidates')) {
        requests.push(url)
        return route.fulfill({ json: { candidates: [{
          recordId: 'same-scope-labor', customer: '同范围工费', status: '报价处理', description: '同范围来源', updatedAt: '2026-11-13T01:00:00Z',
        }], page: 1, pageSize: 20, total: 1 } })
      }
      if (path.endsWith('/sync-preview')) {
        requests.push(url)
        return route.fulfill({ json: { castingWeight: '6.2', rows: [] } })
      }
      if (path.endsWith('/detail-rows')) {
        if (route.request().method() === 'PUT') synced = route.request().postDataJSON().syncSourceRecordId === 'same-scope-labor'
        return route.fulfill({ json: { initialized: true, rows: [] } })
      }
      if (path.endsWith('/actions')) return route.fulfill({ json: { status: '老板审核' } })
      if (/^\/api\/labor-fee-confirmations\/[^/]+$/.test(path)) return route.fulfill({ json: {
        recordScope: scope, id: next ? 'labor-next' : 'labor-current', businessId: next ? nextId : 'GF202611130901',
        productionQuoteId: 'pq-scope', productionRecordId: 'prod-scope', feishuRecordId: null, relatedQuoteId: null,
        sku: next ? 'NEXT-SCOPE-SKU' : 'CURRENT-SCOPE-SKU', quantity: '12', productionRequirements: next ? '下一条同范围生产要求' : '同范围生产要求',
        image: null, supplierName: '验收供应商', laborType: '原始工费', laborStatus: '报价处理', contractStatus: '未下发',
        salesperson: { unionId: owner, name: '本人' }, follower: null, quoter: { unionId: owner, name: '本人' }, purchaser: null,
        finalAmount: 0, syncStatus: 'synced', updatedAt: '2026-11-13T01:00:00Z',
        material: 'S925', style: '戒指', salesPrice: '0', customerPlateFee: '0', laborFee: '0', supplierPlateFee: '0',
        expectedWarehouseTime: null, orderType: '大货', followerNote: '', businessNote: '', quoteInfo: '',
        productImages: [], packagingImages: [], logoImages: [], cadImages: [], castingWeight: '2.8',
      } })
      return route.fulfill({ json: { records: [], comments: [], rows: [] } })
    })
    await page.goto('/labor-fee/11111111-1111-4111-8111-111111111111' + (scope === 'regular' ? '?scope=test' : ''))
    await page.getByRole('button', { name: '从其他报价同步', exact: true }).click()
    await page.getByRole('dialog', { name: '从其他工费同步' }).getByRole('button', { name: '选择same-scope-labor', exact: true }).click()
    await page.getByRole('button', { name: '保存', exact: true }).click()
    await expect.poll(() => synced).toBe(true)
    await page.getByRole('button', { name: '提交审核', exact: true }).click()
    await expect(page).toHaveURL(new RegExp('/labor-fee/' + nextId + (scope === 'test' ? '\\?scope=test' : '') + '$'))
    await expect(page.getByRole('textbox', { name: '生产要求', exact: true })).toHaveValue('下一条同范围生产要求')
    expect(requests.find(url => url.pathname === '/api/workflow/next')?.searchParams.get('scope')).toBe(scope === 'test' ? 'test' : null)
    await page.screenshot({ path: info.outputPath(`工费详情-${scope}.png`) })
    await page.getByRole('button', { name: '返回列表', exact: true }).click()
    await expect(page).toHaveURL(new RegExp('/labor-fee' + (scope === 'test' ? '\\?scope=test' : '') + '$'))
  })
}
