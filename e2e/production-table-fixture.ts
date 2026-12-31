import { expect, type Page } from '@playwright/test'
import { productionFields, type ProductionListResponse } from '../web/src/productionWorkspaceTypes'
import { PRODUCTION_ONBOARDING_VERSION, productionOnboardingStorageKey } from '../web/src/productionOnboardingModel'
import { revealProductionCell } from '../web/src/productionCellViewport'
import { mockInstalledWpsHelper } from './wps-helper-fixture'

export async function fixture(page: Page, role = 'sales', allColumns = false, createManual = false, visibleFields?: string[], onboarding: 'skip' | 'fresh' = 'skip', expandActions = true) {
  if (role === 'order_follower') await mockInstalledWpsHelper(page)
  const writes: Array<{ url: string; body: Record<string, unknown> }> = []
  const personalViews: Array<Record<string, unknown>> = []
  const publicColumnWrites: Array<Record<string, unknown>> = []
  let publicColumns: Record<string, unknown> | null = null
  let listReads = 0
  let failNext = 0
  let failList = false
  let release: (() => void) | undefined
  let delay: Promise<void> | undefined
  const records = Array.from({ length: 6 }, (_, index) => ({
    id: '8dbd52ce-798c-4a92-9cf8-44a57bdf11e' + index,
    rowHeight: 80,
    businessId: 'SC20261028000' + (index + 1), feishuRecordId: null,
    sku: 'GSE2554-' + (index + 1), businessSku: 'GSE2554-' + (index + 1), followerSku: null as string | null,
    image: null, mabangOrder: 'RS1RAC20261028-' + (index + 1),
    productionRequirements: ['按确认图纸制作，电镀浅金色，配套包装。', '耳夹成对制作，表面抛光，尺寸按已确认样品。', '定制戒指，注意镶嵌位置与内圈刻字。'][index % 3],
    orderType: '大货', urgency: index === 1 ? '正常交期' : '紧急',
    orderQuantity: '25', expectedQuantity: '100', style: '耳夹', material: 'S925',
    needsCadConfirmation: false, needsMold: false, laborFlow: index === 5 ? '是' : '否', customerVersionFee: '0',
    salePrice: { amount: 15, currency: 'CNY', exchangeRate: 1, rmb: 15 }, quoteDetails: '', remark: '',
    status: '待指派跟单员', createMethod: 'manual', createMethodLabel: '人工创建',
    cadResult: null, sampleResult: null, shipped: null, voided: false, complete: false,
    handler: { unionId: 'follower', name: '测试跟单员' } as { unionId: string; name: string } | null, salesperson: { unionId: 'sales', name: '测试业务员' },
    gramWeight: '1.2', castingWeight: '2.3', supplier: '', quoter: null as { unionId: string; name: string } | null, purchaser: null as { unionId: string; name: string } | null, followerRequirements: '按供应商确认要求制作', customerLogos: [], dxfFiles: [], packagingImages: [], cadImages: [],
    createdAt: '2026-10-28T01:00:00Z',
  }))
  const permissions: NonNullable<ProductionListResponse['permissions']> = { createManual, editSalesFields: role === 'sales' || role === 'design_dev', editFollowerFields: role === 'order_follower' || role === 'design_dev', canSeeSupplier: role !== 'sales', actions: role === 'design_dev' ? ['confirm_order', 'submit_cad', 'confirm_supplier'] : role === 'order_follower' ? ['confirm_supplier'] : role === 'workspace_reader' ? [] : ['confirm_order'] }
  records[4].salesperson = { unionId: 'other', name: '其他业务员' }
  records[5].status = '待确认供应商'
  records[5].followerSku = 'FOLLOW-6'
  records[5].sku = 'FOLLOW-6'
  records[5].supplier = '易发配件'
  const visible = visibleFields ?? (allColumns ? productionFields.map((field) => field.id) : ['sku', 'businessSku', 'followerSku', 'image', 'mabangOrder', 'productionRequirements', 'orderType', 'urgency', 'orderQuantity', 'style', 'material', 'expectedQuantity', 'needsCadConfirmation', 'needsMold', 'status', 'salePrice', 'saleCurrency', 'customerVersionFee', 'remark', 'quoteDetails', 'recordId'])
  const onboardingKey = productionOnboardingStorageKey(role === 'order_follower' ? 'follower' : 'sales')
  await page.addInitScript(({ order, hidden, onboarding, onboardingKey, onboardingVersion, expandActions, actionUser }) => {
    const actionKey = 'aibj.production-actions-expanded.v1:' + actionUser
    if (expandActions && localStorage.getItem(actionKey) === null) localStorage.setItem(actionKey, 'true')
    localStorage.setItem('aibj.production-table-columns.v2', JSON.stringify({ order, hidden }))
    if (onboarding === 'skip') localStorage.setItem(onboardingKey, JSON.stringify({ version: onboardingVersion, started: true, completed: true }))
  }, { order: productionFields.map((field) => field.id), hidden: productionFields.map((field) => field.id).filter((id) => !visible.includes(id)), onboarding, onboardingKey, onboardingVersion: PRODUCTION_ONBOARDING_VERSION, expandActions, actionUser: role === 'order_follower' ? 'follower' : 'sales' })
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url())
    if (url.pathname.startsWith('/api/users/') && url.pathname.endsWith('/avatar')) return route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>' })
    if (url.pathname === '/api/auth/me') return route.fulfill({ json: { user: {
      unionId: role === 'order_follower' ? 'follower' : 'sales', name: '交互预览用户', grayEnabled: true,
      roles: [{ code: role, name: role === 'order_follower' ? '跟单员' : ['production_reader', 'workspace_reader'].includes(role) ? '仅阅读' : '业务员' }],
      ...(role === 'production_reader' ? { permissions: [{ workspace: 'production', actionKey: 'workspace.access', effect: 'allow' }] } : {}),
      ...(role === 'workspace_reader' ? { workspaceScopes: { read: ['production'], edit: [] } } : {}),
    } } })
    // An empty 200 event stream repeatedly reconnects and refreshes the list.
    // No live events are required in these isolated table editing tests.
    if (url.pathname === '/api/quotes/events') return route.fulfill({ status: 204 })
    if (url.pathname === '/api/production-workspace/public-columns') {
      if (route.request().method() === 'PUT') { publicColumns = route.request().postDataJSON() as Record<string, unknown>; publicColumnWrites.push(publicColumns) }
      return route.fulfill({ json: { columns: publicColumns } })
    }
    if (url.pathname === '/api/production-workspace/personal-views' && route.request().method() === 'GET') return route.fulfill({ json: { views: personalViews, maxViews: 20 } })
    if (url.pathname === '/api/production-workspace/personal-views' && route.request().method() === 'POST') {
      const body = route.request().postDataJSON() as Record<string, unknown>
      const view = { id: String(body.id), name: String(body.name), state: body.state, sortOrder: personalViews.length, isDefault: false }
      personalViews.push(view)
      return route.fulfill({ status: 201, json: { view } })
    }
    if (url.pathname === '/api/production-workspace/personal-views/import' && route.request().method() === 'POST') {
      const body = route.request().postDataJSON() as { views?: Array<Record<string, unknown>> }
      personalViews.push(...(body.views ?? []))
      return route.fulfill({ json: { views: personalViews } })
    }
    if (url.pathname === '/api/production-workspace/personal-views/order' && route.request().method() === 'PUT') {
      const body = route.request().postDataJSON() as { ids: string[] }
      body.ids.forEach((id, index) => { const view = personalViews.find((item) => item.id === id); if (view) view.sortOrder = index })
      personalViews.sort((a, b) => Number(a.sortOrder) - Number(b.sortOrder))
      return route.fulfill({ json: { views: personalViews } })
    }
    if (url.pathname.startsWith('/api/production-workspace/personal-views/') && route.request().method() === 'PATCH') {
      const id = url.pathname.split('/').at(-1)!
      const view = personalViews.find((item) => item.id === id)
      if (!view) return route.fulfill({ status: 404, json: { error: 'not_found' } })
      const body = route.request().postDataJSON() as Record<string, unknown>
      if (body.isDefault === true) personalViews.forEach((item) => { item.isDefault = false })
      Object.assign(view, body)
      return route.fulfill({ json: { view } })
    }
    if (url.pathname.startsWith('/api/production-workspace/personal-views/') && route.request().method() === 'DELETE') {
      const id = url.pathname.split('/').at(-1)!
      const index = personalViews.findIndex((item) => item.id === id)
      if (index < 0) return route.fulfill({ status: 404, json: { error: 'not_found' } })
      personalViews.splice(index, 1)
      personalViews.forEach((item, order) => { item.sortOrder = order })
      return route.fulfill({ json: { views: personalViews } })
    }
    if (url.pathname === '/api/production-workspace' && route.request().method() === 'GET') {
      listReads++
      if (failList) return route.fulfill({ status: 503, json: { error: 'service_unavailable' } })
      return route.fulfill({ json: {
        view: 'all', page: 1, pageSize: 10, total: records.length,
        permissions,
        summary: { all: 6, todo: 6, assign: 5, cad_submit: 0, cad: 0, supplier: 1, sample: 0, follow: 0, done: 0, void: 0 }, records,
      } })
    }
    if (url.pathname === '/api/production-orders/handlers') return route.fulfill({ json: { users: [...(role === 'design_dev' ? [{ unionId: 'sales', name: '设计本人', avatarUrl: '/test-avatar.svg' }] : []), { unionId: 'follower', name: '测试跟单员', avatarUrl: '/test-avatar.svg' }, { unionId: 'follower-new', name: '新跟单员', avatarUrl: '/test-avatar.svg' }] } })
    if (url.pathname === '/api/production-workspace/quoters') return route.fulfill({ json: { users: [{ unionId: 'quoter-new', name: '新报价员', avatarUrl: '/test-avatar.svg' }] } })
    if (url.pathname === '/api/production-workspace/suppliers') return route.fulfill({ json: { suppliers: [{ name: '测试供应商', purchaserUnionId: 'purchaser-new', purchaserName: '新采购员' }] } })
    const detailRecord = records.find((record) => url.pathname === '/api/production-workspace/' + record.id)
    if (route.request().method() === 'GET' && detailRecord) return route.fulfill({ json: { ...detailRecord, canEditSalesFields: role === 'sales', canEditFollowerFields: role === 'order_follower', actions: [], payload: { needsCadConfirmation: false, skipLaborConfirmation: detailRecord.laborFlow === '否' }, productImages: [], sampleImages: [] } })
    if (route.request().method() === 'PATCH') {
      const body = route.request().postDataJSON() as Record<string, unknown>
      writes.push({ url: url.pathname, body })
      if (delay) await delay
      if (failNext) { const status = failNext; failNext = 0; return route.fulfill({ status, json: { error: status === 401 ? 'unauthenticated' : status === 409 ? 'production_order_sales_fields_locked' : 'service_unavailable' } }) }
      const target = records.find((record) => url.pathname.includes(record.id))!
      for (const [key, value] of Object.entries(body)) {
        if (key === 'inline') continue
        if (key === 'sku') { target.businessSku = String(value); if (!target.followerSku) target.sku = String(value) }
        else if (key === 'followerSku') { target.followerSku = String(value); target.sku = String(value) || target.businessSku }
        else if (key === 'orderQuantity') target.orderQuantity = String(value)
        else Object.assign(target, { [key]: value })
      }
      if (typeof body.needLaborConfirmation === 'boolean') target.laborFlow = body.needLaborConfirmation ? '是' : '否'
      if ('handlerId' in body) target.handler = body.handlerId === null ? null : { unionId: String(body.handlerId), name: body.handlerId === 'sales' ? '设计本人' : body.handlerId === 'follower' ? '测试跟单员' : '新跟单员' }
      if ('quoterUnionId' in body) target.quoter = body.quoterUnionId === null ? null : { unionId: String(body.quoterUnionId), name: '新报价员' }
      if (body.supplier) target.purchaser = { unionId: 'purchaser-new', name: '新采购员' }
      if (target.orderType === '样品') target.needsMold = false
      return route.fulfill({ json: url.pathname.endsWith('/row-height') ? { rowHeight: target.rowHeight } : { ok: true, saved: true } })
    }
    return route.fulfill({ json: { users: [], records: [], comments: [], notifications: [], unreadCount: 0 } })
  })
  await page.goto('/production-orders')
  await expect(page.locator('tbody tr')).toHaveCount(6, { timeout: 60_000 })
  return { records, permissions, writes, publicColumnWrites, publicColumns: () => publicColumns, reads: () => listReads, fail: (status = 503) => { failNext = status }, failRefresh: () => { failList = true }, hold: () => { delay = new Promise<void>((done) => { release = done }) }, release: () => { release?.(); delay = undefined } }
}

