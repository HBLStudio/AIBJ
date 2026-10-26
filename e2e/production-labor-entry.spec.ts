import { expect, test, type Page } from '@playwright/test'
import ExcelJS from 'exceljs'
import { creationGridColumns, creationGridAttachmentColumns } from '../web/src/productionOrderGridModel'

async function fixture(page: Page, role: string | string[], grayEnabled: boolean, creationRoles?: Array<'sales' | 'design_dev' | 'quoter'>) {
  let handler: { unionId: string; name: string } | null = null
  const posts: string[] = []
  await page.route('**/api/**', async (route) => {
    const request = route.request()
    const pathname = new URL(request.url()).pathname
    let json: unknown = {}
    if (pathname === '/api/auth/me') json = { user: { unionId: 'on-creator', name: '建单测试', grayEnabled, roles: (Array.isArray(role) ? role : [role]).map((code) => ({ code, name: code === 'sales' ? '业务员' : code === 'design_dev' ? '设计开发' : '报价员' })) } }
    else if (pathname === '/api/labor-fee-confirmations') json = { records: [], summary: { total: 0, byStatus: {} }, total: 0, page: 1, pageSize: 10 }
    else if (pathname === '/api/production-workspace' && request.method() === 'POST') { posts.push(request.postDataBuffer()!.toString('utf8')); json = { orderId: 'created-labor', status: 'created', syncStatus: 'synced' } }
    else if (pathname === '/api/production-workspace') json = { records: [], summary: { all: 0 }, total: 0, page: 1, pageSize: 10, permissions: { createManual: grayEnabled, creationRoles, editSalesFields: true, editFollowerFields: false, canSeeSupplier: true, actions: [] } }
    else if (pathname === '/api/production-orders/handlers') json = { users: [{ unionId: 'on-follower', name: '后续跟单员' }] }
    else if (pathname.endsWith('/actions')) {
      const input = request.postDataJSON() as { handlerId: string }
      expect(input.handlerId).toBe('on-follower')
      handler = { unionId: input.handlerId, name: '后续跟单员' }
      json = { id: 'created-labor', workflow_status: '工费确认中' }
    }
    else if (pathname === '/api/production-workspace/created-labor') json = {
      id: 'created-labor', feishuRecordId: null, quoteId: null, quoteRecordId: null, sku: 'NORMAL-ORDER', skuSource: 'production_order', image: null, mabangOrder: '',
      orderType: '大货', createMethod: 'manual', createMethodLabel: '人工创建', status: '工费确认中', orderStatus: '未下发',
      urgency: '正常交期', productionRequirements: '正常生产要求', remark: '', quoteDetails: '', syncStatus: 'local_only',
      cadResult: null, sampleResult: null, remakeResult: null, shipped: null, voidStatus: null, voided: false, complete: false,
      cadConfirmedAt: null, sampleConfirmedAt: null, sampleReturnedAt: null, createdAt: '2026-10-24T00:00:00Z',
      handler, salesperson: { unionId: 'on-creator', name: '建单测试' }, quoter: { unionId: 'on-creator', name: '建单测试' }, purchaser: null,
      payload: { workflowEntry: 'labor', needsCadConfirmation: true, needsMold: true, material: 'S925', style: '戒指', orderQuantity: 100 },
      actions: handler ? [] : ['confirm_order'], canEditSalesFields: false, canEditFollowerFields: false, canSeeSupplier: true,
      productImages: [], cadImages: [], sampleImages: [], moldImages: [], workflowEvents: [],
    }
    else if (pathname.endsWith('/comments')) json = { comments: [], records: [], total: 0 }
    return route.fulfill({ json })
  })
  return { posts }
}

