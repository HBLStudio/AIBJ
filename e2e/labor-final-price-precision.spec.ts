import { expect, test } from '@playwright/test'

test('labor final prices display three decimals and distinguish zero and missing values', async ({ page }) => {
  await page.route('**/api/auth/me', route => route.fulfill({ json: { user: {
    unionId: 'precision-quoter', name: '精度测试报价员', roles: [{ code: 'quoter', name: '报价员' }],
  } } }))
  const records = [3.547, 3.54, 0, null].map((finalAmount, index) => ({
    id: `precision-${index}`, feishuRecordId: `precision-${index}`, sku: `精度样本${index + 1}`,
    laborStatus: '报价处理', laborType: '原始工费', finalAmount,
    purchaseCost: 1.23, plateFee: 2.34, finalPlateFee: 3.45, syncStatus: 'synced',
  }))
  await page.route('**/api/labor-fee-confirmations?*', route => route.fulfill({
    json: { records, total: records.length, summary: { total: records.length, byStatus: { 报价处理: records.length } } },
  }))
  await page.goto('/labor-fee')
  await expect(page.getByText('精度样本1', { exact: true })).toBeVisible()
  const priceIndex = await page.locator('thead th').evaluateAll(headers =>
    headers.findIndex(header => header.textContent?.includes('最终价格')),
  )
  expect(priceIndex).toBeGreaterThan(-1)
  for (const [index, amount] of ['¥3.547', '¥3.540', '¥0.000', '未填写'].entries()) {
    const row = page.locator('tbody tr').filter({ hasText: `精度样本${index + 1}` })
    await expect(row.locator('td').nth(priceIndex)).toHaveText(amount)
    await expect(row.getByText('¥1.23', { exact: true })).toHaveCount(1)
    await expect(row.getByText('¥3.45', { exact: true })).toHaveCount(1)
  }
  await page.getByRole('button', { name: '筛选最终价格', exact: true }).scrollIntoViewIfNeeded()
  await page.screenshot({ path: `test-results/labor-final-price-${test.info().project.name}.png` })
})
