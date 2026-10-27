import { expect, test } from '@playwright/test'

test.setTimeout(60_000)

for (const grayEnabled of [false, true]) {
  test(`batch quote orders only confirm quote defaults with grayEnabled=${grayEnabled}`, async ({ page }, testInfo) => {
    const requests: unknown[] = []
    const ids = ['recBatchType1', 'recBatchType2']
    await page.route('**/api/**', (route) => {
      const path = new URL(route.request().url()).pathname
      if (path === '/api/auth/me') return route.fulfill({ json: { user: { unionId: 'batch-sales', name: '批量测试', grayEnabled, roles: [{ code: 'sales', name: '业务员' }] } } })
      if (path === '/api/quotes') return route.fulfill({ json: {
        quotes: ids.map((id, index) => ({ feishuRecordId: id, localId: `local-${index}`, businessId: `BJ20261026000${index + 1}`, item: '批量测试戒指', sku: `BATCH-${index}`, style: '戒指', material: 'S925',
          status: '审核通过', salesperson: '批量测试', salespersonUnionId: 'batch-sales', description: '按图制作', image: null, recognitionStatus: '识别成功' })),
        total: 2, summary: { all: 2, businessConfirmation: 0, quoteReview: 0, approved: 2, returned: 0 },
      } })
      if (path === '/api/production-orders/batch/preview') return route.fulfill({ json: { eligible: ids.slice(0, 1), excludedCount: 1 } })
      if (path === '/api/production-orders/batch') {
        requests.push(route.request().postDataJSON())
        expect(route.request().headers()['idempotency-key']).toBeTruthy()
        return route.fulfill({ json: { created: 1, failed: 0, results: [{ recordId: ids[0], ok: true }] } })
      }
      return route.fulfill({ json: { users: [], records: [], notifications: [], unreadCount: 0, fields: [], policies: [] } })
    })
    await page.goto('/quotes')
    await page.getByRole('checkbox', { name: '选择当前页报价', exact: true }).check()
    await page.getByRole('button', { name: '批量下单', exact: true }).click()
    const form = page.getByRole('dialog', { name: '确认批量创建生产单', exact: true })
    await expect(form).toContainText('已排除 1 条')
    await expect(form).not.toContainText('自动带入各关联报价')
    await expect(form).not.toContainText('由业务员在「业务指派跟单」环节补充')
    await expect(form.getByRole('radiogroup')).toHaveCount(0)
    await expect(form.locator('input, select, textarea')).toHaveCount(0)
    await form.getByRole('button', { name: '取消', exact: true }).click()
    await expect(form).toHaveCount(0)
    expect(requests).toHaveLength(0)
    await page.getByRole('button', { name: '批量下单', exact: true }).click()
    await expect(form).toBeVisible()
    await page.screenshot({ path: testInfo.outputPath('batch-production-quote-defaults.png'), fullPage: true })
    await form.getByRole('button', { name: '确认创建 1 条', exact: true }).click()
    await expect.poll(() => requests.length).toBe(1)
    expect(requests[0]).toEqual({ recordIds: ids.slice(0, 1) })
    await expect(form).toHaveCount(0)
  })
}

