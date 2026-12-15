import { expect, test } from '@playwright/test'
import { calculateQuoteCost } from '../shared/quote-calculation'
import { loadQuoteDetailRows } from '../api/src/quote-details'
import { parseRows } from '../api/src/quote-detail-parsing'
import { mockEmptyQuoteComments } from './mockComments'

test('historical calculation keeps stone specifications after saving and refreshing', async ({ page }, info) => {
  const original = [
    { id: 'stone-one', referenceBusinessId: 'ST-09133', quantity: '1', unitPrice: '2.8', fields: { 石头材质: ['锆石'], 石头形状: ['马眼形'], 规格: '3*6', 颜色: ['海蓝色'], '单价(CNY)': 2.8 } },
    { id: 'stone-two', referenceBusinessId: 'ST-00261', quantity: '2', unitPrice: '0.16', fields: { 石头材质: ['锆石'], 石头形状: ['圆形尖底'], 规格: '2', 颜色: ['海蓝'], '单价(CNY)': 0.16 } },
    { id: 'stone-three', referenceBusinessId: 'ST-01489', quantity: '6', unitPrice: '', fields: { 石头材质: ['培育钻'], 石头形状: ['圆形尖底'], 规格: '1.5', 颜色: ['白色'], '单价(CNY)': null, '石头重量(ct)': 0.015 } },
  ]
  const fields = { 材质: '铜', 款式: '手链（链条+吊坠）', 识别结果: JSON.stringify({ 石头明细: original.map(row => `${row.referenceBusinessId},${row.quantity}pcs`) }) }
  const historicalRows = original.map(row => ({
    id: row.id, groupKey: '石头明细', sourceType: 'reference' as const,
    referenceBusinessId: row.referenceBusinessId, referenceCategory: '石头表',
    quantity: row.quantity, unitPrice: row.unitPrice, subtotal: '', note: '',
    auxiliaryInfo: `${row.quantity}pcs`, fieldValues: { quantity: row.quantity, unitPrice: row.unitPrice },
    referenceSnapshot: { sourceVersion: 1, fields: row.fields },
  }))
  let rows: ReturnType<typeof parseRows> | undefined
  let writes = 0
  const historical = calculateQuoteCost('铜', fields, historicalRows)
  const pool = {
    query: async (sql: string, params: unknown[] = []) => {
      if (sql.includes('FROM quote_detail_sets')) return { rows: rows ? [{ rows }] : [], rowCount: rows ? 1 : 0 }
      if (sql.includes('FROM quote_calculations')) return { rows: [{ inputs: historical }], rowCount: 1 }
      if (sql.includes('FROM reference_records') && Array.isArray(params[1])) return { rows: original.filter(row => (params[1] as string[]).includes(row.referenceBusinessId)).map(row => ({ business_id: row.referenceBusinessId, feishu_record_id: row.referenceBusinessId, source_version: 1, payload: { fields: row.fields } })) }
      return { rows: [], rowCount: 0 }
    },
    connect: async () => { throw new Error('unexpected real persistence') },
  } as Parameters<typeof loadQuoteDetailRows>[0]
  const detail = () => loadQuoteDetailRows(pool, { id: 'history-reference', version: 7, payload: { fields } })
  const quote = () => ({
    localId: 'history-reference', feishuRecordId: 'history-reference', item: '历史石头明细回归',
    material: '铜', style: fields.款式, customer: '测试客户', status: '报价审核', amount: '', image: null,
    images: [], submittedAt: '', description: '历史计价关联保留', salesperson: '测试业务员',
    salespersonUnionId: 'test-sales', quoter: '测试报价员', quoterUnionId: 'test-quoter',
    recognitionResult: fields.识别结果, recognitionDetails: [], canEdit: true, calculation: historical,
  })
  await page.addInitScript(() => localStorage.setItem('aibj.operation-settings.v1', JSON.stringify({ autoSaveDetailEdits: false })))
  await mockEmptyQuoteComments(page)
  await page.route('**/api/auth/me', route => route.fulfill({ json: { user: { unionId: 'test-quoter', name: '测试报价员', roles: [{ code: 'quoter', name: '报价员' }] } } }))
  await page.route('**/api/quotes/events', route => route.fulfill({ contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/workflow/next**', route => route.fulfill({ json: { recordId: null } }))
  await page.route('**/api/quotes/history-reference', route => route.fulfill({ json: quote() }))
  await page.route('**/api/quotes/history-reference/operation-records**', route => route.fulfill({ json: { records: [] } }))
  await page.route('**/api/quotes/history-reference/detail-rows', async route => {
    if (route.request().method() === 'PUT') {
      rows = parseRows(route.request().postDataJSON().rows)
      writes += 1
    }
    await route.fulfill({ json: await detail() })
  })
  await page.route('**/api/quotes/history-reference/pricing-inputs**', async route => route.fulfill({ json: {
    calculation: (await detail()).calculation, semiFinishedWeight: '', silverPrice: '', silverPriceSource: 'auto',
    goldPrice: '', quoteQuantity: '', links: [], activeSilverPrice: null, canEdit: true, canEditLinks: true,
    canEditGoldPrice: false, showLinks: true, showSemiFinishedWeight: false, showSilverPrice: false, showGoldPrice: false, canManageSilverPrice: false,
  } }))
  const dialog = page.getByRole('dialog', { name: '石头明细', exact: true })
  await page.goto('/quotes/history-reference')
  await expect(page.getByRole('heading', { name: '产品信息' })).toBeVisible()
  await page.getByRole('button', { name: /石头成本/ }).click()
  await expect(dialog.getByText('锆石 · 马眼形', { exact: true })).toBeVisible()
  await expect(dialog.getByText(/3\*6mm/)).toBeVisible()
  await expect(dialog.getByText('培育钻 · 圆形尖底', { exact: true })).toBeVisible()
  await expect(dialog.locator('textarea')).toHaveCount(0)
  expect(writes).toBe(0)
  await dialog.getByRole('textbox', { name: '第1行明细费用备注', exact: true }).fill('保留关联回归')
  await dialog.getByRole('button', { name: '应用修改', exact: true }).click()
  await page.keyboard.press('Control+s')
  await expect.poll(() => writes).toBe(1)
  expect(rows?.map(row => row.referenceBusinessId)).toEqual(original.map(row => row.referenceBusinessId))
  expect(rows?.every(row => row.sourceType === 'reference')).toBe(true)
  await page.reload()
  await expect(page.getByRole('heading', { name: '产品信息' })).toBeVisible()
  await page.getByRole('button', { name: /石头成本/ }).click()
  await expect(dialog.getByText('锆石 · 马眼形', { exact: true })).toBeVisible()
  await expect(dialog.getByRole('textbox', { name: '第1行明细费用备注', exact: true })).toHaveValue('保留关联回归')
  await expect(dialog.getByRole('spinbutton', { name: '第1行单价', exact: true })).toHaveValue('2.8')
  await expect(dialog.getByRole('spinbutton', { name: '第3行单价', exact: true })).toHaveValue('')
  await expect(dialog.getByRole('spinbutton', { name: '第3行数量', exact: true })).toHaveValue('6')
  await page.screenshot({ path: `test-results/history-reference-${info.project.name}.png`, fullPage: true })
})
