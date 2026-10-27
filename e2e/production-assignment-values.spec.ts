import { expect, test, type Page } from '@playwright/test'

test.setTimeout(60_000)

async function fixture(page: Page, quantity: number | string = 30) {
  const detail = {
    id: 'assignment-values', feishuRecordId: null, sku: 'GSE2368-S-0.2Gold', image: null,
    createMethod: 'manual', createMethodLabel: '人工创建', orderType: '大货', status: '待指派跟单员',
    urgency: '紧急', productionRequirements: '按已确认资料制作', remark: null, quoteDetails: null,
    cadResult: null, sampleResult: null, remakeResult: null, shipped: null, voidStatus: null,
    voided: false, complete: false, handler: null, salesperson: { unionId: 'values-sales', name: '测试业务员' },
    syncStatus: 'local_only', payload: { orderQuantity: quantity, needsCadConfirmation: false, needsMold: false, style: '戒指', material: 'S925' },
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

test('assignment initializes from saved quantity, type and urgency and submits those values', async ({ page }, info) => {
  const { bodies } = await fixture(page)
  const form = page.getByRole('region', { name: '指派跟单员', exact: true })
  await expect(form.getByLabel('下单数量', { exact: true })).toHaveValue('30')
  await expect(form.getByRole('textbox', { name: '款式', exact: true })).toHaveAttribute('aria-readonly', 'true')
  await expect(form.getByRole('textbox', { name: '款式', exact: true })).toContainText('戒指')
  await expect(form.getByRole('textbox', { name: '材质', exact: true })).toContainText('S925')
  for (const name of ['是否需要确认 CAD', '是否需要确认模具']) {
    const control = form.getByRole('radiogroup', { name, exact: true })
    await expect(control.getByRole('radio', { name: '不需要', exact: true })).toBeChecked()
    await expect(control.getByRole('radio').first()).toBeEnabled()
  }
  const positions = await Promise.all(['业务 SKU', '马帮订单', '下单数量', '预计大货数量'].map((name) => form.getByLabel(name, { exact: true }).boundingBox()))
  expect(Math.abs(positions[0]!.y - positions[1]!.y)).toBeLessThanOrEqual(1)
  expect(Math.abs(positions[2]!.y - positions[3]!.y)).toBeLessThanOrEqual(1)
  expect(await form.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
  await form.getByRole('heading', { name: '订单信息', exact: true }).evaluate((element) => element.scrollIntoView({ block: 'start' }))
  await page.screenshot({ path: info.outputPath('assignment-order-layout.png') })
  await form.getByRole('heading', { name: '客户费用', exact: true }).evaluate((element) => element.scrollIntoView({ block: 'start' }))
  await page.screenshot({ path: info.outputPath('assignment-notes-layout.png') })
  await expect(form.getByRole('radiogroup', { name: '订单类型', exact: true }).getByRole('radio', { name: '大货', exact: true })).toBeChecked()
  await expect(form.getByRole('radiogroup', { name: '紧急程度', exact: true }).getByRole('radio', { name: '紧急', exact: true })).toBeChecked()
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
  await form.getByRole('radiogroup', { name: '订单类型', exact: true }).getByRole('radio', { name: '样品', exact: true }).click()
  await form.getByRole('radiogroup', { name: '紧急程度', exact: true }).getByRole('radio', { name: '正常交期', exact: true }).click()
  const response = page.waitForResponse((res) => new URL(res.url()).pathname === '/api/production-workspace/assignment-values')
  await page.evaluate(() => { window.dispatchEvent(new Event('offline')); window.dispatchEvent(new Event('online')) })
  await response
  await expect(form.getByLabel('下单数量', { exact: true })).toHaveValue('45')
  await expect(form.getByRole('radiogroup', { name: '订单类型', exact: true }).getByRole('radio', { name: '样品', exact: true })).toBeChecked()
  await expect(form.getByRole('radiogroup', { name: '紧急程度', exact: true }).getByRole('radio', { name: '正常交期', exact: true })).toBeChecked()
})

test('production requirements have a larger editor and grow with long inherited or edited text', async ({ page }, info) => {
  const { detail } = await fixture(page)
  const requirements = page.getByRole('region', { name: '指派跟单员', exact: true }).getByLabel('生产要求（业务填写）', { exact: true })
  await expect.poll(async () => (await requirements.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(200)
  detail.productionRequirements = Array.from({ length: 14 }, (_, index) => `${index + 1}. 戒指尺寸、工艺和石位按客户确认的要求制作。`).join('\n')
  await page.reload()
  await expect(requirements).toHaveValue(detail.productionRequirements)
  const fits = () => requirements.evaluate((element: HTMLTextAreaElement) => ({ height: element.clientHeight, content: element.scrollHeight, overflow: getComputedStyle(element).overflowY }))
  await expect.poll(async () => { const box = await fits(); return box.content <= box.height + 1 }).toBe(true)
  const inheritedHeight = (await requirements.boundingBox())!.height
  expect(inheritedHeight).toBeGreaterThan(300)
  await requirements.fill(detail.productionRequirements + '\n' + Array.from({ length: 10 }, () => '新增工艺要求，不要挤在三行内。').join('\n'))
  await expect.poll(async () => (await requirements.boundingBox())!.height).toBeGreaterThan(inheritedHeight)
  await expect.poll(async () => { const box = await fits(); return box.content <= box.height + 1 }).toBe(true)
  await page.screenshot({ path: info.outputPath('production-requirements-expanded.png') })
  await requirements.fill('简短要求')
  await expect.poll(async () => (await requirements.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(200)
  expect((await requirements.boundingBox())!.height).toBeLessThan(inheritedHeight)
})
