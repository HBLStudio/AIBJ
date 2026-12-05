import { expect, type Page } from '@playwright/test'
import { test } from './wps-helper-fixture'

const stages = ['待指派跟单员', '待提交CAD', '待确认CAD', '待确认供应商', '工费确认中', '待合同下单', '待提交模具影像', '待确认模具影像', '待提交样品图', '待确认样品', '待重新做判断']

async function fixture(page: Page, status: string, role = 'sales', mobile = false) {
  const detail = {
    id: 'po-independent-void', feishuRecordId: null, sku: 'VOID-KEEP', image: null,
    createMethod: 'manual', createMethodLabel: '人工创建', orderType: ['待提交模具影像', '待确认模具影像'].includes(status) ? '大货' : '样品', status,
    cadResult: '可生产', sampleResult: null, remakeResult: null, shipped: null, voidStatus: null as string | null,
    cadConfirmedAt: null, sampleConfirmedAt: null, sampleReturnedAt: null,
    voided: status === '已作废', complete: status === '已完成',
    handler: { unionId: 'void-follower', name: '测试跟单员' }, salesperson: { unionId: 'void-sales', name: '测试业务员' },
    urgency: '正常交期', remark: null, productionRequirements: '保留生产要求', quoteDetails: null,
    syncStatus: 'local_only', payload: { needsCadConfirmation: true, supplier: '保留供应商' },
    actions: [] as string[], canEditSalesFields: status === '待指派跟单员', canEditFollowerFields: false,
    productImages: [], cadImages: [], sampleImages: [], moldImages: [], workflowEvents: [] as Record<string, unknown>[],
  }
  const bodies: Record<string, unknown>[] = []
  const comments: Record<string, unknown>[] = []
  const control = { failures: 0, patches: 0, deleted: false, detailReads: 0, commentReads: 0 }
  const updateActions = () => {
    detail.actions = detail.status === '待确认作废' ? (role === 'order_follower' ? ['confirm_void'] : [])
      : ['已完成', '已作废'].includes(detail.status) || role !== 'sales' ? []
        : [...(detail.status === '待确认CAD' ? ['confirm_cad'] : detail.status === '待指派跟单员' ? ['confirm_order'] : detail.status === '待确认模具影像' ? ['confirm_mold'] : []), 'void']
  }
  updateActions()
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/auth/me') return route.fulfill({ json: { user: { unionId: role === 'sales' ? 'void-sales' : 'void-follower', name: role === 'sales' ? '测试业务员' : '测试跟单员', grayEnabled: true, roles: [{ code: role, name: role === 'sales' ? '业务员' : '跟单员' }] } } })
    if (path === '/api/production-workspace') return route.fulfill({ json: { records: control.deleted ? [] : [detail], total: control.deleted ? 0 : 1 } })
    if (path.endsWith('/po-independent-void/actions')) {
      const body = route.request().postDataJSON() as Record<string, unknown>
      bodies.push(body)
      if (control.failures-- > 0) return route.fulfill({ status: 409, json: { error: 'production_order_action_forbidden' } })
      const beforeStatus = detail.status
      const direct = beforeStatus === '待指派跟单员'
      if (direct) {
        control.deleted = true
        return route.fulfill({ json: { id: detail.id, deleted: true } })
      }
      detail.status = body.action === 'confirm_void' || direct ? '已作废' : '待确认作废'
      detail.voided = detail.status === '已作废'
      detail.voidStatus = detail.voided ? '作废' : null
      detail.canEditSalesFields = false
      detail.workflowEvents.push({ action: 'production_order.' + String(body.action), actorName: role === 'sales' ? '测试业务员' : '测试跟单员', createdAt: '2026-10-26T08:00:00Z', beforeStatus, afterStatus: detail.status })
      if (body.reason) comments.push({ id: 'void-comment', authorName: '测试业务员', body: body.reason, commentType: 'general', approvalAction: direct ? 'void:direct' : 'void', approvalLabel: direct ? '生产单作废 · 直接作废' : '生产单作废 · 申请作废', createdAt: '2026-10-26T08:00:00Z', attachments: [], mentions: [] })
      updateActions()
      return route.fulfill({ json: { id: detail.id } })
    }
    if (path.endsWith('/po-independent-void/comments')) {
      control.commentReads++
      return route.fulfill({ json: { comments } })
    }
    if (path.endsWith('/po-independent-void')) {
      if (route.request().method() === 'PATCH') control.patches++
      else control.detailReads++
      if (control.deleted) return route.fulfill({ status: 404, json: { error: 'production_order_not_found' } })
      return route.fulfill({ json: detail })
    }
    return route.fulfill({ json: { users: [], records: [], notifications: [], unreadCount: 0, fields: [], policies: [], comments: [] } })
  })
  await page.goto('/production-orders/po-independent-void')
  if (mobile) await expect(page.getByRole('button', { name: '申请作废', exact: true })).toBeVisible()
  else await expect(page.getByLabel('生产流程进度')).toBeVisible()
  return { detail, bodies, comments, control, updateActions }
}