async function orderFile(page: Page, role: 'sales' | 'design_dev' | 'quoter') {
  const gridColumns = creationGridColumns(role)
  const gridAttachmentColumns = creationGridAttachmentColumns(role)
  const headers = [...gridColumns.map(({ label }) => label), ...gridAttachmentColumns.filter(({ slot }) => slot !== 'dxfFiles').map(({ label }) => label)]
  const values: Record<string, string> = { SKU: 'NORMAL-ORDER', 业务SKU: 'NORMAL-ORDER', 订单类型: '大货', 是否需要确认CAD: '是', 是否需要确认模具: '是', 紧急程度: '正常交期', 下单数量: '100', 款式: '戒指', 材质: 'S925', 生产要求: '正常生产要求' }
  const workbook = new ExcelJS.Workbook()
  const sheet = workbook.addWorksheet('生产单')
  sheet.addRow(headers)
  sheet.addRow(headers.map((name) => values[name] || ''))
  const base64 = await page.evaluate(() => { const canvas = document.createElement('canvas'); canvas.width = canvas.height = 32; canvas.getContext('2d')!.fillRect(0, 0, 32, 32); return canvas.toDataURL('image/png') })
  const id = workbook.addImage({ base64, extension: 'png' })
  sheet.addImage(id, { tl: { col: headers.indexOf('产品图'), row: 1 }, ext: { width: 32, height: 32 } })
  return { name: 'normal-order.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(await workbook.xlsx.writeBuffer()) }
}

for (const role of ['design_dev', 'quoter']) {
  test(role + ' uses shared production form and stays in labor after follower assignment', async ({ page }, testInfo) => {
    const { posts } = await fixture(page, role, true)
    await page.goto('/labor-fee')
    await expect(page.getByRole('button', { name: '新建生产单', exact: true })).toHaveCount(0)
    await page.getByRole('link', { name: '生产数据', exact: true }).click()
    await page.getByRole('button', { name: '新建生产单', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '新建生产单', exact: true })
    await expect(dialog.getByRole('button', { name: '下载 Excel 模板', exact: true })).toBeVisible()
    await dialog.getByLabel('导入生产单 Excel', { exact: true }).setInputFiles(await orderFile(page, role as 'design_dev' | 'quoter'))
    await expect(dialog.getByLabel('第1行 SKU', { exact: true })).toHaveValue('NORMAL-ORDER')
    await page.screenshot({ path: testInfo.outputPath('shared-production-form.png') })
    await dialog.getByRole('button', { name: '提交生产单', exact: true }).click()
    await expect(page).toHaveURL(new RegExp('production-orders/created-labor'))
    expect(posts).toHaveLength(1)
    expect(posts[0]).toContain('name="productImages"')
    expect(posts[0]).toContain(JSON.stringify({ creationRole: role }).slice(1, -1))
    const progress = page.getByLabel('生产流程进度')
    await expect(progress).toContainText('等待工费审核')
    await expect(progress).not.toContainText('业务确认CAD')
    await page.getByRole('button', { name: '指派跟单员', exact: true }).click()
    const assignment = page.getByRole('dialog', { name: '指派跟单员' })
    await expect(assignment.getByText('订单类型', { exact: true })).toHaveCount(0)
    await assignment.getByRole('button', { name: '跟单员', exact: true }).click()
    await page.getByText('后续跟单员', { exact: true }).click()
    await assignment.getByRole('button', { name: '确认', exact: true }).click()
    await expect(assignment).not.toBeVisible()
    await expect(page.getByLabel('生产流程工作区')).toContainText('工费审核')
    await expect(page.getByRole('button', { name: '指派跟单员', exact: true })).toHaveCount(0)
    await page.screenshot({ path: testInfo.outputPath('labor-entry-detail.png') })
  })

  test(role + ' without gray retains the labor creation entry', async ({ page }) => {
    await fixture(page, role, false)
    await page.goto('/labor-fee')
    await expect(page.getByRole('button', { name: '新建生产单', exact: true })).toBeVisible()
    await expect(page.getByRole('link', { name: '生产数据', exact: true })).toHaveCount(0)
  })
}

test('super admin switches identities and keeps separate drafts', async ({ page }, testInfo) => {
  const { posts } = await fixture(page, ['super_admin', 'sales', 'design_dev', 'quoter'], true)
  await page.goto('/production-orders')
  await page.getByRole('button', { name: '新建生产单', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '新建生产单', exact: true })
  await expect(dialog.getByRole('button', { name: '提交生产单', exact: true })).toBeDisabled()
  await dialog.getByLabel('建单身份', { exact: true }).selectOption('sales')
  await dialog.getByLabel('第1行 业务SKU', { exact: true }).fill('SALES-DRAFT')
  await expect(dialog.getByLabel('第1行售价', { exact: true })).toBeVisible()
  await expect(dialog.getByLabel('第1行单价', { exact: true })).toHaveCount(0)
  await dialog.getByLabel('建单身份', { exact: true }).selectOption('design_dev')
  await dialog.getByLabel('第1行 SKU', { exact: true }).fill('DESIGN-DRAFT')
  await dialog.getByLabel('第1行单价', { exact: true }).fill('3.5')
  await expect(dialog.getByLabel('第1行售价', { exact: true })).toHaveCount(0)
  await expect(dialog.getByLabel('第1行是否需要确认CAD', { exact: true })).toHaveCount(0)
  await expect(dialog.getByLabel('第1行包装图附件单元格', { exact: true })).toBeAttached()
  await dialog.getByLabel('建单身份', { exact: true }).selectOption('quoter')
  await dialog.getByLabel('第1行确认工费', { exact: true }).fill('6')
  await expect(dialog.getByLabel('第1行单价', { exact: true })).toHaveCount(0)
  await expect(dialog.getByLabel('第1行倒模重量', { exact: true })).toBeAttached()
  await dialog.getByLabel('建单身份', { exact: true }).selectOption('design_dev')
  await expect(dialog.getByLabel('第1行 SKU', { exact: true })).toHaveValue('DESIGN-DRAFT')
  await expect(dialog.getByLabel('第1行单价', { exact: true })).toHaveValue('3.5')
  await page.screenshot({ path: testInfo.outputPath('identity-design-fields.png'), animations: 'disabled' })
  await dialog.getByLabel('建单身份', { exact: true }).selectOption('sales')
  await expect(dialog.getByLabel('第1行 业务SKU', { exact: true })).toHaveValue('SALES-DRAFT')
  await dialog.getByLabel('建单身份', { exact: true }).selectOption('quoter')
  await expect(dialog.getByLabel('第1行确认工费', { exact: true })).toHaveValue('6')
  expect(posts).toHaveLength(0)
})
test('design developer with multiple roles has fixed identity and submits design fields', async ({ page }, testInfo) => {
  const { posts } = await fixture(page, ['sales', 'design_dev', 'quoter'], true, ['sales', 'design_dev', 'quoter'])
  await page.goto('/production-orders')
  await page.getByRole('button', { name: '新建生产单', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '新建生产单', exact: true })
  await expect(dialog.getByLabel('建单身份', { exact: true })).toHaveText('设计开发')
  await expect(dialog.getByRole('combobox', { name: '建单身份', exact: true })).toHaveCount(0)
  await expect(dialog).not.toContainText('切换身份分别保留草稿')
  await expect(dialog.getByLabel('第1行单价', { exact: true })).toBeAttached()
  await expect(dialog.getByLabel('第1行售价', { exact: true })).toHaveCount(0)
  await expect(dialog.getByLabel('第1行确认工费', { exact: true })).toHaveCount(0)
  await dialog.getByLabel('导入生产单 Excel', { exact: true }).setInputFiles(await orderFile(page, 'design_dev'))
  await dialog.getByLabel('第1行单价', { exact: true }).fill('3.5')
  await page.screenshot({ path: testInfo.outputPath('fixed-design-identity.png'), animations: 'disabled' })
  await dialog.getByRole('button', { name: '提交生产单', exact: true }).click()
  await expect(page).toHaveURL(/production-orders\/created-labor/)
  expect(posts).toHaveLength(1)
  expect(posts[0]).toContain('"creationRole":"design_dev"')
  expect(posts[0]).toContain('"supplierUnitPrice":"3.5"')
})

test('only server-authorized creation identities appear', async ({ page }) => {
  await fixture(page, ['sales', 'quoter'], true, ['quoter'])
  await page.goto('/production-orders')
  await page.getByRole('button', { name: '新建生产单', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '新建生产单', exact: true })
  await expect(dialog.getByLabel('建单身份', { exact: true })).toHaveText('报价员')
  await expect(dialog.getByLabel('第1行确认工费', { exact: true })).toBeAttached()
  await expect(dialog.getByLabel('第1行售价', { exact: true })).toHaveCount(0)
})
