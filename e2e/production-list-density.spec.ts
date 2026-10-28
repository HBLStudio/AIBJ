import { expect, test } from '@playwright/test'
import { cell, edit, fixture, saveChanges } from './production-table-fixture'

test('row density expands saved, readonly and draft text to use the available height', async ({ page }) => {
  if (test.info().project.name === 'desktop') await page.setViewportSize({ width: 1697, height: 957 })
  const f = await fixture(page)
  const requirements = '按确认图纸制作，电镀浅金色，检查镶嵌、内圈刻字及配套包装。'.repeat(16)
  f.records[0].productionRequirements = requirements
  f.records[0].quoteDetails = requirements
  f.records[4].productionRequirements = requirements
  await page.reload()
  const preview = cell(page, 'productionRequirements').locator('p')
  const chooseHeight = async (label: string, lines: number) => {
    await page.getByRole('button', { name: '显示设置', exact: true }).click()
    await page.getByRole('radio', { name: label, exact: true }).check()
    await page.keyboard.press('Escape')
    await expect(preview).toHaveCSS('-webkit-line-clamp', String(lines))
    await expect.poll(async () => (await preview.boundingBox())?.height).toBe(lines * 20)
  }
  await chooseHeight('高', 5)
  await expect(cell(page, 'productionRequirements', 4).locator('p')).toHaveCSS('-webkit-line-clamp', '5')
  await expect(cell(page, 'quoteDetails').locator('p')).toHaveCSS('-webkit-line-clamp', '5')
  await chooseHeight('低', 2)
  await chooseHeight('中', 3)
  await chooseHeight('高', 5)
  expect(f.writes).toHaveLength(0)

  const input = await edit(page, 'productionRequirements')
  await input.fill(requirements + '草稿补充')
  await input.press('Tab')
  const draft = cell(page, 'productionRequirements').locator('span.line-clamp-3')
  await expect(draft).toHaveCSS('-webkit-line-clamp', '5')
  await expect.poll(async () => (await draft.boundingBox())?.height).toBe(100)
  expect(f.writes).toHaveLength(0)
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.screenshot({ path: test.info().outputPath('expanded-row-content.png') })
  f.fail()
  await saveChanges(page)
  await expect(page.getByRole('alert')).toHaveCount(1)
  await expect(draft).toHaveCSS('-webkit-line-clamp', '5')
})