test('independent void is visible in every unfinished step and outside the CAD menu', async ({ page }, testInfo) => {
  const state = await fixture(page, stages[0])
  for (const status of stages) {
    state.detail.status = status
    state.detail.canEditSalesFields = false
    state.updateActions()
    await page.reload()
    await expect(page.getByRole('button', { name: status === '待指派跟单员' ? '直接作废' : '申请作废', exact: true })).toBeVisible()
    if (status === '待确认CAD') {
      await page.getByRole('button', { name: '确认CAD图的其他处理' }).click()
      await expect(page.getByRole('menuitem', { name: '退回重画' })).toBeVisible()
      await expect(page.getByRole('menuitem', { name: /作废/ })).toHaveCount(0)
      await page.keyboard.press('Escape')
    }
  }
  expect(state.bodies).toHaveLength(0)
  await page.screenshot({ path: testInfo.outputPath('independent-void-entry.png'), fullPage: true })
})

test('assignment void only confirms then deletes and returns to the list without saving incomplete fields', async ({ page }, testInfo) => {
  const state = await fixture(page, '待指派跟单员')
  await page.getByRole('textbox', { name: '业务 SKU', exact: true }).fill('未保存修改')
  await page.getByRole('button', { name: '直接作废', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '作废生产单' })
  await expect(dialog).toContainText('直接作废并删除此生产单')
  await expect(dialog).toContainText('当前未保存的资料修改不会保存')
  await expect(dialog).toContainText('无需跟单员同意')
  await expect(dialog.getByRole('textbox', { name: '作废原因' })).toHaveCount(0)
  await expect(dialog.getByRole('button', { name: '确认作废', exact: true })).toBeEnabled()
  await page.screenshot({ path: testInfo.outputPath('direct-void-confirm.png'), fullPage: true })
  await expect(page.getByText('暂无评论', { exact: true })).toBeVisible()
  const detailReads = state.control.detailReads
  const commentReads = state.control.commentReads
  await dialog.getByRole('button', { name: '确认作废', exact: true }).click()
  await expect.poll(() => state.bodies).toEqual([{ action: 'void' }])
  await expect(page).toHaveURL(/\/production-orders$/)
  expect(state.control.deleted).toBe(true)
  expect(state.control.patches).toBe(0)
  expect(state.control.detailReads).toBe(detailReads)
  expect(state.control.commentReads).toBe(commentReads)
  expect(state.comments).toHaveLength(0)
  expect(state.detail.sku).toBe('VOID-KEEP')
  await expect(page.getByRole('dialog', { name: '有未保存的修改' })).toHaveCount(0)
  await expect(page.getByText('VOID-KEEP', { exact: true })).toHaveCount(0)
  await page.screenshot({ path: testInfo.outputPath('direct-void-result.png'), fullPage: true })
  await page.goto('/production-orders/po-independent-void')
  await expect(page).toHaveURL(/\/production-orders$/)
  await expect(page.getByText('VOID-KEEP', { exact: true })).toHaveCount(0)
})

