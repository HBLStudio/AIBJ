import { expect, test } from '@playwright/test'

test.setTimeout(60_000)

test('batch follower assignment preserves selections after failed submit and supports save only', async ({ page }) => {
  const calls: Array<{ ids: string[]; handlerId: string; submit: boolean }> = []
  const id = '10000000-0000-4000-8000-000000000001'
  await page.route('**/api/**', (route) => route.fulfill({ json: {} }))
  await page.route('**/api/auth/me', (route) => route.fulfill({ json: { user: { unionId: 'sales-test', name: '测试业务员', grayEnabled: true, roles: [{ code: 'sales', name: '业务员' }] } } }))
  await page.route('**/api/production-orders/handlers', (route) => route.fulfill({ json: { users: [{ unionId: 'follower-test', name: '测试跟单员' }] } }))
  await page.route(/\/api\/production-workspace(?:\?|$)/, (route) => route.fulfill({ json: {
    records: [{ id, businessId: 'SC-TEST', sku: 'TEST-SKU', status: '待指派跟单员', createMethod: 'quote_system', orderType: null, handler: null, salesperson: null, createdAt: '2026-10-27T00:00:00Z' }],
    total: 1, page: 1, pageSize: 10, summary: { all: 1, follow: 1 }, permissions: { createManual: true, canSeeSupplier: false, actions: [] },
  } }))
  await page.route('**/api/production-workspace/batch-assignment', (route) => {
    const body = route.request().postDataJSON() as typeof calls[number]
    calls.push(body)
    return body.submit
      ? route.fulfill({ status: 409, json: { error: 'production_batch_assignment_check_failed', details: 'SC-TEST：缺少订单类型', requestId: 'batch-test' } })
      : route.fulfill({ json: { ids: body.ids, submitted: false } })
  })
  await page.goto('/production-orders')
  const trigger = page.getByRole('button', { name: '批量选择跟单员', exact: true })
  await expect(trigger).toBeDisabled({ timeout: 15_000 })
  const selected = page.getByRole('checkbox', { name: '选择生产单 SC-TEST', exact: true })
  await selected.check()
  await trigger.click()
  const dialog = page.getByRole('dialog', { name: '批量选择跟单员', exact: true })
  await dialog.getByRole('button', { name: '跟单员', exact: true }).click()
  await page.getByRole('option', { name: /测试跟单员/ }).click()
  await dialog.getByRole('checkbox', { name: '同时提交并进入下一环节' }).check()
  await dialog.getByRole('button', { name: '保存并提交', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('SC-TEST：缺少订单类型')
  await expect(dialog.getByRole('alert')).toContainText('batch-test')
  await expect(selected).toBeChecked()
  await dialog.getByRole('checkbox', { name: '同时提交并进入下一环节' }).uncheck()
  await dialog.getByRole('button', { name: '保存', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(selected).not.toBeChecked()
  expect(calls).toEqual([{ ids: [id], handlerId: 'follower-test', submit: true }, { ids: [id], handlerId: 'follower-test', submit: false }])
})
