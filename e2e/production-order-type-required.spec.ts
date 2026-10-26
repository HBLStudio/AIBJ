import { expect, test } from '@playwright/test'

for (const grayEnabled of [false, true]) {
  test(`quote create requires an explicit order type with grayEnabled=${grayEnabled}`, async ({ page }) => {
    let creates = 0
    await page.route('**/api/**', (route) => {
      const path = new URL(route.request().url()).pathname
      if (path === '/api/auth/me') return route.fulfill({ json: { user: { unionId: 'type-sales', name: '类型测试', grayEnabled, roles: [{ code: 'sales', name: '业务员' }] } } })
      if (path === '/api/quotes') return route.fulfill({ json: {
        quotes: [{ businessId: 'BJ202610260001', feishuRecordId: 'recTypeTest', localId: 'type-local', item: '测试戒指', sku: 'TYPE-TEST', style: '戒指', material: 'S925', status: '审核通过',
          salesperson: '类型测试', salespersonUnionId: 'type-sales', description: '按图制作', image: null, recognitionStatus: '识别成功' }],
        total: 1, summary: { all: 1, businessConfirmation: 0, quoteReview: 0, approved: 1, returned: 0 },
      } })
      if (path === '/api/production-orders/defaults') return route.fulfill({ json: { sku: 'TYPE-TEST', productionRequirements: '按图制作', quoteDetails: '' } })
      if (path === '/api/quotes/recTypeTest/production-orders') {
        creates++
        return route.fulfill({ status: 201, json: { orderId: 'type-created' } })
      }
      return route.fulfill({ json: { users: [], records: [], notifications: [], unreadCount: 0, fields: [], policies: [] } })
    })
    await page.goto('/quotes')
    await page.getByRole('button', { name: '创建生产单', exact: true }).click()
    const form = page.getByRole('dialog', { name: '创建生产单' })
    await expect(form).toContainText('BJ202610260001')
    await expect(form).not.toContainText('recTypeTest')
    const typeField = form.locator('[data-production-field=orderType]')
    await expect(typeField.locator('legend')).toContainText('*')
    await form.getByRole('radiogroup', { name: '是否需要确认 CAD', exact: true }).getByRole('radio', { name: '不需要', exact: true }).click()
    await form.getByRole('button', { name: '创建生产单', exact: true }).click()
    await expect(form.getByRole('alert')).toContainText('请选择订单类型')
    await expect(typeField).toContainText('请选择订单类型')
    expect(creates).toBe(0)
    if (!grayEnabled) {
      await form.getByRole('radiogroup', { name: '订单类型', exact: true }).getByRole('radio', { name: '样品', exact: true }).click()
      await form.getByRole('button', { name: '创建生产单', exact: true }).click()
      await expect.poll(() => creates).toBe(1)
    }
  })
}
