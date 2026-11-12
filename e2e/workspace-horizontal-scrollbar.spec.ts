import { expect, test, type Page } from '@playwright/test'
import { cell, edit, fixture } from './production-table-fixture'
import { mockUiWorkspaces } from './ui-workspace-fixtures'

// Headless Chromium otherwise launches with --hide-scrollbars, preventing native thumb interaction.
test.use({ launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] } })
test.describe.configure({ timeout: 90_000 })

async function displayOption(page: Page, name: string) {
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.getByRole('button', { name: '显示设置', exact: true }).click()
  await page.getByRole('radio', { name, exact: true }).check()
  await page.keyboard.press('Escape')
}

async function expectWorkingBar(page: Page, position: 'top' | 'bottom') {
  const viewport = page.locator('[data-workspace-table-scroll]')
  const bar = page.locator('[data-workspace-table-h-scroll]')
  await expect(bar).toHaveAttribute('data-position', position)
  await expect(bar).toHaveAttribute('data-overflowing', 'true')
  await expect(bar).toBeVisible()
  expect((await bar.boundingBox())!.height).toBe(12)
  const tableBox = (await viewport.boundingBox())!
  const barBox = (await bar.boundingBox())!
  expect(Math.abs(position === 'top' ? barBox.y + barBox.height - tableBox.y : barBox.y - tableBox.y - tableBox.height)).toBeLessThanOrEqual(1)
  await bar.scrollIntoViewIfNeeded()
  await viewport.evaluate((element) => { element.scrollLeft = 0 })
  await expect.poll(() => bar.evaluate((element) => element.scrollLeft)).toBe(0)
  const metrics = await bar.evaluate((element) => ({ width: element.clientWidth, total: element.scrollWidth }))
  const box = (await bar.boundingBox())!
  const thumbCenter = metrics.width * metrics.width / metrics.total / 2
  await page.mouse.move(box.x + thumbCenter, box.y + box.height - 5)
  await page.mouse.down()
  await page.mouse.move(box.x + thumbCenter + 80, box.y + box.height - 5, { steps: 5 })
  await page.mouse.up()
  await expect.poll(() => viewport.evaluate((element) => element.scrollLeft)).toBeGreaterThan(20)
  await expect.poll(async () => Math.abs(await bar.evaluate((element) => element.scrollLeft) - await viewport.evaluate((element) => element.scrollLeft))).toBeLessThanOrEqual(1)
  await viewport.evaluate((element) => { element.scrollLeft = 120 })
  await expect.poll(() => bar.evaluate((element) => element.scrollLeft)).toBe(120)
}

test('production renders and drags the selected horizontal scrollbar, persists it and keeps drafts', async ({ page }, testInfo) => {
  if (testInfo.project.name === 'desktop') await page.setViewportSize({ width: 1697, height: 956 })
  const f = await fixture(page)
  await expectWorkingBar(page, 'top')
  await page.evaluate(() => { document.querySelector<HTMLElement>('[data-workspace-table-scroll]')!.scrollLeft = 0 })
  const input = await edit(page, 'expectedQuantity')
  await input.fill('321')
  await input.blur()
  await displayOption(page, '底部')
  await expectWorkingBar(page, 'bottom')
  await displayOption(page, '顶部')
  await expectWorkingBar(page, 'top')
  await expect(cell(page, 'expectedQuantity')).toContainText('321')
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.screenshot({ path: testInfo.outputPath('production-top-scrollbar.png') })
  await displayOption(page, '列表')
  await expect(page.locator('[data-workspace-table-h-scroll]')).toHaveCount(0)
  await expect(page.locator('[data-workspace-table-scroll]')).toHaveCSS('overflow-y', 'auto')
  await expect(cell(page, 'expectedQuantity')).toContainText('321')
  await displayOption(page, '整页')
  await expectWorkingBar(page, 'top')
  expect(f.writes).toEqual([])
})

test('production hides the extra bar when columns fit and detects overflow after changing fields', async ({ page }) => {
  await fixture(page, 'sales', false, false, ['businessSku'])
  const bar = page.locator('[data-workspace-table-h-scroll]')
  await expect(bar).toHaveAttribute('data-overflowing', 'false')
  await expect(bar).toHaveCSS('height', '0px')
  await page.getByRole('button', { name: '字段配置', exact: true }).click()
  await page.getByRole('button', { name: '恢复默认', exact: true }).click()
  await page.keyboard.press('Escape')
  await expectWorkingBar(page, 'top')
  await displayOption(page, '底部')
  await page.reload()
  await expect(page.locator('tbody tr')).toHaveCount(6)
  await expectWorkingBar(page, 'bottom')
})

for (const [path, api] of [
  ['/quotes', '/api/quotes'],
  ['/labor-fee', '/api/labor-fee-confirmations'],
  ['/supplier-contracts', '/api/supplier-contracts'],
]) {
  test(`${path} keeps both horizontal scrollbar positions operational`, async ({ page }) => {
    const state = await mockUiWorkspaces(page, api)
    await page.goto(path)
    await expect(page.locator('tbody tr').first()).toBeVisible()
    for (const position of ['top', 'bottom'] as const) {
      await displayOption(page, position === 'top' ? '顶部' : '底部')
      // Wide default layouts in these workspaces must expose the real scrollbar.
      await expectWorkingBar(page, position)
    }
    expect(state.writes).toEqual([])
  })
}
