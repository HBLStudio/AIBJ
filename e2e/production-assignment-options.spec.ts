import { expect, test } from '@playwright/test'

test('ordinary assignment workflow choices remain editable after repeated draft saves', async ({ page }, info) => {
  test.setTimeout(60_000)
  await page.addInitScript(() => Object.defineProperty(navigator, 'userAgent', { configurable: true, value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile' }))
  const detail = {
    id: 'assignment-options', feishuRecordId: null, sku: 'OPTIONS-1', image: null,
    createMethod: 'manual', orderType: '大货', status: '待指派跟单员', urgency: '正常交期',
    productionRequirements: '按确认资料生产', voided: false, complete: false, handler: null,
    salesperson: { unionId: 'options-sales', name: '测试业务员' }, syncStatus: 'local_only',
    payload: { orderQuantity: 10, needsCadConfirmation: true, needsProductImages: true, needsMold: false, style: '戒指', material: 'S925' },
    actions: ['confirm_order'], canEditSalesFields: true, canEditFollowerFields: false,
    productImages: [], cadImages: [], sampleImages: [], moldImages: [], workflowEvents: [],
  }
  const drafts: Record<string, unknown>[] = []
  const submissions: Record<string, unknown>[] = []
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/auth/me') return route.fulfill({ json: { user: { unionId: 'options-sales', name: '测试业务员', grayEnabled: true, roles: [{ code: 'sales', name: '业务员' }] } } })
    if (path === '/api/production-orders/handlers') return route.fulfill({ json: { users: [{ unionId: 'options-follower', name: '测试跟单员' }] } })
    if (path.endsWith('/assignment-options/assignment-draft')) {
      const body = route.request().postDataJSON() as typeof detail.payload
      drafts.push(body)
      Object.assign(detail.payload, { needsCadConfirmation: body.needsCadConfirmation, needsProductImages: body.needsProductImages, needsMold: body.needsMold })
      return route.fulfill({ json: { saved: true } })
    }
    if (path.endsWith('/assignment-options/actions')) {
      submissions.push(route.request().postDataJSON() as Record<string, unknown>)
      return route.fulfill({ status: 503, json: { error: 'service_unavailable' } })
    }
    if (path === '/api/production-workspace/assignment-options') return route.fulfill({ json: detail })
    return route.fulfill({ json: { users: [], records: [], comments: [], notifications: [], unreadCount: 0 } })
  })
  await page.goto('/production-orders/assignment-options')
  const form = page.getByRole('region', { name: '指派跟单员', exact: true })
  await expect(form).toBeVisible({ timeout: 15_000 })
  const cad = form.getByRole('radiogroup', { name: '需要确认CAD图', exact: true })
  const mold = form.getByRole('radiogroup', { name: '需要确认版种', exact: true })
  const images = form.getByRole('radiogroup', { name: '是否需要提供产品影像', exact: true })
  const save = page.getByRole('button', { name: '保存资料，暂不提交', exact: true })
  for (const [index, cadValue, moldValue] of [[0, false, true], [1, true, false]] as const) {
    await cad.getByRole('radio', { name: cadValue ? '需要' : '不需要', exact: true }).click()
    await mold.getByRole('radio', { name: moldValue ? '需要' : '不需要', exact: true }).click()
    await images.getByRole('radio', { name: cadValue ? '需要' : '不需要', exact: true }).click()
    await save.click()
    await expect.poll(() => drafts.length).toBe(index + 1)
    expect(drafts[index]).toMatchObject({ needsCadConfirmation: cadValue, needsMold: moldValue, needsProductImages: cadValue })
    await expect(save).toBeEnabled()
    await page.reload()
    await expect(form).toBeVisible({ timeout: 15_000 })
    await expect(cad.getByRole('radio', { name: cadValue ? '需要' : '不需要', exact: true })).toBeChecked()
    await expect(mold.getByRole('radio', { name: moldValue ? '需要' : '不需要', exact: true })).toBeChecked()
    await expect(images.getByRole('radio', { name: cadValue ? '需要' : '不需要', exact: true })).toBeChecked()
    await expect(cad.getByRole('radio').first()).toBeEnabled()
    await expect(mold.getByRole('radio').first()).toBeEnabled()
    expect(detail.status).toBe('待指派跟单员')
  }
  await cad.getByRole('radio', { name: '不需要', exact: true }).click()
  await mold.getByRole('radio', { name: '需要', exact: true }).click()
  await images.getByRole('radio', { name: '不需要', exact: true }).click()
  await form.getByRole('button', { name: '跟单员', exact: true }).click()
  await page.getByRole('option', { name: /测试跟单员/ }).click()
  await page.getByRole('button', { name: '确认', exact: true }).click()
  await expect.poll(() => submissions.length).toBe(1)
  expect(submissions[0]).toMatchObject({ action: 'confirm_order', handlerId: 'options-follower', needsCadConfirmation: false, needsMold: true, needsProductImages: false })
  await expect(form.getByRole('alert')).toBeVisible()
  await expect(cad.getByRole('radio', { name: '不需要', exact: true })).toBeChecked()
  await expect(mold.getByRole('radio', { name: '需要', exact: true })).toBeChecked()
  await cad.scrollIntoViewIfNeeded()
  await page.screenshot({ path: info.outputPath('editable-assignment-options.png') })
})
