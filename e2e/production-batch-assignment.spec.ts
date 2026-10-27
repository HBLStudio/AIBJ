import { expect, test, type Page } from '@playwright/test'

const ids = ['8dbd52ce-798c-4a92-9cf8-44a57bdf11e1', '8dbd52ce-798c-4a92-9cf8-44a57bdf11e2']
async function workspace(page: Page, role = 'sales') {
  const bodies: Record<string, unknown>[] = []
  let fail = false
  const records = ids.map((id, index) => ({ id, businessId: `SC20261027000${index + 1}`, feishuRecordId: null, sku: `SKU-${index}`, status: '待指派跟单员', orderType: '大货', handler: null, salesperson: null, image: null, productionRequirements: '按样制作', createMethod: 'manual', createdAt: '2026-10-27T00:00:00Z' }))
  await page.route('**/api/**', (route) => route.fulfill({ json: { users: [], records: [], comments: [], notifications: [], unreadCount: 0 } }))
  await page.route('**/api/auth/me', (route) => route.fulfill({ json: { user: { unionId: 'sales-union', name: '测试业务员', roles: [{ code: role, name: role }] } } }))
  await page.route('**/api/quotes/events', (route) => route.fulfill({ contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/production-orders/handlers', (route) => route.fulfill({ json: { users: [{ unionId: 'follower-union', name: '测试跟单员' }] } }))
  await page.route((url) => url.pathname === '/api/production-workspace', (route) => route.fulfill({ json: { records, total: 2, summary: { all: 2, assign: 2 }, permissions: { createManual: true, canSeeSupplier: role === 'order_follower' } } }))
  await page.route('**/api/production-workspace/batch-assignment', async (route) => {
    bodies.push(route.request().postDataJSON() as Record<string, unknown>)
    if (fail) return route.fulfill({ status: 409, json: { error: 'production_batch_assignment_check_failed', details: 'SC202610270002：缺少订单类型、是否确认 CAD', requestId: 'batch-test' } })
    return route.fulfill({ json: { ids, submitted: bodies.at(-1)?.submit } })
  })
  await page.goto('/production-orders')
  await expect(page.locator('tbody tr')).toHaveCount(2)
  return { bodies, setFail: (value: boolean) => { fail = value } }
}
async function selectAndOpen(page: Page) {
  await page.locator('[data-workspace-select-all="production"]').click()
  await page.getByRole('button', { name: '批量选择跟单员', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '批量选择跟单员', exact: true })
  await expect(dialog.getByText(/仅操作待指派跟单员的生产单/)).toHaveCount(0)
  await dialog.getByRole('button', { name: '跟单员', exact: true }).click()
  await page.getByRole('option', { name: /测试跟单员/ }).click()
  return dialog
}

test('batch selection saves one follower without submitting and supports dialog keyboard close', async ({ page }, info) => {
  const f = await workspace(page)
  await expect(page.getByRole('button', { name: '批量选择跟单员', exact: true })).toBeDisabled()
  const dialog = await selectAndOpen(page)
  const submitToggle = dialog.getByRole('checkbox', { name: '同时提交并进入下一环节', exact: true })
  await expect(submitToggle).not.toBeChecked()
  await expect(dialog.getByText(/只需保存跟单员时，请保持未勾选/)).toBeVisible()
  await page.screenshot({ path: info.outputPath('batch-assignment.png') })
  await dialog.getByRole('button', { name: '保存', exact: true }).click()
  await expect(dialog).not.toBeVisible()
  expect(f.bodies).toEqual([{ ids, handlerId: 'follower-union', submit: false }])
  await expect(page.getByRole('checkbox', { name: '选择生产单 SC202610270001', exact: true })).not.toBeChecked()
  const again = await selectAndOpen(page)
  await again.press('Escape')
  await expect(again).not.toBeVisible()
  expect(f.bodies).toHaveLength(1)
})

test('submit failure lists record problems and preserves selections for retry', async ({ page }) => {
  const f = await workspace(page)
  f.setFail(true)
  const dialog = await selectAndOpen(page)
  const submitToggle = dialog.getByRole('checkbox', { name: '同时提交并进入下一环节', exact: true })
  await submitToggle.check()
  await expect(dialog.getByText(/任一单资料不全或不可操作，整批都不会提交/)).toBeVisible()
  await dialog.getByRole('button', { name: '保存并提交', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('SC202610270002：缺少订单类型、是否确认 CAD')
  await expect(page.getByRole('checkbox', { name: '选择生产单 SC202610270001', exact: true })).toBeChecked()
  f.setFail(false)
  await dialog.getByRole('button', { name: '保存并提交', exact: true }).click()
  await expect(dialog).not.toBeVisible()
  expect(f.bodies).toEqual(Array(2).fill({ ids, handlerId: 'follower-union', submit: true }))
})

test('follower-only role does not expose batch assignment', async ({ page }) => {
  await workspace(page, 'order_follower')
  await expect(page.getByRole('button', { name: '批量选择跟单员', exact: true })).toHaveCount(0)
})

test('missing workflow choices can be saved individually with no follower and no submission', async ({ page }) => {
  const saves: Record<string, unknown>[] = []
  const detail = { id: ids[0], feishuRecordId: null, sku: 'DRAFT', orderType: null as string | null, status: '待指派跟单员', urgency: '正常交期', createMethod: 'quote_system', image: null, productionRequirements: '按样制作', handler: null, salesperson: { unionId: 'sales-union', name: '业务员' }, voided: false, complete: false, actions: ['confirm_order'], canEditSalesFields: true, canEditFollowerFields: false, payload: { orderQuantity: 20, workflowChoicesDeferred: true } as Record<string, unknown>, productImages: [], cadImages: [], sampleImages: [], moldImages: [], workflowEvents: [] }
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/auth/me') return route.fulfill({ json: { user: { unionId: 'sales-union', name: '业务员', roles: [{ code: 'sales', name: '业务员' }] } } })
    if (path === `/api/production-workspace/${ids[0]}/assignment-draft`) {
      const body = route.request().postDataJSON() as Record<string, unknown>
      saves.push(body)
      detail.orderType = body.orderType as string
      detail.payload = { ...detail.payload, ...body, workflowChoicesDeferred: false }
      return route.fulfill({ json: { saved: true } })
    }
    if (path === `/api/production-workspace/${ids[0]}`) return route.fulfill({ json: detail })
    return route.fulfill({ json: { users: [], records: [], comments: [], notifications: [], unreadCount: 0 } })
  })
  await page.goto(`/production-orders/${ids[0]}`)
  const form = page.getByRole('region', { name: '指派跟单员', exact: true })
  await form.getByRole('radiogroup', { name: '订单类型', exact: true }).getByRole('radio', { name: '大货', exact: true }).click()
  await form.getByRole('radiogroup', { name: '是否需要确认 CAD', exact: true }).getByRole('radio', { name: '不需要', exact: true }).click()
  await form.getByRole('radiogroup', { name: '是否需要确认模具', exact: true }).getByRole('radio', { name: '需要', exact: true }).click()
  await page.getByRole('button', { name: '保存资料，暂不提交', exact: true }).click()
  await expect.poll(() => saves.length).toBe(1)
  expect(saves[0]).toMatchObject({ orderType: '大货', orderQuantity: 20, needsCadConfirmation: false, needsMold: true })
  await expect(form).toBeVisible()
  expect(detail.status).toBe('待指派跟单员')
})
