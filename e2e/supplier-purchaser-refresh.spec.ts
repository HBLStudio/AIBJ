import { expect, test } from '@playwright/test'

const purchaser = (name: string) => ({ unionId: `on_roster_${name}`, name })
const production = {
  id: 'po-roster-1', feishuRecordId: null, sku: 'ROSTER-1', image: null,
  productionRequirements: '花名册同步验证', createMethod: 'manual', createMethodLabel: '人工创建',
  orderType: '样品', status: '待合同下单', cadResult: null, sampleResult: null,
  shipped: null, voided: false, complete: false, actions: [],
  canEditSalesFields: true, canEditFollowerFields: false, canSeeSupplier: true,
  handler: { unionId: 'on_follow', name: '跟单员' },
  salesperson: { unionId: 'on_sales', name: '业务员' },
  createdAt: '2026-10-22T00:00:00.000Z', cadConfirmedAt: null,
  sampleConfirmedAt: null, sampleReturnedAt: null, remakeResult: null, voidStatus: null,
  urgency: '正常交期', remark: null, quoteDetails: null, syncStatus: 'synced',
  cadImages: [], sampleImages: [],
}
const contract = {
  id: 'contract-roster-1', productionQuoteId: 'pq-roster-1', feishuRecordId: 'rec-roster-1',
  productionRecordId: 'prod-roster-1', sku: 'ROSTER-1', relatedQuoteId: null,
  quantity: '15', productionRequirements: '花名册同步验证', image: null, supplierName: '测试',
  laborType: '原始工费', laborStatus: '审核通过', contractStatus: '已下发',
  quoter: { unionId: 'on_quoter', name: '报价员' }, salesperson: null, follower: null,
  finalAmount: 1280, finalPrice: '80', finalPlateFee: '80', syncStatus: 'synced',
  updatedAt: '2026-10-22T00:00:00.000Z', salesPrice: '3200', customerPlateFee: '80',
  qualityRequirement: '普通品质', laborFee: '1280', supplierPlateFee: '50',
  expectedWarehouseTime: null, orderType: '大货', followerNote: null, businessNote: null,
  quoteInfo: '', material: 'S925', style: '戒指', specification: '', silverPrice: '',
  semiFinishedWeight: '', castingWeight: '', productImages: [], packagingImages: [],
  logoImages: [], cadImages: [],
}

for (const workspace of ['production', 'contract'] as const) {
  for (const detail of [false, true]) {
    test(`${workspace} ${detail ? 'detail' : 'list'} refreshes on roster assignment and clearing`, async ({ page }) => {
      await page.addInitScript(() => {
        const sources = new Set<EventTarget>()
        class MockEventSource extends EventTarget {
          constructor(readonly url: string) {
            super()
            sources.add(this)
            queueMicrotask(() => this.dispatchEvent(new Event('open')))
          }
          close() { sources.delete(this) }
        }
        window.EventSource = MockEventSource as unknown as typeof EventSource
        Object.assign(window, {
          dispatchRosterChange: () => {
            for (const source of sources) source.dispatchEvent(new MessageEvent('supplier_roster.updated', { data: '{}' }))
          },
        })
      })
      await page.route('**/api/auth/me', (route) => route.fulfill({ json: {
        user: { unionId: 'on_admin', name: '管理员', enName: null, email: null, avatarUrl: null,
          roles: [{ code: 'super_admin', name: '超级管理员' }] },
      } }))
      let buyer: ReturnType<typeof purchaser> | null = purchaser('甲采购员')
      let requests = 0
      const endpoint = workspace === 'production' ? '/api/production-workspace' : '/api/supplier-contracts'
      const id = workspace === 'production' ? production.id : contract.feishuRecordId
      await page.route(new RegExp(`${endpoint}(?:/|\\?|$)`), (route) => {
        const path = new URL(route.request().url()).pathname
        if (path.endsWith('/comments')) return route.fulfill({ json: { comments: [] } })
        if (path.endsWith('/operation-records')) return route.fulfill({ json: { records: [] } })
        if (path.endsWith('/detail-rows')) return route.fulfill({ json: { initialized: true, rows: [] } })
        if (path !== endpoint && path !== `${endpoint}/${id}`) return route.fallback()
        requests++
        const record = workspace === 'production'
          ? { ...production, purchaser: buyer, payload: { supplier: '测试', purchaserUnionId: buyer?.unionId ?? null } }
          : { ...contract, purchaser: buyer }
        return route.fulfill({ json: detail ? record : {
          records: [record], total: 1, page: 1, pageSize: 10, view: 'all',
          summary: workspace === 'production'
            ? { all: 1, cad_submit: 0, cad: 0, supplier: 0, sample: 0, follow: 0, done: 0, void: 0 }
            : { total: 1, byStatus: { 已下发: 1 } },
        } })
      })
      const path = workspace === 'production' ? '/production-orders' : '/supplier-contracts'
      await page.goto(detail ? `${path}/${id}` : path)
      if (workspace === 'production' && detail) {
        await expect(page.getByRole('textbox', { name: '业务 SKU', exact: true })).toHaveValue('ROSTER-1')
        await page.getByRole('textbox', { name: '业务 SKU', exact: true }).fill('保留未保存的草稿')
      } else {
        await expect(page.getByText('ROSTER-1', { exact: true }).first()).toBeVisible()
      }
      if (workspace === 'contract') await expect(page.getByText('甲采购员', { exact: true })).toHaveCount(1)
      for (const next of [purchaser('乙采购员'), null]) {
        const before = requests
        buyer = next
        await page.evaluate(() => (window as unknown as { dispatchRosterChange: () => void }).dispatchRosterChange())
        await expect.poll(() => requests).toBeGreaterThan(before)
        if (workspace === 'contract') {
          await expect(page.getByText('甲采购员', { exact: true })).toHaveCount(0)
          if (next) await expect(page.getByText(next.name, { exact: true })).toHaveCount(1)
          else {
            await expect(page.getByText('乙采购员', { exact: true })).toHaveCount(0)
            await expect(page.getByText('未分配', { exact: true }).first()).toBeAttached()
          }
        } else if (detail) {
          await expect(page.getByRole('textbox', { name: '业务 SKU', exact: true })).toHaveValue('保留未保存的草稿')
        }
      }
      await expect(page).toHaveURL(new RegExp(`${detail ? `${path}/${id}` : path}$`))
    })
  }
}
