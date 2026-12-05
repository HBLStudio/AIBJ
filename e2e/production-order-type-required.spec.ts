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
    for (const text of [
      '填写基础信息、流程选项和生产资料后提交',
      '先确定生产类型和交期，再填写数量',
      '流程节点和客户费用分开填写，避免误解字段关系',
      '选择后会影响生产单的后续节点',
      '金额均为选填，售价单位可单独切换',
      '生产要求会随生产单传递给后续处理人员',
      '产品图片为必需资料；Logo 和 DXF 按需上传，支持拖入或粘贴',
      '创建后由业务员在生产数据工作台选择跟单员并提交。',
      '原报价图片可保留或删除',
      '最多 10 个图片文件',
      '最多 10 个 .dxf 文件',
      '也可在此区域粘贴',
    ]) {
      await expect(form.getByText(text, { exact: true })).toHaveCount(0)
    }
    await expect(form.getByLabel('业务 SKU', { exact: true })).toHaveAttribute('placeholder', '选填')
    await expect(form.getByLabel('报价明细', { exact: true })).toHaveAttribute('placeholder', '选填')
    await expect(form).toContainText('BJ202610260001')
    await expect(form).not.toContainText('recTypeTest')
    const typeField = form.locator('[data-production-field=orderType]')
    await expect(typeField.locator('legend')).toContainText('*')
    await form.getByRole('button', { name: '创建生产单', exact: true }).click()
    await expect(form.getByRole('alert')).toContainText('请选择订单类型')
    await expect(typeField).toContainText('请选择订单类型')
    expect(creates).toBe(0)
    if (!grayEnabled) {
      await form.getByRole('radiogroup', { name: '订单类型', exact: true }).getByRole('radio', { name: '样品', exact: true }).click()
      await form.getByRole('radiogroup', { name: '需要确认CAD图', exact: true }).getByRole('radio', { name: '不需要', exact: true }).click()
      await form.getByRole('button', { name: '创建生产单', exact: true }).click()
      await expect(form.getByRole('alert')).toContainText('请选择是否需要提供产品影像')
      expect(creates).toBe(0)
      await form.getByRole('radiogroup', { name: '是否需要提供产品影像', exact: true }).getByRole('radio', { name: '不需要', exact: true }).click()
      await form.getByRole('button', { name: '创建生产单', exact: true }).click()
      await expect.poll(() => creates).toBe(1)
    }
  })
}
