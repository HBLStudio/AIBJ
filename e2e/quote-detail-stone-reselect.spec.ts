import { expect, test } from '@playwright/test'
import { calculateQuoteCost } from '../shared/quote-calculation'
import type { DetailRow } from '../web/src/quote-detail-model'
import { mockEmptyQuoteComments } from './mockComments'

for (const quantity of ['38', '0']) {
  test(`keeps stone quantity ${quantity} when replacing, saving and reopening`, async ({ page }) => {
    let rows: DetailRow[] = [0, 1].map((index) => ({
      id: `stone-${index}`,
      groupKey: '石头明细',
      sourceType: 'reference',
      referenceBusinessId: `ST-old-${index}`,
      referenceCategory: '石头表',
      auxiliaryInfo: `石头材质：锆石；石头形状：圆形尖底；石头规格：${index === 0 ? '1.3' : '1.4'}mm`,
      unitPrice: index === 0 ? '0.12' : '0.13',
      quantity: '38',
      subtotal: index === 0 ? '99' : '',
      note: '原备注',
      fieldValues: { quantity: '38', unitPrice: index === 0 ? '0.12' : '0.13' },
    }))
    rows.push({ id: 'other-fee', groupKey: '其他费', sourceType: 'custom', auxiliaryInfo: '保留其他费用', unitPrice: '3', quantity: '1', subtotal: '', note: '其他费用备注' })
    let writes = 0
    if (quantity === '0') await page.addInitScript(() => localStorage.setItem('aibj.operation-settings.v1', JSON.stringify({ autoSaveDetailEdits: true })))
    const fields = { 材质: 'S925', 款式: '戒指' }
    const calculation = () => calculateQuoteCost('S925', fields, rows)
    const quote = () => ({
      feishuRecordId: 'e2e-stone-reselect', localId: 'e2e-stone-reselect', item: '石头重选数量回归',
      material: 'S925', style: '戒指', customer: '测试客户', status: '报价审核',
      amount: '', image: null, images: [], submittedAt: '', description: '锆石戒指',
      salesperson: '测试业务员', salespersonUnionId: 'e2e-sales-union',
      quoter: '测试报价员', quoterUnionId: 'e2e-quoter-union',
      recognitionResult: null, recognitionDetails: [], canEdit: true, calculation: calculation(),
    })
    await mockEmptyQuoteComments(page)
    await page.route('**/api/auth/me', (route) => route.fulfill({ json: {
      user: { unionId: 'e2e-quoter-union', name: '测试报价员', roles: [{ code: 'quoter', name: '报价员' }] },
    } }))
    await page.route('**/api/quotes/events', (route) => route.fulfill({ contentType: 'text/event-stream', body: '' }))
    await page.route('**/api/workflow/next**', (route) => route.fulfill({ json: { recordId: null } }))
    await page.route('**/api/quotes/e2e-stone-reselect', (route) => route.fulfill({ json: quote() }))
    await page.route('**/api/quotes/e2e-stone-reselect/operation-records**', (route) => route.fulfill({ json: { records: [] } }))
    await page.route('**/api/quotes/e2e-stone-reselect/detail-rows', async (route) => {
      if (route.request().method() === 'PUT') {
        rows = route.request().postDataJSON().rows
        writes += 1
      }
      await route.fulfill({ json: { initialized: true, rows, calculation: calculation() } })
    })
    await page.route('**/api/quotes/e2e-stone-reselect/pricing-inputs**', (route) => route.fulfill({ json: {
      semiFinishedWeight: '', silverPrice: '', silverPriceSource: 'auto', goldPrice: '', quoteQuantity: '', links: [], activeSilverPrice: null,
      calculation: calculation(), canEdit: true, canEditGoldPrice: false, canEditLinks: true,
      showLinks: true, showSemiFinishedWeight: false, showSilverPrice: true, showGoldPrice: false, canManageSilverPrice: false,
    } }))
    const referenceFields = [
      { label: '石头材质', value: '锆石' },
      { label: '石头形状', value: '圆形尖底' },
      { label: '石头规格', value: '1.5mm' },
      { label: '单价(CNY)', value: '0.14' },
    ]
    const columns = referenceFields.map((field) => field.label)
    await page.route('**/api/quotes/e2e-stone-reselect/references/**', (route) => route.fulfill({ json: {
      category: '石头表', records: [{ businessId: 'ST-new', fields: referenceFields, images: [] }],
      page: 1, pageSize: 30, total: 1, columns, availableColumns: columns, filterFields: [], hiddenColumns: [],
    } }))

    await page.goto('/quotes/e2e-stone-reselect')
    await expect(page.getByRole('heading', { name: '产品信息' })).toBeVisible()
    await page.getByRole('button', { name: /石头成本/ }).click()
    const dialog = page.getByRole('dialog', { name: '石头明细', exact: true })
    const numbers = dialog.locator('tbody tr').first().locator('input[type=number]')
    await expect(numbers.nth(1)).toHaveValue('38')
    for (const method of ['close', 'cancel', 'escape', 'backdrop']) {
      await numbers.nth(1).fill('41')
      if (method === 'close') await dialog.getByRole('button', { name: '关闭费用明细编辑' }).click()
      if (method === 'cancel') await dialog.getByRole('button', { name: '取消', exact: true }).click()
      if (method === 'escape') await page.keyboard.press('Escape')
      if (method === 'backdrop') await page.locator('.ui-overlay').last().click({ position: { x: 2, y: 2 } })
      await expect(dialog).toBeHidden()
      await page.getByRole('button', { name: /石头成本/ }).click()
      await expect(numbers.nth(1)).toHaveValue('38')
    }
    await dialog.getByRole('button', { name: '删除第1行' }).click()
    await expect(dialog.locator('tbody tr')).toHaveCount(2)
    await dialog.getByRole('button', { name: '添加石头明细其他项' }).click()
    await expect(dialog.getByPlaceholder('输入自定义明细')).toBeVisible()
    await dialog.getByRole('button', { name: '取消', exact: true }).click()
    await page.getByRole('button', { name: /石头成本/ }).click()
    await expect(numbers.nth(1)).toHaveValue('38')
    await expect(dialog.getByPlaceholder('输入自定义明细')).toHaveCount(0)
    await numbers.nth(1).fill(quantity)

    await dialog.getByRole('button', { name: '修改第1行明细' }).click()
    const picker = page.getByRole('dialog', { name: '替换石头明细' })
    await picker.getByRole('button', { name: '关闭参考表选择' }).click()
    await expect(numbers.nth(1)).toHaveValue(quantity)
    await dialog.getByRole('button', { name: '修改第1行明细' }).click()
    await picker.getByRole('row', { name: '选择ST-new', exact: true }).click()
    await expect(picker).toBeHidden()
    await expect(numbers.nth(0)).toHaveValue('0.14')
    await expect(numbers.nth(1)).toHaveValue(quantity)
    await expect(numbers.nth(2)).toHaveValue(quantity === '38' ? '5.32' : '0')
    await expect(dialog.locator('tbody tr').first()).toContainText('1.5mm')
    await expect(dialog.locator('tbody tr').first().locator('input[type=text]')).toHaveValue('原备注')
    await expect(dialog.locator('tbody tr').nth(1).locator('input[type=number]').nth(1)).toHaveValue('38')
    if (quantity === '0') await page.waitForTimeout(1300)
    expect(writes).toBe(0)
    await dialog.getByRole('button', { name: '应用修改', exact: true }).click()
    if (quantity !== '0') await page.keyboard.press('Control+s')
    await expect.poll(() => writes).toBe(1)
    expect(rows.find((row) => row.id === 'stone-0')?.quantity).toBe(quantity)
    expect(rows.find((row) => row.id === 'stone-0')?.fieldValues?.quantity).toBe(quantity)
    expect(rows.find((row) => row.id === 'stone-1')?.referenceBusinessId).toBe('ST-old-1')
    expect(rows.find((row) => row.id === 'other-fee')?.note).toBe('其他费用备注')
    if (quantity !== '0') await expect(page.getByText('报价保存成功', { exact: true })).toBeVisible()

    await page.reload()
    await expect(page.getByRole('heading', { name: '产品信息' })).toBeVisible()
    await page.getByRole('button', { name: /石头成本/ }).click()
    await expect(numbers.nth(1)).toHaveValue(quantity)
    await expect(numbers.nth(2)).toHaveValue(quantity === '38' ? '5.32' : '0')
    if (quantity === '38') await page.screenshot({ path: `test-results/stone-detail-ux-${test.info().project.name}.png`, fullPage: true })
  })
}
