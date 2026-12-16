import { expect, test } from '@playwright/test'
import { dismissProductionIntro } from './production-first-visit'

for (const cadResult of ['可生产', '重画', '作废']) {
test(`CAD confirmation keeps dropdown actions without a standalone void button: ${cadResult}`, async ({ page }, testInfo) => {
  const detail = {
    id: 'po-assignment', feishuRecordId: null, sku: 'ASSIGN-TEST', image: null,
    productionRequirements: '业务确认 CAD 测试', createMethod: 'manual', createMethodLabel: '人工创建',
    orderType: '样品', status: '待确认CAD', cadResult: null, sampleResult: null,
    shipped: null, voided: false, complete: false, handler: { unionId: 'follower-test', name: '测试跟单员' },
    salesperson: { unionId: 'sales-test', name: '测试业务员' },
    createdAt: '2026-10-21T08:00:00Z', actions: ['confirm_cad', 'void'],
    canEditSalesFields: true, canEditFollowerFields: false, cadConfirmedAt: null, sampleConfirmedAt: null,
    sampleReturnedAt: null, remakeResult: null, voidStatus: null, urgency: '正常交期',
    remark: null, quoteDetails: '测试报价明细', syncStatus: 'local_only', payload: {},
    productImages: [], cadImages: [], sampleImages: [],
  }
  await page.route('**/api/auth/me', (route) => route.fulfill({ json: { user: {
    unionId: 'sales-test', name: '测试业务员', email: 'sales@example.com', avatarUrl: null,
    roles: [{ code: 'sales', name: '业务员' }],
  } } }))
  await page.route('**/api/production-orders/handlers', (route) => route.fulfill({ json: {
    users: [{ unionId: 'follower-test', name: '测试跟单员', avatarUrl: null }],
  } }))
  let posted: unknown = null
  await page.route('**/api/production-workspace/**', async (route) => {
    const url = new URL(route.request().url())
    if (url.pathname.endsWith('/comments')) return route.fulfill({ json: { comments: [] } })
    if (url.pathname.endsWith('/actions')) {
      posted = route.request().postDataJSON()
      return route.fulfill({ json: { ok: true } })
    }
    return route.fulfill({ json: detail })
  })
  await page.goto('/production-orders/po-assignment')
  const productInfo = page.getByLabel('生产资料')
  await expect(productInfo.getByText('业务员', { exact: true })).toHaveCount(0)
  await expect(productInfo.getByText('跟单员', { exact: true })).toHaveCount(0)
  const actions = page.getByLabel('当前步骤操作')
  const confirm = actions.getByRole('button', { name: '可生产', exact: true })
  const voidAction = actions.getByRole('button', { name: '申请作废', exact: true })
  await expect(confirm).toBeVisible()
  await expect(voidAction).toHaveCount(0)
  await actions.getByRole('button', { name: '确认CAD图的其他处理', exact: true }).click()
  await expect(page.getByRole('menuitem', { name: '申请作废', exact: true })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: '退回重画', exact: true })).toBeVisible()
  await expect(page.getByRole('menuitem')).toHaveCount(2)
  await page.screenshot({ path: testInfo.outputPath('cad-actions-no-duplicate-void.png'), fullPage: true })
  await page.getByRole('menuitem', { name: cadResult === '重画' ? '退回重画' : '申请作废', exact: true }).click()
  const reasonDialog = page.getByRole('dialog', { name: cadResult === '重画' ? '重画' : '作废', exact: true })
  await expect(reasonDialog.getByRole('textbox', { name: '原因', exact: true })).toBeVisible()
  await expect(reasonDialog.getByRole('button', { name: '确定', exact: true })).toBeDisabled()
  expect(posted).toBeNull()
  await reasonDialog.getByRole('textbox', { name: '原因', exact: true }).fill('取消时清空的原因')
  await reasonDialog.getByRole('button', { name: '取消', exact: true }).click()
  await expect(confirm).toBeVisible()
  const workspace = page.getByRole('main', { name: '生产流程工作区' })
  await workspace.evaluate((element) => { element.scrollTop = element.scrollHeight })
  await expect(confirm).toBeInViewport()
  await expect(voidAction).toHaveCount(0)
  await page.screenshot({ path: testInfo.outputPath('assignment-fixed-actions.png'), fullPage: true })
  if (cadResult === '可生产') {
    await confirm.click()
  } else {
    await actions.getByRole('button', { name: '确认CAD图的其他处理', exact: true }).click()
    await page.getByRole('menuitem', { name: cadResult === '重画' ? '退回重画' : '申请作废', exact: true }).click()
    const reasonDialog = page.getByRole('dialog', { name: cadResult, exact: true })
    const reason = reasonDialog.getByRole('textbox', { name: '原因', exact: true })
    await expect(reason).toHaveValue('')
    await reason.fill('   ')
    await expect(reasonDialog.getByRole('button', { name: '确定', exact: true })).toBeDisabled()
    await reason.fill(`测试${cadResult}原因`)
    await reasonDialog.getByRole('button', { name: '确定', exact: true }).click()
  }
  await expect.poll(() => posted).toEqual({
    action: 'confirm_cad', cadResult, ...(cadResult === '可生产' ? {} : { reason: `测试${cadResult}原因` }),
  })
})
}

