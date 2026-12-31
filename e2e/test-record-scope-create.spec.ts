import { expect as baseExpect, test } from '@playwright/test'
import { clickWorkspaceOperation } from './workspace-operation-menu'
import { makePng } from '../shared/test-image-bytes'
import { selectFieldValue } from './fieldSelect'
import { mockTestScopes, scopeWorkspaces } from './test-record-scope-fixture'

test.setTimeout(60_000)
test.use({ trace: 'off' })
const expect = baseExpect.configure({ timeout: 15_000 })

test('a newly created test quote is not inserted into the formal list from the creation response', async ({ page }) => {
  const state = await mockTestScopes(page, scopeWorkspaces[0])
  await page.route('**/api/quotes', route => route.fulfill({ json: { records: [{
    localId: 'created-test', recordId: null, status: 'pending',
    quote: {
      localId: 'created-test', feishuRecordId: null, item: '新建测试记录',
      sku: 'CREATED-SCOPE-TEST', material: 'S925', style: '戒指', customer: '新建测试客户',
      status: '业务确认', amount: '', submittedAt: '', image: null, description: '',
    },
  }] } }))
  await page.goto('/quotes')
  await expect(page.locator('tbody')).toContainText('formal-SKU-1')
  const before = state.requests.length
  await clickWorkspaceOperation(page, '其他', '新建报价')
  const dialog = page.getByRole('dialog', { name: '新建报价', exact: true })
  await dialog.locator('input[type=file]').first().setInputFiles({
    name: 'scope-create.png', mimeType: 'image/png', buffer: makePng(64, 64),
  })
  const card = dialog.locator('[data-product-id]').first()
  await card.getByRole('textbox', { name: 'SKU', exact: true }).fill('CREATED-SCOPE-TEST')
  await card.getByRole('textbox', { name: /^客户名称/ }).fill('新建测试客户')
  await card.getByRole('textbox', { name: '补充描述', exact: true }).fill('范围隔离验收')
  await selectFieldValue(card.getByRole('combobox', { name: '材质', exact: true }), 'S925')
  await selectFieldValue(card.getByRole('combobox', { name: '款式', exact: true }), '戒指')
  await dialog.getByRole('button', { name: '提交报价', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect.poll(() => state.requests.length).toBeGreaterThan(before)
  await expect(page.locator('tbody')).toContainText('formal-SKU-1')
  await expect(page.locator('tbody')).not.toContainText('CREATED-SCOPE-TEST')
})