test('assignment void cancellation keeps the order and a failed confirmation can retry', async ({ page }) => {
  const state = await fixture(page, '待指派跟单员')
  await page.getByRole('button', { name: '直接作废', exact: true }).click()
  let dialog = page.getByRole('dialog', { name: '作废生产单' })
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  expect(state.bodies).toHaveLength(0)
  expect(state.control.deleted).toBe(false)
  await page.getByRole('button', { name: '直接作废', exact: true }).click()
  dialog = page.getByRole('dialog', { name: '作废生产单' })
  state.control.failures = 1
  await dialog.getByRole('button', { name: '确认作废', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('当前状态不能执行这个操作')
  expect(state.control.deleted).toBe(false)
  await expect(page).toHaveURL(/\/production-orders\/po-independent-void$/)
  await dialog.getByRole('button', { name: '确认作废', exact: true }).click()
  await expect(page).toHaveURL(/\/production-orders$/)
  expect(state.bodies).toEqual([{ action: 'void' }, { action: 'void' }])
})

test('later request waits for follower approval and keeps CAD and linked details', async ({ page }, testInfo) => {
  const state = await fixture(page, '待合同下单')
  await page.getByRole('button', { name: '申请作废', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '申请作废' })
  await expect(dialog).toContainText('工费和合同记录保留')
  await expect(dialog.getByRole('button', { name: '提交申请', exact: true })).toBeDisabled()
  await dialog.getByRole('textbox', { name: '作废原因' }).fill('客户停单')
  await dialog.getByRole('button', { name: '提交申请', exact: true }).click()
  await expect.poll(() => state.detail.status).toBe('待确认作废')
  expect(state.detail.voided).toBe(false)
  expect(state.detail.cadResult).toBe('可生产')
  expect(state.detail.payload.supplier).toBe('保留供应商')
  await expect(page.getByRole('button', { name: '申请作废', exact: true })).toHaveCount(0)
  const steps = page.getByLabel('生产流程进度').locator('ol > li')
  await expect(steps.filter({ hasText: '业务申请作废' })).toContainText('测试业务员')
  await expect(steps.last()).toContainText('跟单确认是否作废')
  await expect(steps.last().locator('time')).toHaveCount(0)
  await page.screenshot({ path: testInfo.outputPath('pending-void-result.png'), fullPage: true })
})

test('assigned follower confirms the request in a separate confirmation dialog', async ({ page }) => {
  const state = await fixture(page, '待确认作废', 'order_follower')
  await expect(page.getByRole('button', { name: '申请作废', exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: '确认作废', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '确认作废' })
  await expect(dialog).toContainText('工费和合同记录保留')
  await dialog.getByRole('button', { name: '确认作废', exact: true }).click()
  await expect.poll(() => state.bodies).toEqual([{ action: 'confirm_void' }])
  await expect.poll(() => state.detail.status).toBe('已作废')
  await expect(page.getByLabel('生产流程进度').locator('ol > li').last()).toContainText('测试跟单员')
})

test('cancel clears the reason and a failed request retains it for retry', async ({ page }) => {
  const state = await fixture(page, '工费确认中')
  await page.getByRole('button', { name: '申请作废', exact: true }).click()
  let dialog = page.getByRole('dialog', { name: '申请作废' })
  await dialog.getByRole('textbox', { name: '作废原因' }).fill('先取消')
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  expect(state.bodies).toHaveLength(0)
  await page.getByRole('button', { name: '申请作废', exact: true }).click()
  dialog = page.getByRole('dialog', { name: '申请作废' })
  await expect(dialog.getByRole('textbox', { name: '作废原因' })).toHaveValue('')
  state.control.failures = 1
  await dialog.getByRole('textbox', { name: '作废原因' }).fill('保留重试原因')
  await dialog.getByRole('button', { name: '提交申请', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('当前状态不能执行这个操作')
  await expect(dialog.getByRole('textbox', { name: '作废原因' })).toHaveValue('保留重试原因')
  expect(state.detail.status).toBe('工费确认中')
  await dialog.getByRole('button', { name: '提交申请', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  expect(state.bodies).toHaveLength(2)
})

for (const status of ['已完成', '已作废']) {
  test('terminal order ' + status + ' has no void actions', async ({ page }) => {
    const state = await fixture(page, status)
    await expect(page.getByRole('button', { name: /直接作废|申请作废|确认作废/ })).toHaveCount(0)
    expect(state.bodies).toHaveLength(0)
  })
}

test('mobile business can independently void a mold media task without a follower submission control', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.addInitScript(() => Object.defineProperty(navigator, 'userAgent', { value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1' }))
  const state = await fixture(page, '待提交模具影像', 'sales', true)
  await expect(page.getByRole('button', { name: '提交', exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: '申请作废', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '申请作废' })
  await dialog.getByRole('textbox', { name: '作废原因' }).fill('版种阶段取消')
  await page.screenshot({ path: testInfo.outputPath('mobile-void-dialog.png'), fullPage: true })
  await dialog.getByRole('button', { name: '提交申请', exact: true }).click()
  await expect.poll(() => state.bodies).toEqual([{ action: 'void', reason: '版种阶段取消' }])
  expect(state.control.patches).toBe(0)
})