export const cell = (page: Page, field: string, row = 0) => page.locator('.production-workspace-table tbody tr').nth(row).locator('[data-production-field="' + field + '"]')
export const productionRowButton = (page: Page, record: { id: string }, name: string) => page
  .locator('[data-production-record="' + record.id + '"] [data-production-actions]')
  .getByRole('button', { name, exact: true })
export async function visibleCell(page: Page, field: string, row = 0) {
  const target = cell(page, field, row)
  await target.evaluate(revealProductionCell)
  return target
}

export async function edit(page: Page, field: string, row = 0) {
  const target = await visibleCell(page, field, row)
  if (field === 'handler' || field === 'quoter') await target.click({ position: { x: 3, y: 3 } })
  const trigger = target.getByRole('button', { name: /^编辑 / })
  if (await trigger.isVisible()) await trigger.click()
  else await target.dblclick({ position: { x: 3, y: 3 } })
  return target.locator('input, textarea, select, [role=combobox]')
}


export async function saveChanges(page: Page) {
  const save = page.getByRole('button', { name: /^保存/ })
  await save.click()
  await expect(page.getByRole('button', { name: '保存中…', exact: true })).toHaveCount(0)
}

export async function collapseComments(page: Page) {
  await expect(page.getByRole('button', { name: /^(收起|展开)评论区$/ })).toBeVisible({ timeout: 20000 })
  const collapse = page.getByRole('button', { name: '收起评论区', exact: true })
  if (await collapse.isVisible()) await collapse.click()
}
