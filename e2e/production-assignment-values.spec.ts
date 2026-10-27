import { expect, test, type Page } from '@playwright/test'

test.setTimeout(60_000)

async function fixture(page: Page, quantity: number | string = 30) {
  const detail = {
    id: 'assignment-values', feishuRecordId: null, sku: 'GSE2368-S-0.2Gold', image: null,
    createMethod: 'manual', createMethodLabel: '人工创建', orderType: '大货', status: '待指派跟单员',
    urgency: '紧急', productionRequirements: '按已确认资料制作', remark: null, quoteDetails: null,
    cadResult: null, sampleResult: null, remakeResult: null, shipped: null, voidStatus: null,
    voided: false, complete: false, handler: null, salesperson: { unionId: 'values-sales', name: '测试业务员' },
    syncStatus: 'local_only', payload: { orderQuantity: quantity, needsCadConfirmation: false, needsMold: false },
    actions: ['confirm_order'], canEditSalesFields: true, canEditFollowerFields: false,
    productImages: [], cadImages: [], sampleImages: [], moldImages: [], workflowEvents: [],
  }
  const bodies: Record<string, unknown>[] = []
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/auth/me') return route.fulfill({ json: { user: { unionId: 'values-sales', name: '测试业务员', grayEnabled: true, roles: [{ code: 'sales', name: '业务员' }] } } })
    if (path === '/api/production-orders/handlers') return route.fulfill({ json: { users: [{ unionId: 'values-follower', name: '测试跟单员' }] } })
    if (path.endsWith('/assignment-values/actions')) {
      bodies.push(route.request().postDataJSON() as Record<string, unknown>)
      return route.fulfill({ status: 503, json: { error: 'service_unavailable' } })
    }
    if (path === '/api/production-workspace/assignment-values') return route.fulfill({ json: detail })
    return route.fulfill({ json: { users: [], records: [], comments: [], notifications: [], unreadCount: 0 } })
  })
  await page.goto('/production-orders/assignment-values')
  await expect(page.getByRole('region', { name: '指派跟单员', exact: true })).toBeVisible({ timeout: 15_000 })
  return { detail, bodies }
}

test('assignment initializes from saved quantity, type and urgency and submits those values', async ({ page }) => {
  const { bodies } = await fixture(page)
  const form = page.getByRole('region', { name: '指派跟单员', exact: true })
  await expect(form.getByLabel('下单数量', { exact: true })).toHaveValue('30')
  await expect(form.getByRole('combobox', { name: '订单类型', exact: true })).toHaveValue('大货')
  await expect(form.getByRole('combobox', { name: '紧急程度', exact: true })).toHaveValue('紧急')
  await form.getByRole('button', { name: '跟单员', exact: true }).click()
  await page.getByRole('option', { name: /测试跟单员/ }).click()
  await page.getByRole('button', { name: '确认', exact: true }).click()
  await expect.poll(() => bodies.length).toBe(1)
  expect(bodies[0]).toMatchObject({ action: 'confirm_order', orderQuantity: 30, orderType: '大货', urgency: '紧急', handlerId: 'values-follower' })
  await expect(form.getByRole('alert')).toBeVisible()
  await expect(form.getByLabel('下单数量', { exact: true })).toHaveValue('30')
})

test('assignment preserves zero and string quantities and keeps edits on detail refresh', async ({ page }) => {
  const { detail } = await fixture(page, 0)
  const form = page.getByRole('region', { name: '指派跟单员', exact: true })
  await expect(form.getByLabel('下单数量', { exact: true })).toHaveValue('0')
  detail.payload.orderQuantity = '12.5'
  await page.reload()
  await expect(form.getByLabel('下单数量', { exact: true })).toHaveValue('12.5')
  await form.getByLabel('下单数量', { exact: true }).fill('45')
  await form.getByRole('combobox', { name: '订单类型', exact: true }).selectOption('样品')
  await form.getByRole('combobox', { name: '紧急程度', exact: true }).selectOption('正常交期')
  const response = page.waitForResponse((res) => new URL(res.url()).pathname === '/api/production-workspace/assignment-values')
  await page.evaluate(() => { window.dispatchEvent(new Event('offline')); window.dispatchEvent(new Event('online')) })
  await response
  await expect(form.getByLabel('下单数量', { exact: true })).toHaveValue('45')
  await expect(form.getByRole('combobox', { name: '订单类型', exact: true })).toHaveValue('样品')
  await expect(form.getByRole('combobox', { name: '紧急程度', exact: true })).toHaveValue('正常交期')
})
