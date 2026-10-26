import { expect, test } from '@playwright/test'

for (const orderType of ['样品', '大货']) {
  test(`batch quote orders require type and workflow choices before creating ${orderType}`, async ({ page }, testInfo) => {
    const requests: Array<{ recordIds: string[]; order: Record<string, unknown> }> = []
    const ids = ['recBatchType1', 'recBatchType2']
    await page.route('**/api/**', (route) => {
      const path = new URL(route.request().url()).pathname
      if (path === '/api/auth/me') return route.fulfill({ json: { user: { unionId: 'batch-sales', name: '批量测试', grayEnabled: true, roles: [{ code: 'sales', name: '业务员' }] } } })
      if (path === '/api/quotes') return route.fulfill({ json: {
        quotes: ids.map((id, index) => ({ feishuRecordId: id, localId: `local-${index}`, businessId: `BJ20261026000${index + 1}`, item: '批量测试戒指', sku: `BATCH-${index}`, style: '戒指', material: 'S925',
          status: '审核通过', salesperson: '批量测试', salespersonUnionId: 'batch-sales', description: '按图制作', image: null, recognitionStatus: '识别成功' })),
        total: 2, summary: { all: 2, businessConfirmation: 0, quoteReview: 0, approved: 2, returned: 0 },
      } })
      if (path === '/api/production-orders/batch/preview') return route.fulfill({ json: { eligible: ids, excludedCount: 0 } })
      if (path === '/api/production-orders/batch') {
        requests.push(route.request().postDataJSON())
        expect(route.request().headers()['idempotency-key']).toBeTruthy()
        return route.fulfill({ json: { created: 2, failed: 0, results: ids.map((recordId) => ({ recordId, ok: true })) } })
      }
      return route.fulfill({ json: { users: [], records: [], notifications: [], unreadCount: 0, fields: [], policies: [] } })
    })
    await page.goto('/quotes')
    await page.getByRole('checkbox', { name: '选择当前页报价', exact: true }).check()
    await expect(page.getByRole('checkbox', { name: '选择报价 BJ202610260001', exact: true })).toBeChecked()
    await expect(page.getByRole('checkbox', { name: '选择报价 BJ202610260002', exact: true })).toBeChecked()
    await page.getByRole('button', { name: '批量下单', exact: true }).click()
    const form = page.getByRole('dialog', { name: '确认批量创建生产单', exact: true })
    const submit = form.getByRole('button', { name: '确认创建 2 条', exact: true })
    await expect(form).toContainText('类型或流程不同的报价请分批创建')
    await submit.click()
    await expect(form.getByRole('alert')).toContainText('请选择订单类型')
    expect(requests).toHaveLength(0)
    await form.getByRole('radiogroup', { name: '订单类型', exact: true }).getByRole('radio', { name: '大货', exact: true }).click()
    await submit.click()
    await expect(form.getByRole('alert')).toContainText('请选择是否需要确认 CAD')
    await form.getByRole('radiogroup', { name: '是否需要确认 CAD', exact: true }).getByRole('radio', { name: '不需要', exact: true }).click()
    await submit.click()
    await expect(form.getByRole('alert')).toContainText('请选择是否需要确认模具')
    expect(requests).toHaveLength(0)
    await form.getByRole('radiogroup', { name: '是否需要确认模具', exact: true }).getByRole('radio', { name: '需要', exact: true }).click()
    if (orderType === '样品') {
      await form.getByRole('radiogroup', { name: '订单类型', exact: true }).getByRole('radio', { name: '样品', exact: true }).click()
      await expect(form.getByRole('radiogroup', { name: '是否需要确认模具', exact: true })).toHaveCount(0)
    }
    await page.screenshot({ path: testInfo.outputPath('batch-production-required-fields.png'), fullPage: true })
    await submit.click()
    await expect.poll(() => requests.length).toBe(1)
    expect(requests[0]).toEqual({ recordIds: ids, order: { orderType: [orderType], needsCadConfirmation: false, needsMold: orderType === '大货' } })
  })
}
