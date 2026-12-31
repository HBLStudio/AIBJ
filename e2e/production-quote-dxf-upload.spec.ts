import { expect, test } from '@playwright/test'

test('quote creation DXF picker accepts any file type and drag uploads', async ({ page }, testInfo) => {
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/auth/me') return route.fulfill({ json: { user: { unionId: 'sales-dxf', name: '业务测试', grayEnabled: true, roles: [{ code: 'sales', name: '业务员' }] } } })
    if (path === '/api/quotes') return route.fulfill({ json: { quotes: [{ feishuRecordId: 'quote-dxf', localId: 'quote-dxf', item: '上传测试', sku: 'DXF-TEST', style: '戒指', material: 'S925', status: '审核通过', canCopy: true, salespersonUnionId: 'sales-dxf', salesperson: '业务测试', description: '生产要求', image: null }], total: 1, summary: { all: 1, businessConfirmation: 0, quoteReview: 0, approved: 1, returned: 0 } } })
    if (path === '/api/production-orders/defaults') return route.fulfill({ json: { sku: 'DXF-TEST', productImages: [], productionRequirements: '生产要求' } })
    return route.fulfill({ json: { users: [], records: [], notifications: [], unreadCount: 0, fields: [], policies: [] } })
  })
  await page.goto('/quotes')
  await page.getByRole('button', { name: '按此报价创建生产单', exact: true }).click()
  const form = page.getByRole('dialog', { name: '创建生产单', exact: true })
  const inputs = form.locator('input[type="file"]')
  await expect(inputs).toHaveCount(4)
  const dxf = form.getByLabel('选择镭射 DXF 文件', { exact: true })
  await expect(dxf).not.toHaveAttribute('accept')
  for (const input of [inputs.nth(0), inputs.nth(1), inputs.nth(2)]) {
    await expect(input).toHaveAttribute('accept', 'image/*')
    await input.setInputFiles({ name: 'invalid.pdf', mimeType: 'application/pdf', buffer: Buffer.from('pdf') })
    await expect(form.getByRole('alert')).toContainText('产品图片、CAD图和LOGO图仅支持图片文件')
  }
  await dxf.setInputFiles(Array.from({ length: 11 }, (_, i) => ({ name: `file-${i}.pdf`, mimeType: 'application/pdf', buffer: Buffer.from('pdf') })))
  await expect(form.getByRole('alert')).toContainText('每类附件最多 10 个')
  await dxf.setInputFiles([
    { name: 'drawing.pdf', mimeType: 'application/pdf', buffer: Buffer.from('pdf') },
    { name: 'logo.ai', mimeType: 'application/postscript', buffer: Buffer.from('ai') },
    { name: 'README', mimeType: 'application/octet-stream', buffer: Buffer.from('drawing') },
  ])
  await dxf.locator('..').evaluate((target) => {
    const dataTransfer = new DataTransfer()
    dataTransfer.items.add(new File(['zip'], 'archive.zip', { type: 'application/zip' }))
    target.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }))
  })
  for (const name of ['drawing.pdf', 'logo.ai', 'README', 'archive.zip']) await expect(form.getByText(name, { exact: true })).toBeVisible()
  await expect(form.getByRole('alert')).toHaveCount(0)
  await page.screenshot({ path: testInfo.outputPath('quote-dxf-any-files.png'), fullPage: true })
})
