import { expect, test } from '@playwright/test'

test('assignment saved images use shared hover and click previews', async ({ page }) => {
  const detail = {
    id: 'po-image-preview', feishuRecordId: null, sku: 'SKU-IMAGE', image: null, createMethod: 'quote_system', createMethodLabel: '系统创建',
    orderType: '样品', status: '待指派跟单员', cadResult: null, sampleResult: null, remakeResult: null, shipped: null, voidStatus: null,
    cadConfirmedAt: null, sampleConfirmedAt: null, sampleReturnedAt: null, voided: false, complete: false, handler: null,
    salesperson: { unionId: 'sales-preview', name: '业务测试' }, urgency: '正常交期', remark: null, productionRequirements: '', quoteDetails: '',
    createdAt: '2026-10-27T08:00:00Z', syncStatus: 'local_only', actions: ['confirm_order'], canEditSalesFields: true, canEditFollowerFields: false,
    payload: { orderQuantity: 1 },
    productImages: [{ fileToken: 'product-image', name: 'product-image.png', url: '/api/product-image.png' }],
    customerLogos: [{ fileToken: 'customer-logo', name: 'customer-logo.png', url: '/api/customer-logo.png' }],
    dxfFiles: [{ fileToken: 'laser-dxf', name: 'laser.dxf', url: '/api/laser.dxf' }],
    cadImages: [], sampleImages: [], moldImages: [], workflowEvents: [],
  }

  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/auth/me') return route.fulfill({ json: { user: { unionId: 'sales-preview', name: '业务测试', grayEnabled: true, roles: [{ code: 'sales', name: '业务员' }] } } })
    if (path === '/api/production-workspace/po-image-preview') return route.fulfill({ json: detail })
    if (path.endsWith('.png')) return route.fulfill({ status: 200, contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/SuoAAAAASUVORK5CYII=', 'base64') })
    return route.fulfill({ json: { users: [], records: [], comments: [], notifications: [], unreadCount: 0, fields: [], policies: [] } })
  })

  await page.goto('/production-orders/po-image-preview')
  const form = page.getByRole('region', { name: '指派跟单员', exact: true })
  await expect(form).toBeVisible({ timeout: 15_000 })
  for (const [name, url] of [['product-image.png', '/api/product-image.png'], ['customer-logo.png', '/api/customer-logo.png']]) {
    const image = form.getByRole('button', { name: `放大查看 ${name}`, exact: true })
    await image.hover()
    await expect(page.locator('[data-image-hover-preview] img')).toHaveAttribute('src', url)
    await image.click()
    const viewer = page.getByRole('dialog', { name: '图片预览', exact: true })
    await expect(viewer.locator('img')).toHaveAttribute('src', url)
    await viewer.getByRole('button', { name: '关闭图片预览', exact: true }).click()
  }
  await expect(form.getByRole('link', { name: 'laser.dxf', exact: true })).toBeVisible()
})
