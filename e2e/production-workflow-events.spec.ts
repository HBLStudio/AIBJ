import { expect, test, type Page } from '@playwright/test'
import type { DocumentNode } from '../shared/document-relationships'
import { mockUiWorkspaces } from './ui-workspace-fixtures'

const timestamp = '2026-10-24T08:00:00Z'
const workflowEvent = (action: string, actorName: string, extra: Record<string, unknown> = {}) => ({
  action, actorName, actorUnionId: null, actorAvatarUrl: null, createdAt: timestamp, ...extra,
})

async function openDetail(page: Page, status: string, extra: Record<string, unknown> = {}, onRestore?: () => void) {
  const endpoint = '/api/production-workspace'
  await mockUiWorkspaces(page, endpoint)
  const detail = {
    id: 'po-timeline', businessId: 'SC202610240001', feishuRecordId: null, sku: 'TIMELINE-REGRESSION', image: null,
    createMethod: 'manual', createMethodLabel: '人工创建', orderType: '样品', status,
    cadResult: '可生产', sampleResult: null, remakeResult: null, shipped: null, voidStatus: null,
    cadConfirmedAt: null, sampleConfirmedAt: null, sampleReturnedAt: null,
    voided: status === '已作废', complete: status === '已完成',
    handler: null, salesperson: null, urgency: null, remark: null,
    productionRequirements: null, quoteDetails: null, createdAt: timestamp, syncStatus: 'local_only',
    actions: [] as string[], canSeeSupplier: true, canEditSalesFields: false, canEditFollowerFields: false,
    payload: {}, productImages: [], cadImages: [], sampleImages: [], moldImages: [], workflowEvents: [] as ReturnType<typeof workflowEvent>[],
    ...extra,
  }
  await page.route('**' + endpoint + '?*', route => route.fulfill({ json: {
    records: [detail], total: 1, page: 1, pageSize: 10, summary: { all: 1 },
    permissions: { createManual: false, editSalesFields: false, editFollowerFields: false, canSeeSupplier: true, actions: [] },
  } }))
  await page.route('**' + endpoint + '/' + detail.id, route => route.fulfill({ json: detail }))
  await page.route('**' + endpoint + '/' + detail.id + '/history?*', route => route.fulfill({ json: { entries: [], page: 1, hasMore: false } }))
  const node: DocumentNode = { kind: 'production', id: detail.id, businessId: detail.businessId, sku: detail.sku }
  await page.route('**/api/document-relationships/production/' + detail.id + '/graph', route => route.fulfill({ json: {
    root: node, nodes: [node], edges: [],
  } }))
  if (onRestore) await page.route('**' + endpoint + '/' + detail.id + '/actions', async (route) => {
    onRestore()
    Object.assign(detail, { status: '待提交样品图', voided: false, outcome: null, remakeResult: '可以重新提供样品', actions: ['submit_sample_photos'] })
    detail.workflowEvents.push(workflowEvent('production_order.confirm_remake:恢复返工', '本单跟单员', { remakeResult: '可以重新提供样品', afterStatus: '待提交样品图' }))
    return route.fulfill({ json: { ok: true } })
  })
  await page.goto('/production-orders')
  await page.getByRole('button', { name: '单据关系与历史 ' + detail.businessId, exact: true }).click()
  const history = page.getByRole('dialog', { name: '历史', exact: true })
  await history.getByRole('button', { name: '单据关系', exact: true }).click()
  await history.locator('[data-relationship-node="production/' + detail.id + '"]').getByRole('button', { name: '详情', exact: true }).click()
  await expect(page.getByLabel('生产流程进度')).toBeVisible()
  return page.getByLabel('生产流程进度').locator('ol > li')
}

