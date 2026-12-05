import { expect, type Page } from '@playwright/test'
import { test } from './wps-helper-fixture'

test.setTimeout(60_000)

async function fixture(page: Page, supplier = false, sampleToBulk = false) {
  // Details are a mobile-only route; retain the project viewport for layout assertions.
  await page.addInitScript(() => Object.defineProperty(navigator, 'userAgent', { configurable: true, value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile' }))
  const detail = {
    id: 'workflow-preview', feishuRecordId: null, sku: 'PREVIEW-1', image: null,
    createMethod: sampleToBulk ? 'sample_to_bulk' : 'manual', orderType: supplier ? '大货' : '样品',
    status: supplier ? '待确认供应商' : '待指派跟单员', urgency: '正常交期',
    productionRequirements: '测试生产要求', remark: null, quoteDetails: null,
    cadResult: null, sampleResult: null, remakeResult: null, voided: false, complete: false,
    handler: supplier ? { unionId: 'preview-follower', name: '测试跟单员' } : null,
    salesperson: { unionId: 'preview-sales', name: '测试业务员' }, syncStatus: 'local_only',
    payload: { workflowChoicesDeferred: !supplier, orderQuantity: 10, needsCadConfirmation: false, needsMold: false, material: '14K', style: '戒指', followerSku: 'PREVIEW-FOLLOWER', followerRequirements: '按确认资料生产' },
    actions: [supplier ? 'confirm_supplier' : 'confirm_order'], canEditSalesFields: !supplier, canEditFollowerFields: supplier,
    productImages: [], cadImages: [], sampleImages: [], moldImages: [], workflowEvents: [],
    finalConfirmationImages: [{ fileToken: 'final-preview', name: '最终确认.png', contentType: 'image/png', url: '/final-preview.png' }],
  }
  const writes: Record<string, unknown>[] = []
  await page.route('**/api/**', async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (request.method() !== 'GET') {
      writes.push(request.postDataJSON() as Record<string, unknown>)
      return route.fulfill({ status: 503, json: { error: 'service_unavailable' } })
    }
    if (path === '/api/auth/me') return route.fulfill({ json: { user: { unionId: supplier ? 'preview-follower' : 'preview-sales', name: '流程测试人员', grayEnabled: true, roles: [{ code: supplier ? 'order_follower' : 'sales', name: supplier ? '跟单员' : '业务员' }] } } })
    if (path === '/api/production-orders/handlers') return route.fulfill({ json: { users: [{ unionId: 'preview-follower', name: '测试跟单员' }] } })
    if (path === '/api/production-workspace/quoters') return route.fulfill({ json: { users: [{ unionId: 'preview-quoter', name: '测试报价员' }] } })
    if (path === '/api/production-workspace/suppliers') return route.fulfill({ json: { suppliers: [{ name: '易发配件', purchaserUnionId: 'preview-purchaser', purchaserName: '测试采购员', purchaserAvatarUrl: null }] } })
    if (path === '/api/production-workspace/workflow-preview') return route.fulfill({ json: detail })
    return route.fulfill({ json: { users: [], records: [], comments: [], notifications: [], unreadCount: 0 } })
  })
  await page.goto('/production-orders/workflow-preview')
  await expect(page.getByRole('region', { name: supplier ? '确认供应商' : '指派跟单员', exact: true })).toBeVisible({ timeout: 15_000 })
  return { detail, writes }
}

async function expectSteps(page: Page, labels: string[]) {
  const progress = page.getByRole('region', { name: '生产流程进度', exact: true })
  await expect(progress.getByLabel('生产流程时间线').locator('li > div > div > span')).toHaveText(labels)
  await expect(progress.locator('li[aria-current=step]')).toHaveCount(1)
  await expect(progress.getByRole('progressbar', { includeHidden: true })).toHaveAttribute('aria-valuemax', String(labels.length))
}

test('assignment workflow immediately follows order type CAD and mold choices without saving', async ({ page }, info) => {
  const { writes } = await fixture(page)
  const form = page.getByRole('region', { name: '指派跟单员', exact: true })
  const start = ['业务指派跟单', '跟单确认供应商', '等待工费审核', '等待合同下单']
  const end = ['跟单提交产品影像', '业务确认大货', '完成']
  await form.getByRole('radiogroup', { name: '订单类型', exact: true }).getByRole('radio', { name: '大货', exact: true }).click()
  await form.getByRole('radiogroup', { name: '需要确认版种', exact: true }).getByRole('radio', { name: '需要', exact: true }).click()
  await expectSteps(page, [...start, '跟单提交版种影像', '业务确认版种影像', ...end])
  const cad = form.getByRole('radiogroup', { name: '需要确认CAD图', exact: true })
  await cad.getByRole('radio', { name: '需要', exact: true }).click()
  await expectSteps(page, [start[0], '跟单提交CAD', '业务确认CAD', ...start.slice(1), '跟单提交版种影像', '业务确认版种影像', ...end])
  await cad.getByRole('radio', { name: '不需要', exact: true }).click()
  await form.getByRole('radiogroup', { name: '需要确认版种', exact: true }).getByRole('radio', { name: '不需要', exact: true }).click()
  await expectSteps(page, [...start, ...end])
  await form.getByRole('radiogroup', { name: '订单类型', exact: true }).getByRole('radio', { name: '样品', exact: true }).click()
  await expectSteps(page, [...start, '跟单提交产品影像', '业务确认样品', '完成'])
  expect(writes).toHaveLength(0)
  await form.getByRole('radiogroup', { name: '订单类型', exact: true }).getByRole('radio', { name: '大货', exact: true }).click()
  await form.getByRole('radiogroup', { name: '需要确认版种', exact: true }).getByRole('radio', { name: '需要', exact: true }).click()
  const refresh = page.waitForResponse((res) => new URL(res.url()).pathname === '/api/production-workspace/workflow-preview')
  await page.evaluate(() => { window.dispatchEvent(new Event('offline')); window.dispatchEvent(new Event('online')) })
  await refresh
  await expectSteps(page, [...start, '跟单提交版种影像', '业务确认版种影像', ...end])
  await form.getByRole('button', { name: '跟单员', exact: true }).click()
  await page.getByRole('option', { name: /测试跟单员/ }).click()
  await page.getByRole('button', { name: '确认', exact: true }).click()
  await expect.poll(() => writes.length).toBe(1)
  expect(writes[0]).toMatchObject({ action: 'confirm_order', orderType: '大货', needsCadConfirmation: false, needsMold: true })
  await expect(form.getByRole('alert')).toBeVisible()
  await expectSteps(page, [...start, '跟单提交版种影像', '业务确认版种影像', ...end])
  await page.screenshot({ path: info.outputPath('assignment-workflow-preview.png') })
  await page.reload()
  await expect(form).toBeVisible({ timeout: 15_000 })
  await expectSteps(page, [...start, '跟单提交产品影像', '业务确认样品', '完成'])
})

for (const sampleToBulk of [false, true]) {
  test(`supplier labor selection updates upcoming steps and preserves history (sampleToBulk=${sampleToBulk})`, async ({ page }, info) => {
    const { writes } = await fixture(page, true, sampleToBulk)
    const form = page.getByRole('region', { name: '确认供应商', exact: true })
    const timeline = page.getByLabel('生产流程时间线')
    const laborCount = sampleToBulk ? 2 : 1
    await expect(timeline.getByText('等待工费审核', { exact: true })).toHaveCount(laborCount)
    await form.getByRole('radio', { name: '否', exact: true }).click()
    await expect(timeline.getByText('等待工费审核', { exact: true })).toHaveCount(laborCount - 1)
    await expect(timeline.locator('li[aria-current=step]')).toContainText('跟单确认供应商')
    if (sampleToBulk) await expect(timeline.getByText('等待工费审核', { exact: true }).locator('xpath=ancestor::li')).not.toHaveAttribute('aria-current', 'step')
    await form.getByRole('radio', { name: '是', exact: true }).click()
    await expect(timeline.getByText('等待工费审核', { exact: true })).toHaveCount(laborCount)
    await form.getByRole('radio', { name: '否', exact: true }).click()
    expect(writes).toHaveLength(0)
    await form.getByRole('combobox', { name: '供应商' }).fill('易发')
    await form.getByRole('option', { name: '易发配件', exact: true }).click()
    await form.getByRole('button', { name: '报价员', exact: true }).click()
    await page.getByRole('option', { name: /测试报价员/ }).click()
    await page.getByRole('button', { name: '确认并继续', exact: true }).click()
    await expect.poll(() => writes.length).toBe(1)
    expect(writes[0]).toMatchObject({ action: 'confirm_supplier', needLaborConfirmation: false })
    await expect(form.getByRole('alert')).toBeVisible()
    await expect(timeline.getByText('等待工费审核', { exact: true })).toHaveCount(laborCount - 1)
    await page.screenshot({ path: info.outputPath('supplier-workflow-preview.png') })
    await page.reload()
    await expect(form).toBeVisible({ timeout: 15_000 })
    await expect(timeline.getByText('等待工费审核', { exact: true })).toHaveCount(laborCount)
  })
}

test('workflow preview resets when the saved order advances to another task', async ({ page }) => {
  const { detail, writes } = await fixture(page)
  const assignment = page.getByRole('region', { name: '指派跟单员', exact: true })
  await assignment.getByRole('radiogroup', { name: '订单类型', exact: true }).getByRole('radio', { name: '大货', exact: true }).click()
  await assignment.getByRole('radiogroup', { name: '需要确认版种', exact: true }).getByRole('radio', { name: '需要', exact: true }).click()
  await expect(page.getByLabel('生产流程时间线').getByText('跟单提交版种影像', { exact: true })).toHaveCount(1)
  detail.status = '待确认供应商'
  detail.orderType = '样品'
  detail.actions = ['confirm_supplier']
  const refreshed = page.waitForResponse((res) => new URL(res.url()).pathname === '/api/production-workspace/workflow-preview')
  await page.evaluate(() => { window.dispatchEvent(new Event('offline')); window.dispatchEvent(new Event('online')) })
  await refreshed
  await expect(assignment).toHaveCount(0)
  await expectSteps(page, ['业务指派跟单', '跟单确认供应商', '等待工费审核', '等待合同下单', '跟单提交产品影像', '业务确认样品', '完成'])
  expect(writes).toHaveLength(0)
})
