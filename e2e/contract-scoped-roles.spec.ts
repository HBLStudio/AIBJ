import { expect, test, type Page } from '@playwright/test'

async function expectOnlyCustomExportAndHistory(page: Page) {
  await expect(page.getByRole('button', { name: '提交', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '退回', exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: '导出', exact: true }).click()
  const exportMenu = page.getByRole('menu', { name: '导出', exact: true })
  const items = exportMenu.getByRole('menuitem')
  await expect(items).toHaveCount(1)
  await expect(exportMenu.getByRole('menuitem', { name: '自定义导出', exact: true })).toBeDisabled()
  await page.keyboard.press('Escape')
  const actions = page.locator('tr[data-production-record="contract-role-test"] [data-production-actions]')
  await expect(actions.getByRole('button')).toHaveCount(1)
  await expect(actions.getByRole('button', { name: '单据关系与历史 合同范围测试', exact: true })).toBeVisible()
}

async function setup(page: Page, role: 'workspace_editor' | 'workspace_reader', workspace = 'contract') {
  let failSave = true
  const writes: Array<Record<string, unknown>> = []
  let detail = {
    id: 'contract-role-test', feishuRecordId: 'contract-role-test', productionQuoteId: 'pq',
    sku: '合同范围测试', material: 'S925', style: '吊坠', laborStatus: '审核通过',
    contractStatus: '未下发', laborType: '原始工费', quantity: '10',
    supplierName: '测试供应商', productionRequirements: '原要求', finalPrice: '2.345', finalPlateFee: '0',
    productImages: [], packagingImages: [], logoImages: [], cadImages: [],
    quoter: null, salesperson: null, follower: null, purchaser: null,
    fieldSaveToken: 'a'.repeat(64),
    editableFields: role === 'workspace_editor' ? ['生产要求', '最终价格', '最终版费'] : [],
  }
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname
    let body: unknown = {}
    if (path === '/api/auth/me') body = { user: {
      unionId: 'contract-role-user', name: '合同范围人员', roles: [{ code: role, name: role === 'workspace_editor' ? '可编辑' : '仅阅读' }],
      workspaceScopes: { read: role === 'workspace_reader' ? [workspace] : [], edit: role === 'workspace_editor' ? [workspace] : [] },
    } }
    else if (path === '/api/supplier-contracts/contract-role-test') {
      if (route.request().method() === 'PUT') {
        const payload = route.request().postDataJSON()
        writes.push(payload)
        if (failSave) return route.fulfill({ status: 500, json: { error: 'contract_save_failed', requestId: 'contract-save-check-1' } })
        detail = { ...detail, productionRequirements: payload.fields.生产要求 ?? detail.productionRequirements, finalPrice: payload.fields.最终价格 ?? detail.finalPrice, fieldSaveToken: 'b'.repeat(64) }
        body = { ok: true }
      } else body = detail
    } else if (path === '/api/labor-fee-confirmations/labor-role-test') body = { ...detail, id: 'labor-role-test', feishuRecordId: 'labor-role-test' }
    else if (path.endsWith('/detail-rows')) body = { initialized: true, rows: [], calculation: null }
    else if (path.endsWith('/operation-records')) body = { records: [], total: 0 }
    else if (path.endsWith('/comments')) body = { comments: [] }
    else if (path === '/api/supplier-contracts') body = {
      records: [detail], total: 1, summary: { total: 1, byStatus: { 未下发: 1 } },
      canIssueContracts: false, canViewUnassignedPurchaser: true,
    }
    else if (path.includes('notifications')) body = { notifications: [], records: [], unread: 0 }
    await route.fulfill({ json: body })
  })
  return { writes, allowSave: () => { failSave = false } }
}

test('contract editor saves only maintainable fields, keeps failed drafts and cannot issue contracts', async ({ page }) => {
  const f = await setup(page, 'workspace_editor')
  await page.goto('/supplier-contracts/contract-role-test')
  const price = page.getByLabel('核定工费', { exact: true })
  await expect(price).toBeEditable()
  await price.fill('0')
  await page.getByRole('textbox', { name: '生产要求', exact: true }).fill('保留草稿的新要求')
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('contract-save-check-1')
  await expect(price).toHaveValue('0')
  await expect(page.getByRole('textbox', { name: '生产要求', exact: true })).toHaveValue('保留草稿的新要求')
  f.allowSave()
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.getByRole('button', { name: '保存', exact: true })).toBeDisabled()
  expect(f.writes).toHaveLength(2)
  expect(f.writes[1]).toEqual({ fields: { 生产要求: '保留草稿的新要求', 最终价格: '0' }, fieldSaveToken: 'a'.repeat(64) })
  await expect(page.getByRole('button', { name: /提交审核|退回报价|撤回合同/ })).toHaveCount(0)
  await page.goto('/supplier-contracts')
  await expect(page.getByText('合同范围测试', { exact: true })).toBeVisible()
  await expectOnlyCustomExportAndHistory(page)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
})

test('contract reader sees the detail without save or workflow controls', async ({ page }) => {
  const f = await setup(page, 'workspace_reader')
  await page.goto('/supplier-contracts/contract-role-test')
  await expect(page.getByRole('heading', { name: '产品信息', exact: true })).toBeVisible()
  await expect(page.getByRole('textbox', { name: '生产要求', exact: true })).not.toBeEditable()
  await expect(page.getByRole('button', { name: '保存', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /提交审核|退回报价|撤回合同/ })).toHaveCount(0)
  expect(f.writes).toEqual([])
  await page.goto('/supplier-contracts')
  await expect(page.getByText('合同范围测试', { exact: true })).toBeVisible()
  await expectOnlyCustomExportAndHistory(page)
})

test('labor editor edits record fields without gaining global silver-price administration', async ({ page }) => {
  await setup(page, 'workspace_editor', 'labor')
  await page.goto('/labor-fee/labor-role-test')
  await expect(page.getByLabel('核定工费', { exact: true })).toBeEditable()
  await expect(page.getByLabel('银价', { exact: true })).toBeEditable()
  await expect(page.getByRole('button', { name: '管理银价', exact: true })).toHaveCount(0)
})