test('repeat downloads cannot replace the actual contract issuer and time', async ({ page }, testInfo) => {
  const items = await openDetail(page, '待提交样品图', { workflowEvents: [
    workflowEvent('contract.export', '真实下单人', { beforeStatus: '未下发', afterStatus: '已下发' }),
    workflowEvent('contract.export', '再次下载人', { beforeStatus: '已下发', afterStatus: '已下发', createdAt: '2026-10-24T10:00:00Z' }),
  ] })
  const contract = items.filter({ hasText: '等待合同下单' })
  await expect(contract).toContainText('真实下单人')
  await expect(contract).not.toContainText('再次下载人')
  await expect(contract.locator('time')).toHaveAttribute('datetime', timestamp)
  await page.screenshot({ path: testInfo.outputPath('actual-contract-issue.png'), fullPage: true })
})

test('sample and bulk retain their own actors, timestamps and labor decisions', async ({ page }, testInfo) => {
  const items = await openDetail(page, '待提交样品图', {
    createMethod: 'sample_to_bulk', orderType: '大货', payload: { skipLaborConfirmation: true },
    sourceSkipLaborConfirmation: false,
    workflowEvents: [
      workflowEvent('production_order.confirm_supplier', '样品跟单人', { phase: 'sample' }),
      workflowEvent('production_order.confirm_supplier', '大货跟单人', { phase: 'bulk', createdAt: '2026-10-24T10:00:00Z' }),
    ],
  })
  const suppliers = items.filter({ hasText: '跟单确认供应商' })
  await expect(suppliers).toHaveCount(2)
  await expect(suppliers.nth(0)).toContainText('样品跟单人')
  await expect(suppliers.nth(0)).not.toContainText('大货跟单人')
  await expect(suppliers.nth(1)).toContainText('大货跟单人')
  await expect(suppliers.nth(1).locator('time')).toHaveAttribute('datetime', '2026-10-24T10:00:00Z')
  await expect(items.filter({ hasText: '等待工费审核' })).toHaveCount(1)
  await page.screenshot({ path: testInfo.outputPath('separate-sample-bulk.png'), fullPage: true })
})

test('a pending void confirmation has no applicant actor or time', async ({ page }) => {
  const items = await openDetail(page, '待确认作废', { cadResult: '作废', workflowEvents: [
    workflowEvent('production_order.confirm_cad', '作废申请人', { cadResult: '作废', afterStatus: '待确认作废' }),
  ] })
  const cad = items.filter({ hasText: '业务确认CAD' })
  await expect(cad).toContainText('作废申请人')
  await expect(cad.locator('svg.lucide-x')).toHaveCount(1)
  const pending = items.last()
  await expect(pending).toContainText('跟单确认是否作废')
  await expect(pending.locator('time')).toHaveCount(0)
  await expect(pending).not.toContainText('作废申请人')
  await expect(page.getByLabel('生产流程进度').locator('.xl\\:hidden')).not.toContainText('作废申请人')
})

test('a follower return appears under the terminal node instead of business review', async ({ page }) => {
  const items = await openDetail(page, '已作废', { remakeResult: '确认退货', workflowEvents: [
    workflowEvent('production_order.confirm_sample', '原业务确认人'),
    workflowEvent('production_order.confirm_remake', '跟单退货人', { remakeResult: '确认退货', afterStatus: '已作废' }),
  ] })
  await expect(items.filter({ hasText: '业务确认样品' })).toContainText('原业务确认人')
  await expect(items.filter({ hasText: '业务确认样品' })).not.toContainText('跟单退货人')
  await expect(items.last()).toContainText('已退货')
  await expect(items.last()).toContainText('跟单退货人')
  await expect(items.last().locator('time')).toHaveAttribute('datetime', timestamp)
})

