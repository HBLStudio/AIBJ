import { expect, test, type Page } from '@playwright/test'
import { calculateQuoteCost } from '../shared/quote-calculation'

const rows = [
  {
    id: 'stone-1', groupKey: '石头明细', sourceType: 'custom',
    auxiliaryInfo: '石头材质：锆石', unitPrice: '5', quantity: '2', subtotal: '',
    note: '只读石头备注', fieldValues: { unitPrice: '5', quantity: '2' },
    imageUrl: '/readonly-stone.svg',
  },
  {
    id: 'plate-1', groupKey: '版费', sourceType: 'custom',
    auxiliaryInfo: '规格：只读戒指', unitPrice: '250', quantity: '1', subtotal: '',
    note: '', fieldValues: { unitPrice: '250' },
  },
]
const calculation = calculateQuoteCost('S925', { 材质: 'S925', 款式: '戒指' }, rows)

async function mockDetail(page: Page, scope: 'quotes' | 'labor-fee-confirmations', role: string, editable = false) {
  const mutations: string[] = []
  await page.route('**/readonly-stone.svg', route => route.fulfill({
    contentType: 'image/svg+xml',
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><circle cx="40" cy="40" r="25" fill="teal"/></svg>',
  }))
  await page.route('**/api/**', async route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (!['GET', 'HEAD'].includes(request.method())) {
      mutations.push(request.method() + ' ' + path)
      await route.fulfill({ status: 403, json: { error: '只读测试不允许写入' } })
      return
    }
    if (path === '/api/auth/me') {
      await route.fulfill({ json: { user: {
        unionId: 'readonly-user', name: '只读测试用户', roles: [{ code: role, name: role }],
        ...(role === 'workspace_reader' ? { workspaceScopes: { read: ['labor'], edit: [] } } : {}),
      } } })
      return
    }
    if (path.endsWith('/events')) {
      await route.fulfill({ contentType: 'text/event-stream', body: '' })
      return
    }
    if (path === '/api/' + scope + '/readonly-record') {
      await route.fulfill({ json: scope === 'quotes' ? {
        localId: 'readonly-record', feishuRecordId: 'readonly-record',
        item: '只读测试戒指', material: 'S925', style: '戒指', customer: '测试客户',
        status: editable ? '报价审核' : '审核通过', canEdit: editable,
        images: [], image: null, calculation, recognitionDetails: [], recognitionResult: null,
        salespersonUnionId: 'readonly-user', salesperson: '只读测试用户',
      } : {
        id: 'readonly-record', feishuRecordId: 'readonly-record',
        sku: '只读测试戒指', material: 'S925', style: '戒指', quantity: '30',
        laborType: '原始工费', laborStatus: role === 'workspace_reader' ? '报价处理' : '审核通过',
        contractStatus: '未下发', quoter: { unionId: 'readonly-user', name: '只读测试用户' },
        supplierName: '测试供应商', productImages: [], packagingImages: [], logoImages: [],
        cadImages: [], recognitionDetails: [], recognitionResult: null,
      } })
      return
    }
    if (path.endsWith('/detail-rows')) {
      await route.fulfill({ json: { initialized: true, rows, calculation } })
      return
    }
    if (path.endsWith('/pricing-inputs')) {
      await route.fulfill({ json: {
        calculation, canEdit: editable, canEditLinks: editable, links: [],
        showLinks: true, showSilverPrice: true, showGoldPrice: false,
        semiFinishedWeight: '', silverPrice: '', goldPrice: '', quoteQuantity: '',
      } })
      return
    }
    await route.fulfill({ json: { records: [], comments: [], active: null, periods: [], recordId: null } })
  })
  await page.goto(scope === 'quotes' ? '/quotes/readonly-record' : '/labor-fee/readonly-record')
  return mutations
}

for (const scenario of [
  { name: 'approved quote', scope: 'quotes', role: 'quoter' },
  { name: 'sales quote', scope: 'quotes', role: 'sales' },
  { name: 'labor reader', scope: 'labor-fee-confirmations', role: 'workspace_reader' },
  { name: 'approved labor', scope: 'labor-fee-confirmations', role: 'quoter' },
] as const) {
  test(scenario.name + ' opens fee details without enabling edits or submitting writes', async ({ page }, testInfo) => {
    const mutations = await mockDetail(page, scenario.scope, scenario.role)
    const chip = page.locator('button[data-quote-cost-item="石头成本"]')
    await expect(chip).toBeEnabled()
    await chip.focus()
    await page.keyboard.press('Enter')
    const dialog = page.getByRole('dialog', { name: '石头明细', exact: true })
    await expect(dialog).toBeVisible()
    await expect(dialog).toContainText('锆石')
    await expect(dialog.getByRole('cell', { name: '10', exact: true })).toHaveCount(2)
    await expect(dialog).toContainText('当前为只读状态')
    await expect(dialog.locator('input, select, textarea, [role="combobox"]')).toHaveCount(0)
    await expect(dialog.getByRole('button', { name: /添加|删除|重新选择|应用修改/ })).toHaveCount(0)
    if (scenario.name === 'approved quote') {
      await page.screenshot({ path: 'outputs/readonly-cost-detail/' + testInfo.project.name + '.png' })
    }
    await dialog.getByRole('button', { name: /查看.*图片/ }).click()
    const image = page.getByRole('dialog', { name: '石头明细图片', exact: true })
    await expect(image).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(image).toHaveCount(0)
    await expect(dialog).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(chip).toBeFocused()
    await chip.click()
    await dialog.getByRole('button', { name: '关闭', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    expect(mutations).toEqual([])
  })
}

for (const role of ['quoter', 'sales']) {
test(role + ' readonly quote shows plate and empty fee details without changing amounts', async ({ page }) => {
  const mutations = await mockDetail(page, 'quotes', role)
  const stone = page.locator('button[data-quote-cost-item="石头成本"]')
  await expect(stone).toContainText('10.00')
  const formula = page.locator('[data-quote-cost-formula]')
  const before = await formula.innerText()
  await page.locator('[data-quote-cost-item="版费"]').click()
  const plate = page.getByRole('dialog', { name: '版费明细', exact: true })
  await expect(plate).toContainText('只读戒指')
  await expect(plate).toContainText('250')
  await plate.getByRole('button', { name: '关闭费用明细', exact: true }).click()
  await page.locator('[data-quote-cost-item="其他费"]').click()
  const empty = page.getByRole('dialog', { name: '其他费明细', exact: true })
  await expect(empty).toContainText('0 项')
  await expect(empty.getByRole('button', { name: /添加|应用修改/ })).toHaveCount(0)
  await page.keyboard.press('Escape')
  expect(await formula.innerText()).toBe(before)
  expect(mutations).toEqual([])
})
}

test('editable quote still applies and cancels fee draft changes', async ({ page }) => {
  await mockDetail(page, 'quotes', 'quoter', true)
  const chip = page.locator('button[data-quote-cost-item="石头成本"]')
  await chip.click()
  const dialog = page.getByRole('dialog', { name: '石头明细', exact: true })
  await dialog.getByRole('spinbutton', { name: '第1行数量', exact: true }).fill('3')
  await dialog.getByRole('button', { name: '应用修改', exact: true }).click()
  await expect(chip).toContainText('15.00')
  await chip.click()
  await dialog.getByRole('spinbutton', { name: '第1行数量', exact: true }).fill('4')
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  await expect(chip).toContainText('15.00')
})
