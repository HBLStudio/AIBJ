import { expect, test } from '@playwright/test'
import ExcelJS from 'exceljs'

test('assignment confirmation and void share the fixed top action bar', async ({ page }, testInfo) => {
  const detail = {
    id: 'po-assignment', feishuRecordId: null, sku: 'ASSIGN-TEST', image: null,
    productionRequirements: '业务指派跟单测试', createMethod: 'manual', createMethodLabel: '手工新建',
    orderType: '样品', status: '待指派跟单员', cadResult: null, sampleResult: null,
    shipped: null, voided: false, complete: false, handler: null,
    salesperson: { unionId: 'sales-test', name: '测试业务员' },
    createdAt: '2026-10-21T08:00:00Z', actions: ['confirm_order', 'void'],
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
  const form = page.getByRole('region', { name: '指派跟单员', exact: true })
  const actions = page.getByLabel('当前步骤操作')
  const confirm = actions.getByRole('button', { name: '确认', exact: true })
  const voidAction = actions.getByRole('button', { name: '申请作废', exact: true })
  await expect(confirm).toBeVisible()
  await expect(confirm).toBeDisabled()
  await expect(voidAction).toBeVisible()
  await expect(form.getByRole('button', { name: '确认', exact: true })).toHaveCount(0)
  const [confirmBox, voidBox] = await Promise.all([confirm.boundingBox(), voidAction.boundingBox()])
  expect(confirmBox!.y).toBeCloseTo(voidBox!.y, 0)
  await form.getByLabel('订单类型').selectOption('大货')
  await form.getByLabel('紧急程度').selectOption('紧急')
  await form.getByLabel('下单数量').fill('12')
  await form.getByRole('button', { name: '跟单员', exact: true }).click()
  await page.getByRole('option', { name: '测试跟单员' }).click()
  await expect(confirm).toBeEnabled()
  await voidAction.click()
  await expect(confirm).toHaveCount(0)
  await expect(voidAction).toBeDisabled()
  await page.getByRole('textbox', { name: '作废原因', exact: true }).fill('测试作废原因')
  await expect(voidAction).toBeEnabled()
  await actions.getByRole('button', { name: '取消', exact: true }).click()
  await expect(confirm).toBeEnabled()
  await expect(form.getByLabel('下单数量')).toHaveValue('12')
  const workspace = page.getByRole('main', { name: '生产流程工作区' })
  await workspace.evaluate((element) => { element.scrollTop = element.scrollHeight })
  await expect(confirm).toBeInViewport()
  await expect(voidAction).toBeInViewport()
  await page.screenshot({ path: testInfo.outputPath('assignment-fixed-actions.png'), fullPage: true })
  await confirm.click()
  await expect.poll(() => posted).toEqual({
    action: 'confirm_order', orderType: '大货', urgency: '紧急', orderQuantity: 12, handlerId: 'follower-test',
  })
})

test('pasted Excel file keeps embedded images and partial results across bulk switching and retries only failed rows', async ({ page }) => {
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
  await page.getByRole('button', { name: '新建生产单', exact: true }).click()
  await page.getByRole('button', { name: '批量', exact: true }).click()
  const base64 = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 500
    canvas.getContext('2d')!.fillRect(0, 0, 500, 500)
    return canvas.toDataURL('image/png').split(',')[1]
  })
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.readFile('web/public/手工生产单导入模板.xlsx')
  const sheet = workbook.worksheets[0]
  sheet.spliceRows(2, sheet.rowCount - 1)
  const imageId = workbook.addImage({ base64, extension: 'png' })
  for (const [index, sku] of ['IMPORT-FIRST', 'IMPORT-SECOND'].entries()) {
    sheet.addRow(['', sku, '样品', '正常交期', 1, '', '', '', '导入测试', '', '', ''])
    sheet.addImage(imageId, { tl: { col: 11, row: index + 1 }, ext: { width: 100, height: 100 } })
  }
  await page.getByRole('group', { name: 'Excel 文件上传' }).evaluate((element, base64) => {
    const data = new DataTransfer()
    const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))
    data.items.add(new File([bytes], 'orders.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }))
    element.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, clipboardData: data }))
  }, Buffer.from(await workbook.xlsx.writeBuffer()).toString('base64'))
  await expect(page.getByText('已解析 2 行', { exact: false })).toBeVisible()
  await page.getByRole('button', { name: '批量创建', exact: true }).click()
  await expect(page.getByRole('button', { name: '重试失败行', exact: true })).toBeEnabled()
  await expect(page.getByRole('row').filter({ hasText: 'IMPORT-FIRST' })).toContainText('已创建')
  await expect(page.getByRole('row').filter({ hasText: 'IMPORT-SECOND' })).toContainText('暂时不可用')
  await page.getByRole('button', { name: '批量', exact: true }).click()
  await page.getByRole('button', { name: '批量', exact: true }).click()
  await expect(page.getByRole('row').filter({ hasText: 'IMPORT-FIRST' })).toContainText('已创建')
  await page.getByRole('button', { name: '重试失败行', exact: true }).click()
  await expect(page.getByRole('cell', { name: '已创建', exact: true })).toHaveCount(2)
  expect(attempts.map((item) => item.sku)).toEqual(['IMPORT-FIRST', 'IMPORT-SECOND', 'IMPORT-SECOND'])
  expect(attempts[1].key).toBeTruthy()
  expect(attempts[2].key).toBe(attempts[1].key)
})
