import { expect, test, type Page } from '@playwright/test'

async function fixture(page: Page, authorized = true) {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.addInitScript(() => Object.defineProperty(navigator, 'userAgent', { configurable: true, value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile' }))
  const writes: unknown[] = []
  const detail = {
    id: 'mold-confirm', businessId: 'SC-MOLD-TEST', feishuRecordId: null, sku: 'MOLD-TEST', image: null,
    createMethod: 'manual', orderType: '大货', status: '待确认模具影像', urgency: null,
    productionRequirements: '核对版种后继续生产', remark: null, quoteDetails: null,
    cadResult: null, sampleResult: null, remakeResult: null, shipped: null, voidStatus: null,
    cadConfirmedAt: null, sampleConfirmedAt: null, sampleReturnedAt: null, voided: false, complete: false,
    handler: { unionId: 'mold-follower', name: '本单跟单' }, salesperson: { unionId: 'mold-sales', name: '本单业务' },
    syncStatus: 'local_only', payload: { needsMold: true, needsCadConfirmation: false },
    actions: authorized ? ['confirm_mold', 'void'] : [], canEditSalesFields: false, canEditFollowerFields: false,
    productImages: [], cadImages: [], sampleImages: [],
    moldImages: [{ fileToken: 'mold-photo', name: '版种照片.png', contentType: 'image/png', url: '/mock-mold.png' }],
    workflowEvents: [{ action: 'production_order.submit_mold_photos', actorName: '提交版种的跟单', actorUnionId: 'mold-follower', actorAvatarUrl: null, createdAt: '2026-11-10T01:00:00Z', afterStatus: '待确认模具影像' }],
  }
  let fail = false
  await page.route('**/mock-mold.png', (route) => route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="96"><rect width="120" height="96" fill="#edf6f3"/><circle cx="60" cy="48" r="29" fill="none" stroke="#b69c50" stroke-width="9"/></svg>' }))
  await page.route('**/api/**', (route) => {
    const request = route.request(), path = new URL(request.url()).pathname
    if (path === '/api/auth/me') return route.fulfill({ json: { user: { unionId: 'mold-sales', name: '本单业务', roles: [{ code: 'sales', name: '业务员' }] } } })
    if (['/api/production-workspace/mold-confirm/actions', '/api/production-workspace/SC-MOLD-TEST/actions'].includes(path)) {
      writes.push(request.postDataJSON())
      if (fail) { fail = false; return route.fulfill({ status: 503, json: { error: 'service_unavailable' } }) }
      detail.status = '待提交样品图'; detail.actions = []
      detail.workflowEvents.push({ action: 'production_order.confirm_mold', actorName: '本单业务', actorUnionId: 'mold-sales', actorAvatarUrl: null, createdAt: '2026-11-10T02:00:00Z', afterStatus: '待提交样品图' })
      return route.fulfill({ json: { id: detail.id } })
    }
    if (['/api/production-workspace/mold-confirm', '/api/production-workspace/SC-MOLD-TEST'].includes(path)) return route.fulfill({ json: detail })
    return route.fulfill({ json: { records: [], comments: [], notifications: [], unreadCount: 0, users: [] } })
  })
  await page.goto('/production-orders/mold-confirm')
  return { writes, detail, failOnce: () => { fail = true } }
}

test('business reviews mold media and confirms once to follower product media with separate history', async ({ page }, testInfo) => {
  const state = await fixture(page)
  const confirmation = page.getByRole('region', { name: '版种影像确认', exact: true })
  await expect(confirmation).toBeVisible()
  await expect.poll(() => confirmation.getByRole('img', { name: '版种照片.png', exact: true }).evaluate((element: HTMLImageElement) => element.naturalWidth)).toBeGreaterThan(0)
  await page.screenshot({ path: testInfo.outputPath('mobile-mold-confirmation.png'), fullPage: true })
  await confirmation.getByRole('button', { name: '查看版种影像 版种照片.png', exact: true }).click()
  const preview = page.getByRole('dialog', { name: '版种影像', exact: true })
  await expect(preview.getByRole('img', { name: '版种照片.png', exact: true })).toBeVisible()
  await preview.getByRole('button', { name: '关闭版种影像预览' }).click()
  const actions = page.getByLabel('当前步骤操作', { exact: true })
  await expect(actions.getByRole('button', { name: '申请作废', exact: true })).toBeVisible()
  await expect(actions.getByRole('button', { name: /退回|退货|重画/ })).toHaveCount(0)
  state.failOnce()
  await actions.getByRole('button', { name: '确认版种影像', exact: true }).click()
  await expect(page.getByRole('alert').first()).toBeVisible()
  await expect(confirmation).toBeVisible()
  await actions.getByRole('button', { name: '确认版种影像', exact: true }).click()
  await expect(page.getByRole('main', { name: '生产流程工作区' })).toContainText('跟单提交产品影像')
  expect(state.writes).toEqual([{ action: 'confirm_mold' }, { action: 'confirm_mold' }])
  const steps = page.getByLabel('生产流程时间线').locator('li')
  await expect(steps.filter({ hasText: '跟单提交版种影像' })).toContainText('提交版种的跟单')
  await expect(steps.filter({ hasText: '业务确认版种影像' })).toContainText('本单业务')
  await expect(steps.filter({ hasText: '跟单提交产品影像' })).toHaveAttribute('aria-current', 'step')
})

test('old business mold history keeps the real actor and does not invent a mold confirmation', async ({ page }) => {
  const state = await fixture(page, false)
  state.detail.status = '待确认样品'
  state.detail.workflowEvents = [{ action: 'production_order.submit_mold_photos', actorName: '历史业务办理人', actorUnionId: 'mold-sales', actorAvatarUrl: null, createdAt: '2026-10-24T01:00:00Z', afterStatus: '待确认样品' }]
  await page.reload()
  const timeline = page.getByLabel('生产流程时间线')
  await expect(timeline.locator('li').filter({ hasText: '业务提交版种影像' })).toContainText('历史业务办理人')
  await expect(timeline.getByText('业务确认版种影像', { exact: true })).toHaveCount(0)
  expect(state.writes).toEqual([])
})

test('an unauthorized business can read the mold stage without a confirmation control', async ({ page }) => {
  const state = await fixture(page, false)
  await expect(page.getByRole('main', { name: '生产流程工作区' })).toContainText('业务确认版种影像')
  await expect(page.getByRole('button', { name: '确认版种影像', exact: true })).toHaveCount(0)
  expect(state.writes).toEqual([])
})
