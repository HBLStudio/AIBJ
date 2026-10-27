import { expect, test } from '@playwright/test'

test.setTimeout(60_000)

for (const existing of ['customerLogos', 'dxfFiles'] as const) {
  test(`assignment attachment boxes align when only ${existing} has saved files`, async ({ page }, info) => {
    const detail = {
      id: 'attachment-layout', feishuRecordId: null, sku: 'LAYOUT-SKU', image: null, createMethod: 'manual', orderType: '大货',
      status: '待指派跟单员', urgency: '正常交期', voided: false, complete: false, handler: null, salesperson: { unionId: 'layout-sales', name: '测试业务员' },
      actions: ['confirm_order'], canEditSalesFields: true, canEditFollowerFields: false, payload: { orderQuantity: 1, needsCadConfirmation: false, needsMold: false },
      productImages: [], cadImages: [], sampleImages: [], moldImages: [], workflowEvents: [],
      customerLogos: [], dxfFiles: [],
      [existing]: [{ fileToken: 'saved-file', name: '客户已经保存的附件名称用于检查超长文本不会撑开上传区域_' + 'file_'.repeat(12) + (existing === 'customerLogos' ? '.png' : '.dxf'), url: '/api/layout-attachment' }],
    }
    await page.route('**/api/**', (route) => {
      const path = new URL(route.request().url()).pathname
      if (path === '/api/auth/me') return route.fulfill({ json: { user: { unionId: 'layout-sales', name: '测试业务员', grayEnabled: true, roles: [{ code: 'sales', name: '业务员' }] } } })
      if (path === '/api/production-workspace/attachment-layout') return route.fulfill({ json: detail })
      if (path === '/api/layout-attachment') return route.fulfill({ contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aXcAAAAASUVORK5CYII=', 'base64') })
      return route.fulfill({ json: { users: [], records: [], comments: [], notifications: [], unreadCount: 0 } })
    })
    await page.goto('/production-orders/attachment-layout')
    const form = page.getByRole('region', { name: '指派跟单员', exact: true })
    await expect(form).toBeVisible({ timeout: 15_000 })
    const logo = form.getByLabel('客户 Logo', { exact: true }).locator('..')
    const dxf = form.getByLabel('镭射 DXF 文件', { exact: true }).locator('..')
    const aligned = async () => {
      const a = await logo.boundingBox(), b = await dxf.boundingBox()
      expect(a).not.toBeNull(); expect(b).not.toBeNull()
      expect(Math.abs(a!.y - b!.y)).toBeLessThanOrEqual(1)
      expect(Math.abs(a!.height - b!.height)).toBeLessThanOrEqual(1)
      const saved = await form.getByRole('list', { name: existing === 'customerLogos' ? '已保存的客户 Logo' : '已保存的镭射 DXF 文件', exact: true }).locator('li').first().boundingBox()
      expect(saved).not.toBeNull()
      expect(saved!.y).toBeGreaterThanOrEqual((existing === 'customerLogos' ? a! : b!).y + a!.height)
      expect(saved!.x + saved!.width).toBeLessThanOrEqual((existing === 'customerLogos' ? a! : b!).x + a!.width + 1)
    }
    await aligned()
    await form.getByLabel('客户 Logo', { exact: true }).setInputFiles({ name: 'pending-logo.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aXcAAAAASUVORK5CYII=', 'base64') })
    await aligned()
    await logo.evaluate((element) => element.scrollIntoView({ block: 'center' }))
    await page.screenshot({ path: info.outputPath('attachment-boxes-aligned.png') })
  })
}
