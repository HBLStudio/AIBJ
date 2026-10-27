import { expect, test } from '@playwright/test'

test('assignment completes business details and retries without uploading attachments twice', async ({ page }, testInfo) => {
  const saves: string[] = []
  const actions: unknown[] = []
  const detail = {
    id: 'po-assignment-details', feishuRecordId: null, sku: 'QUOTE-SKU', image: null, createMethod: 'quote_system', createMethodLabel: '系统创建',
    orderType: '样品', status: '待指派跟单员', cadResult: null, sampleResult: null, remakeResult: null, shipped: null, voidStatus: null,
    cadConfirmedAt: null, sampleConfirmedAt: null, sampleReturnedAt: null, voided: false, complete: false, handler: null,
    salesperson: { unionId: 'sales-details', name: '业务测试' }, urgency: '正常交期', remark: null, productionRequirements: '报价要求', quoteDetails: '报价明细',
    createdAt: '2026-10-27T08:00:00Z', syncStatus: 'local_only', actions: ['confirm_order'], canEditSalesFields: true, canEditFollowerFields: false,
    payload: { orderQuantity: 1, mabangOrder: 'MB-OLD', expectedQuantity: 0, salePrice: 0, saleCurrency: 'EUR', customerVersionFee: 0, remark: '原备注', quoteId: 'quote-source', style: '戒指', material: 'S925' } as Record<string, unknown>,
    customerLogos: [] as Array<{ fileToken: string; name: string; url: string }>, dxfFiles: [] as Array<{ fileToken: string; name: string; url: string }>, productImages: [], cadImages: [], sampleImages: [], moldImages: [], workflowEvents: [],
  }
  await page.route('**/api/**', async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (path === '/api/auth/me') return route.fulfill({ json: { user: { unionId: 'sales-details', name: '业务测试', grayEnabled: true, roles: [{ code: 'sales', name: '业务员' }] } } })
    if (path === '/api/production-orders/handlers') return route.fulfill({ json: { users: [{ unionId: 'follow-details', name: '跟单测试' }] } })
    if (path === '/api/production-workspace/po-assignment-details' && request.method() === 'PATCH') {
      const raw = request.postData() || ''
      saves.push(raw)
      if (saves.length === 1) return route.fulfill({ status: 503, json: { error: 'database_not_configured' } })
      const value = raw.split('name="payload"\r\n\r\n')[1].split('\r\n--')[0]
      Object.assign(detail.payload, JSON.parse(value))
      detail.customerLogos = [{ fileToken: 'logo-saved', name: 'client-logo.png', url: '/api/logo-saved' }]
      detail.dxfFiles = [{ fileToken: 'dxf-saved', name: 'client-design.pdf', url: '/api/dxf-saved' }]
      return route.fulfill({ json: { ok: true } })
    }
    if (path === '/api/production-workspace/po-assignment-details/actions') {
      actions.push(request.postDataJSON())
      if (actions.length === 1) return route.fulfill({ status: 503, json: { error: 'database_not_configured' } })
      detail.status = '待提交CAD'; detail.actions = []; detail.canEditSalesFields = false
      return route.fulfill({ json: { id: detail.id } })
    }
    if (path === '/api/production-workspace/po-assignment-details') return route.fulfill({ json: detail })
    return route.fulfill({ json: { users: [], records: [], comments: [], notifications: [], unreadCount: 0, fields: [], policies: [] } })
  })
  await page.goto('/production-orders/po-assignment-details')
  const form = page.getByRole('region', { name: '指派跟单员', exact: true })
  await expect(form).toBeVisible({ timeout: 15_000 })
  await expect(form.getByRole('region', { name: '关联报价', exact: true })).toContainText('quote-source')
  for (const name of ['订单信息', '流程与费用', '生产说明', '附件']) await expect(form.getByRole('heading', { name, exact: true })).toBeVisible()
  for (const text of [
    '先确定生产类型和交期，再填写数量',
    '流程节点和客户费用分开填写，避免误解字段关系',
    '选择负责的跟单员；已确定的流程选项保留原值',
    '金额均为选填，售价单位可单独切换',
    '生产要求会随生产单传递给后续处理人员',
    '产品图片、Logo 和 DXF 按需补充，支持拖入或粘贴',
    '保留已有产品图，也可补充新图片',
    '最多 10 个图片文件',
    '最多 10 个 .dxf 文件',
  ]) {
    await expect(form.getByText(text, { exact: true })).toHaveCount(0)
  }
  await expect(form.getByText(/产品图片和客户 Logo 仅支持图片/)).toHaveCount(0)
  await expect(form.getByLabel('业务 SKU', { exact: true })).toHaveAttribute('placeholder', '选填')
  await expect(form.getByLabel('报价明细', { exact: true })).toHaveAttribute('placeholder', '选填')
  await expect(form.getByLabel('报价明细', { exact: true })).toHaveValue('报价明细')
  await expect(form.getByLabel('马帮订单', { exact: true })).toHaveValue('MB-OLD')
  await expect(form.getByLabel('预计大货数量', { exact: true })).toHaveValue('0')
  await expect(form.getByLabel('售价（EUR）', { exact: true })).toHaveValue('0')
  await expect(form.getByLabel('收取客户的版费（RMB）', { exact: true })).toHaveValue('0')
  await expect(form.getByLabel('备注', { exact: true })).toHaveValue('原备注')
  await form.getByRole('button', { name: '跟单员', exact: true }).click()
  await page.getByRole('listbox', { name: '跟单员', exact: true }).getByText('跟单测试', { exact: true }).click()
  await form.getByLabel('预计大货数量', { exact: true }).fill('-1')
  const confirm = page.getByRole('button', { name: '确认', exact: true })
  await confirm.click()
  await expect(form.getByRole('alert')).toContainText('预计大货数量必须是不小于 0')
  expect(saves).toHaveLength(0)
  await form.getByLabel('马帮订单', { exact: true }).fill('MB-NEW')
  await form.getByLabel('预计大货数量', { exact: true }).fill('250')
  await form.getByLabel('售价单位', { exact: true }).selectOption('USD')
  await form.getByLabel('售价（USD）', { exact: true }).fill('12.5')
  await form.getByLabel('收取客户的版费（RMB）', { exact: true }).fill('20')
  await form.getByLabel('备注', { exact: true }).fill('客户要求刻字')
  await form.getByLabel('报价明细', { exact: true }).fill('业务核对后的报价明细')
  await form.getByLabel('产品图片', { exact: true }).setInputFiles({ name: 'product.png', mimeType: 'image/png', buffer: Buffer.from('product') })
  await form.getByLabel('客户 Logo', { exact: true }).setInputFiles({ name: 'client-logo.png', mimeType: 'image/png', buffer: Buffer.from('logo') })
  const dxfInput = form.getByLabel('镭射 DXF 文件', { exact: true })
  await expect(dxfInput).not.toHaveAttribute('accept')
  await expect(form).not.toContainText('DXF 仅支持 .dxf')
  await dxfInput.setInputFiles([
    { name: 'client-design.pdf', mimeType: 'application/pdf', buffer: Buffer.from('pdf') },
    { name: 'client-logo.ai', mimeType: 'application/postscript', buffer: Buffer.from('ai') },
    { name: 'README', mimeType: 'application/octet-stream', buffer: Buffer.from('drawing') },
  ])
  for (const name of ['client-design.pdf', 'client-logo.ai', 'README']) await expect(form.getByRole('button', { name: `移除 ${name}`, exact: true })).toBeVisible()
  await page.screenshot({ path: testInfo.outputPath('assignment-all-business-details.png'), fullPage: true })
  await confirm.click()
  await expect.poll(() => saves.length).toBe(1)
  await expect(confirm).toBeEnabled()
  expect(actions).toHaveLength(0)
  await expect(form.getByLabel('马帮订单', { exact: true })).toHaveValue('MB-NEW')
  await expect(form.getByRole('button', { name: '移除 client-design.pdf', exact: true })).toBeVisible()
  await confirm.click()
  await expect.poll(() => actions.length).toBe(1)
  await expect(confirm).toBeEnabled()
  await expect(form.getByRole('button', { name: '移除 client-design.pdf', exact: true })).toHaveCount(0)
  await expect(form.getByRole('link', { name: 'client-design.pdf', exact: true })).toBeVisible()
  await confirm.click()
  await expect.poll(() => actions.length).toBe(2)
  await expect(form).toHaveCount(0)
  expect(saves).toHaveLength(2)
  for (const raw of saves) for (const name of ['client-design.pdf', 'client-logo.ai', 'README']) expect(raw).toContain(`filename="${name}"`)
  for (const raw of saves) { expect(raw).toContain('name="productImages"'); expect(raw).toContain('name="customerLogos"'); expect(raw).toContain('name="dxfFiles"') }
  expect(detail.payload).toMatchObject({ mabangOrder: 'MB-NEW', expectedQuantity: '250', salePrice: '12.5', saleCurrency: 'USD', customerVersionFee: '20', remark: '客户要求刻字', quoteDetails: '业务核对后的报价明细' })
})
