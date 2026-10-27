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
    payload: { orderQuantity: 1, mabangOrder: 'MB-OLD', expectedQuantity: 0, salePrice: 0, saleCurrency: 'EUR', customerVersionFee: 0, remark: '原备注' } as Record<string, unknown>,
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
      detail.dxfFiles = [{ fileToken: 'dxf-saved', name: 'client-design.dxf', url: '/api/dxf-saved' }]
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
  await form.getByLabel('客户 Logo', { exact: true }).setInputFiles({ name: 'client-logo.png', mimeType: 'image/png', buffer: Buffer.from('logo') })
  await form.getByLabel('镭射 DXF 文件', { exact: true }).setInputFiles({ name: 'client-design.dxf', mimeType: 'application/dxf', buffer: Buffer.from('dxf') })
  await page.screenshot({ path: testInfo.outputPath('assignment-all-business-details.png'), fullPage: true })
  await confirm.click()
  await expect.poll(() => saves.length).toBe(1)
  await expect(confirm).toBeEnabled()
  expect(actions).toHaveLength(0)
  await expect(form.getByLabel('马帮订单', { exact: true })).toHaveValue('MB-NEW')
  await expect(form.getByRole('button', { name: '移除 client-design.dxf', exact: true })).toBeVisible()
  await confirm.click()
  await expect.poll(() => actions.length).toBe(1)
  await expect(confirm).toBeEnabled()
  await expect(form.getByRole('button', { name: '移除 client-design.dxf', exact: true })).toHaveCount(0)
  await expect(form.getByRole('link', { name: 'client-design.dxf', exact: true })).toBeVisible()
  await confirm.click()
  await expect.poll(() => actions.length).toBe(2)
  await expect(form).toHaveCount(0)
  expect(saves).toHaveLength(2)
  for (const raw of saves) { expect(raw).toContain('name="customerLogos"'); expect(raw).toContain('name="dxfFiles"') }
  expect(detail.payload).toMatchObject({ mabangOrder: 'MB-NEW', expectedQuantity: '250', salePrice: '12.5', saleCurrency: 'USD', customerVersionFee: '20', remark: '客户要求刻字' })
})
