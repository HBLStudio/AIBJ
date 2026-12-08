import { expect, test, type Page } from '@playwright/test'

async function setup(page: Page, role = 'design_dev') {
  await page.route('**/api/auth/me', route => route.fulfill({ json: { user: {
    unionId: 'on-self', name: '测试用户',
    roles: [{ code: role === 'labor_fee_reader' ? 'workspace_reader' : role, name: '测试身份' }],
    ...(role === 'labor_fee_reader' ? { workspaceScopes: { read: ['labor'], edit: [] } } : {}),
  } } }))
  const base = {
    productionQuoteId: 'pq-test', feishuRecordId: null, productionRecordId: null,
    relatedQuoteId: null, quantity: '1', image: null, productionRequirements: '', supplierName: '测试供应商',
    laborType: '原始工费', laborStatus: '报价处理', contractStatus: '未下发',
    quoter: { unionId: 'on-self', name: '测试用户' }, purchaser: null, finalAmount: 7.125,
    purchaseCost: null, plateFee: null, finalPlateFee: null, syncStatus: 'synced', updatedAt: '2026-11-11T03:23:36Z',
  }
  let deleted = false
  const calls: string[] = []
  let fail = false
  await page.route('**/api/labor-fee-confirmations?**', route => {
    const records = [
      ...(!deleted ? [{ ...base, id: 'self', sku: 'SELF-DESIGN', isDirectDesignDevEntry: true }] : []),
      { ...base, id: 'other', sku: 'OTHER-DESIGN', isDirectDesignDevEntry: true, quoter: { unionId: 'on-other', name: '其他人' } },
      { ...base, id: 'production', sku: 'PRODUCTION', isDirectDesignDevEntry: false },
      { ...base, id: 'unknown', sku: 'UNKNOWN-SOURCE' },
      { ...base, id: 'review', sku: 'REVIEW', isDirectDesignDevEntry: true, laborStatus: '老板审核' },
      { ...base, id: 'returned', sku: 'RETURNED', isDirectDesignDevEntry: true, laborStatus: '退回报价' },
    ]
    return route.fulfill({ json: { records, total: records.length, summary: { total: records.length, byStatus: { 报价处理: records.length - 2, 老板审核: 1, 退回报价: 1 } } } })
  })
  await page.route('**/api/labor-fee-confirmations/self', async route => {
    calls.push(route.request().method())
    if (fail) return route.fulfill({ status: 500, json: { error: 'labor_local_delete_failed' } })
    deleted = true
    return route.fulfill({ json: { deleted: true, recordId: 'self' } })
  })
  await page.goto('/labor-fee')
  await expect(page.getByText('SELF-DESIGN', { exact: true })).toBeVisible({ timeout: 15_000 })
  return { calls, fail(value: boolean) { fail = value } }
}

test('only own direct processing entry shows deletion; cancel, failure, retry and selection refresh work', async ({ page }, info) => {
  const state = await setup(page)
  const button = page.getByRole('button', { name: '彻底删除工费单 SELF-DESIGN', exact: true })
  await expect(page.getByRole('button', { name: /^彻底删除工费单 / })).toHaveCount(1)
  await page.locator('tbody tr').filter({ hasText: 'SELF-DESIGN' }).getByRole('checkbox').check()
  await button.click()
  const dialog = page.getByRole('dialog', { name: '彻底删除工费单' })
  await expect(dialog).toContainText('SELF-DESIGN')
  await expect(dialog).toContainText('不可恢复')
  await expect(dialog).toContainText('建单幂等记录')
  await expect(page).toHaveURL(/\/labor-fee$/)
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  expect(state.calls).toHaveLength(0)
  await button.focus()
  await button.press('Enter')
  await expect(dialog).toBeVisible()
  await expect(page).toHaveURL(/\/labor-fee$/)
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  await button.dblclick()
  await expect(page).toHaveURL(/\/labor-fee$/)
  expect(state.calls).toHaveLength(0)
  // The second physical click can land on the newly opened backdrop and dismiss it.
  if (await dialog.isVisible()) await dialog.getByRole('button', { name: '取消', exact: true }).click()
  state.fail(true)
  await button.click()
  await dialog.getByRole('button', { name: '确认彻底删除', exact: true }).click()
  await expect(dialog).toContainText('工费单彻底删除失败')
  await expect(page.getByText('SELF-DESIGN', { exact: true })).toBeVisible()
  await page.screenshot({ path: info.outputPath('delete-failure-preserved.png') })
  state.fail(false)
  await dialog.getByRole('button', { name: '确认彻底删除', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByText('SELF-DESIGN', { exact: true })).toHaveCount(0)
  await expect(page.locator('tbody input[type="checkbox"]:checked')).toHaveCount(0)
  expect(state.calls).toEqual(['DELETE', 'DELETE'])
  await page.reload()
  await expect(page.getByText('SELF-DESIGN', { exact: true })).toHaveCount(0)
})

for (const role of ['super_admin', 'quoter', 'boss', 'labor_fee_reader']) test(`deletion visibility respects ${role}`, async ({ page }) => {
  await setup(page, role)
  await expect(page.getByRole('button', { name: /^彻底删除工费单 / })).toHaveCount(role === 'super_admin' ? 2 : role === 'quoter' ? 1 : 0)
})