test('restores a returned sample from its original detail after confirmation', async ({ page }) => {
  let restores = 0
  await openDetail(page, '已作废', { outcome: '退货', remakeResult: '确认退货', actions: ['confirm_remake'], workflowEvents: [
    workflowEvent('production_order.submit_sample_photos', '本单跟单员'),
    workflowEvent('production_order.confirm_sample', '本单业务员', { sampleResult: '重新做', afterStatus: '待重新做判断' }),
    workflowEvent('production_order.confirm_remake', '本单跟单员', { remakeResult: '确认退货', afterStatus: '已作废' }),
  ] }, () => { restores++ })
  const restore = page.getByRole('button', { name: '恢复返工', exact: true })
  await restore.click()
  const dialog = page.getByRole('dialog', { name: '恢复返工', exact: true })
  await expect(dialog).toContainText('用手机重新提交照片')
  await expect(dialog.getByRole('button', { name: '恢复返工', exact: true })).toBeDisabled()
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  expect(restores).toBe(0)
  await restore.click()
  await dialog.getByRole('textbox', { name: '恢复原因' }).fill('样品已重新电镀并加LOGO')
  const request = page.waitForRequest('**/api/production-workspace/po-timeline/actions')
  await dialog.getByRole('button', { name: '恢复返工', exact: true }).click()
  expect((await request).postDataJSON()).toEqual({ action: 'confirm_remake', remakeResult: '恢复返工', reason: '样品已重新电镀并加LOGO' })
  await expect(dialog).toHaveCount(0)
  await expect(restore).toHaveCount(0)
  await expect(page.getByLabel('生产流程进度').locator('li[aria-current=step]')).toContainText('跟单提交产品影像（第2轮）')
  expect(restores).toBe(1)
})

test('sample remake loops appear as separate rounds in the workflow status', async ({ page }) => {
  const items = await openDetail(page, '待重新做判断', { workflowEvents: [
    workflowEvent('production_order.submit_sample_photos', '第一轮跟单'),
    workflowEvent('production_order.confirm_sample', '第一轮业务', { sampleResult: '重新做', afterStatus: '待重新做判断' }),
  ] })
  await expect(items.filter({ hasText: '业务确认样品（第1轮）' })).toContainText('第一轮业务')
  await expect(items.filter({ hasText: '跟单确认是否重做' })).toHaveCount(1)
  await expect(items.filter({ hasText: '跟单确认是否重做' })).toHaveAttribute('aria-current', 'step')
  await expect(items.filter({ hasText: '跟单提交产品影像（第2轮）' })).toHaveCount(0)
})

test('approved sample remake appends the next media and business review round', async ({ page }) => {
  const items = await openDetail(page, '待确认样品', { workflowEvents: [
    workflowEvent('production_order.submit_sample_photos', '第一轮跟单'),
    workflowEvent('production_order.confirm_sample', '第一轮业务', { sampleResult: '重新做', afterStatus: '待重新做判断' }),
    workflowEvent('production_order.confirm_remake', '重做确认跟单', { remakeResult: '可以重新提供样品', afterStatus: '待提交样品图' }),
    workflowEvent('production_order.submit_sample_photos', '第二轮跟单', { createdAt: '2026-10-24T09:00:00Z', afterStatus: '待确认样品' }),
  ] })
  await expect(items.filter({ hasText: '业务确认样品（第1轮）' })).toContainText('第一轮业务')
  await expect(items.filter({ hasText: '跟单确认是否重做' })).toContainText('重做确认跟单')
  await expect(items.filter({ hasText: '跟单提交产品影像（第2轮）' })).toContainText('第二轮跟单')
  const current = items.filter({ hasText: '业务确认样品（第2轮）' })
  await expect(current).toHaveAttribute('aria-current', 'step')
  await expect(current).toHaveCount(1)
})

test('the workflow skips labor review and waits for the contract when labor review is disabled', async ({ page }) => {
  const items = await openDetail(page, '待合同下单', { payload: { skipLaborConfirmation: true } })
  await expect(items.filter({ hasText: '等待工费审核' })).toHaveCount(0)
  await expect(items.filter({ hasText: '等待合同下单' })).toHaveAttribute('aria-current', 'step')
  const workflow = page.getByRole('region', { name: '生产流程工作区', exact: true })
  await expect(workflow.getByText('待下发合同', { exact: true })).toBeVisible()
  await expect(workflow).not.toContainText(/审核已通过|审核已完成/)
})