for (const orderType of ['样品', '大货']) {
  test(`deferred batch choices are completed at assignment for ${orderType}`, async ({ page }, testInfo) => {
    const requests: Array<Record<string, unknown>> = []
    let failOnce = true
    const detail = {
      id: 'po-deferred-batch', feishuRecordId: null, sku: 'BATCH-SKU', image: null,
      createMethod: 'quote_system', createMethodLabel: '系统创建', orderType: null as string | null, status: '待指派跟单员',
      cadResult: null, sampleResult: null, remakeResult: null, shipped: null, voidStatus: null,
      cadConfirmedAt: null, sampleConfirmedAt: null, sampleReturnedAt: null, voided: false, complete: false,
      handler: null, salesperson: { unionId: 'batch-sales', name: '批量测试' }, urgency: null, remark: null,
      productionRequirements: '关联报价生产要求', quoteDetails: '采购成本：12', createdAt: '2026-10-27T08:00:00Z', syncStatus: 'local_only',
      actions: ['confirm_order'], canEditSalesFields: true, canEditFollowerFields: false, canSeeSupplier: false,
      payload: { orderType: [], workflowChoicesDeferred: true }, productImages: [], cadImages: [], sampleImages: [], moldImages: [], workflowEvents: [],
    }
    await page.route('**/api/**', async (route) => {
      const path = new URL(route.request().url()).pathname
      if (path === '/api/auth/me') return route.fulfill({ json: { user: { unionId: 'batch-sales', name: '批量测试', grayEnabled: true, roles: [{ code: 'sales', name: '业务员' }] } } })
      if (path === '/api/production-orders/handlers') return route.fulfill({ json: { users: [{ unionId: 'batch-follow', name: '后续跟单员' }] } })
      if (path.endsWith('/po-deferred-batch/actions')) {
        const body = route.request().postDataJSON() as Record<string, unknown>
        requests.push(body)
        if (failOnce) { failOnce = false; return route.fulfill({ status: 503, json: { error: 'database_not_configured' } }) }
        detail.orderType = String(body.orderType)
        detail.status = body.needsCadConfirmation ? '待提交CAD' : '待确认供应商'
        detail.actions = []
        detail.canEditSalesFields = false
        return route.fulfill({ json: { id: detail.id } })
      }
      if (path === '/api/production-workspace/po-deferred-batch') return route.fulfill({ json: detail })
      return route.fulfill({ json: { users: [], records: [], comments: [], notifications: [], unreadCount: 0, fields: [], policies: [] } })
    })
    await page.goto('/production-orders/po-deferred-batch')
    const assignment = page.getByRole('region', { name: '指派跟单员', exact: true })
    await expect(assignment).toBeVisible({ timeout: 15_000 })
    const submit = page.getByRole('button', { name: '确认', exact: true })
    await expect(assignment.getByRole('radiogroup', { name: '订单类型', exact: true }).getByRole('radio', { checked: true })).toHaveCount(0)
    await assignment.getByRole('button', { name: '跟单员', exact: true }).click()
    await page.getByRole('listbox', { name: '跟单员', exact: true }).getByText('后续跟单员', { exact: true }).click()
    await submit.click()
    await expect(assignment.getByRole('alert')).toContainText('请选择订单类型')
    await assignment.getByRole('radiogroup', { name: '订单类型', exact: true }).getByRole('radio', { name: '大货', exact: true }).click()
    await submit.click()
    await expect(assignment.getByRole('alert')).toContainText('请选择是否需要确认 CAD')
    await assignment.getByRole('radiogroup', { name: '是否需要确认 CAD', exact: true }).getByRole('radio', { name: orderType === '样品' ? '需要' : '不需要', exact: true }).click()
    await submit.click()
    await expect(assignment.getByRole('alert')).toContainText('请选择是否需要确认模具')
    expect(requests).toHaveLength(0)
    await assignment.getByRole('radiogroup', { name: '是否需要确认模具', exact: true }).getByRole('radio', { name: '需要', exact: true }).click()
    if (orderType === '样品') {
      await assignment.getByRole('radiogroup', { name: '订单类型', exact: true }).getByRole('radio', { name: '样品', exact: true }).click()
      await expect(assignment.getByRole('radiogroup', { name: '是否需要确认模具', exact: true })).toHaveCount(0)
    }
    await page.screenshot({ path: testInfo.outputPath(`deferred-assignment-${orderType}.png`), fullPage: true })
    await submit.click()
    await expect.poll(() => requests.length).toBe(1)
    await expect(page.getByRole('alert').first()).toBeVisible()
    await expect(submit).toBeEnabled()
    await expect(assignment.getByRole('radiogroup', { name: '订单类型', exact: true }).getByRole('radio', { name: orderType, exact: true })).toBeChecked()
    await submit.click()
    await expect.poll(() => requests.length).toBe(2)
    expect(requests[0]).toEqual({ action: 'confirm_order', orderType, handlerId: 'batch-follow', urgency: '正常交期', orderQuantity: 1, needsCadConfirmation: orderType === '样品', needsMold: orderType === '大货' })
    expect(requests[1]).toEqual(requests[0])
    await expect(assignment).toHaveCount(0)
    await expect(page.getByLabel('生产流程工作区')).toContainText(orderType === '样品' ? '跟单提交CAD' : '跟单确认供应商')
  })
}