test('pasted cell rows keep attachments and partial results and retry only failed rows', async ({ page }) => {
  await page.route('**/api/auth/me', (route) => route.fulfill({ json: { user: {
    unionId: 'sales-test', name: '测试业务员', roles: [{ code: 'sales', name: '业务员' }],
  } } }))
  const attempts: Array<{ sku: string; key: string | undefined }> = []
  await page.route('**/api/production-workspace**', async (route) => {
    if (route.request().method() === 'POST') {
      const sku = route.request().postData()?.includes('IMPORT-SECOND') ? 'IMPORT-SECOND' : 'IMPORT-FIRST'
      attempts.push({ sku, key: route.request().headers()['idempotency-key'] })
      if (sku === 'IMPORT-SECOND' && attempts.filter((item) => item.sku === sku).length === 1) {
        return route.fulfill({ status: 400, json: { error: '暂时不可用，请重试' } })
      }
      return route.fulfill({ status: 201, json: { orderId: sku } })
    }
    return route.fulfill({ json: {
      view: 'all', page: 1, pageSize: 10, total: 0, records: [],
      permissions: { createManual: true, editSalesFields: true, editFollowerFields: false, actions: [] },
      summary: { all: 0, done: 0, void: 0 },
    } })
  })
  await page.goto('/production-orders')
  await dismissProductionIntro(page)
  await page.getByRole('button', { name: '新建生产单', exact: true }).click()
  await page.getByLabel('第1行 业务SKU', { exact: true }).evaluate((target) => {
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', ['IMPORT-FIRST', 'IMPORT-SECOND'].map((sku) =>
      [sku, '样品', '否', '正常交期', '1', '戒指', 'S925', '', '', '10', '', '粘贴测试', '', ''].join('\t')).join('\n'))
    target.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
  })
  const base64 = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 500
    canvas.getContext('2d')!.fillRect(0, 0, 500, 500)
    return canvas.toDataURL('image/png').split(',')[1]
  })
  for (const row of [1, 2]) {
    await page.getByLabel(`第${row}行添加产品图`, { exact: true }).setInputFiles({
      name: 'product.png', mimeType: 'image/png', buffer: Buffer.from(base64, 'base64'),
    })
  }
  await expect(page.getByText('共 2 行 / 最多 100 行', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '提交生产单', exact: true }).click()
  await expect(page.getByRole('button', { name: '提交生产单', exact: true })).toBeEnabled()
  await expect(page.getByRole('textbox', { name: '第1行 业务SKU' })).toHaveValue('IMPORT-FIRST')
  await expect(page.getByRole('textbox', { name: '第2行 业务SKU' })).toHaveValue('IMPORT-SECOND')
  await expect(page.getByText('已创建', { exact: true })).toHaveCount(1)
  await expect(page.getByText('创建失败，请修改后重试。', { exact: true })).toHaveCount(1)
  await expect(page.getByRole('textbox', { name: '第1行 业务SKU' })).toHaveValue('IMPORT-FIRST')
  await page.getByRole('button', { name: '提交生产单', exact: true }).click()
  await expect.poll(() => attempts.length).toBe(3)
  expect(attempts.map((item) => item.sku)).toEqual(['IMPORT-FIRST', 'IMPORT-SECOND', 'IMPORT-SECOND'])
  expect(attempts[1].key).toBeTruthy()
  expect(attempts[2].key).toBe(attempts[1].key)
})
