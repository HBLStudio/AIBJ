import { expect, test, type Page } from '@playwright/test'

async function mockApprovedLabor(page: Page, role: 'quoter' | 'boss') {
  const writes: Record<string, string>[] = []
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname
    let body: unknown = {}
    if (path === '/api/auth/me') body = { user: { unionId: 'e2e-quoter', name: '测试人员', roles: [{ code: role, name: role === 'quoter' ? '报价员' : '老板' }] } }
    else if (path === '/api/labor-fee-confirmations/recRequirements') {
      if (route.request().method() === 'PUT') {
        writes.push(route.request().postDataJSON().fields)
        body = { ok: true }
      } else body = {
        id: 'local-requirements', feishuRecordId: 'recRequirements', productionQuoteId: 'pq-1',
        sku: 'TEST-14K', quantity: '1', productionRequirements: '电镀0.03微米',
        laborStatus: '审核通过', laborType: '原始工费', contractStatus: '已下发',
        quoter: { unionId: 'e2e-quoter', name: '报价员' }, syncStatus: 'synced',
        material: '14K', style: '戒指', goldPrice: '800', laborFee: '10',
        productImages: [], cadImages: [], logoImages: [], packagingImages: [],
      }
    } else if (path.endsWith('/detail-rows')) body = { initialized: true, rows: [] }
    else if (path.endsWith('/operation-records')) body = { records: [] }
    else if (path.endsWith('/comments')) body = { comments: [] }
    else if (path === '/api/workflow/next') body = { recordId: null }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  })
  await page.goto('/labor-fee/recRequirements')
  await expect(page.getByRole('heading', { name: '产品信息' })).toBeVisible()
  return writes
}

test('approved requirements unlock only via Edit and save only requirements', async ({ page }) => {
  const writes = await mockApprovedLabor(page, 'quoter')
  const requirements = page.getByPlaceholder('暂无生产要求', { exact: true })
  await expect(requirements).toHaveAttribute('readonly', '')
  await expect(page.getByRole('button', { name: '保存', exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: '编辑', exact: true }).click()
  await expect(requirements).toBeEditable()
  await expect(page.getByRole('combobox', { name: '材质', exact: true })).toBeDisabled()
  await requirements.fill('电镀0.5微米')
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect.poll(() => writes.length).toBeGreaterThan(0)
  expect(writes).toEqual([{ 生产要求: '电镀0.5微米' }])
  await expect(requirements).toHaveValue('电镀0.5微米')
})

test('boss cannot unlock approved requirements', async ({ page }) => {
  const writes = await mockApprovedLabor(page, 'boss')
  await expect(page.getByPlaceholder('暂无生产要求', { exact: true })).toHaveAttribute('readonly', '')
  await expect(page.getByRole('button', { name: '编辑', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '保存', exact: true })).toHaveCount(0)
  expect(writes).toEqual([])
})
