import { expect, test } from '@playwright/test'
import { selectFieldValue } from './fieldSelect'
import { fixture } from './production-table-fixture'

test('choosing a search scope before typing does not reread the untouched list', async ({ page }) => {
  const f = await fixture(page)
  const reads = f.reads()
  await selectFieldValue(page.getByRole('combobox', { name: '搜索范围', exact: true }).first(), '生产要求', 'requirements')
  await expect(page.getByLabel('搜索', { exact: true })).toBeFocused()
  await page.waitForTimeout(800)
  expect(f.reads()).toBe(reads)
})
