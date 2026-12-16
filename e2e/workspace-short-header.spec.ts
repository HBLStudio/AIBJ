import { expect, test, type Locator } from '@playwright/test'
import { mockUiWorkspaces, uiWorkspaces } from './ui-workspace-fixtures'

for (const workspace of uiWorkspaces) {
  test(`${workspace.path} 矮窗口可见首行，键盘切换搜索范围不带动页面`, async ({ page }, info) => {
    await page.setViewportSize({ width: info.project.name === 'desktop' ? 768 : 900, height: 480 })
    await mockUiWorkspaces(page, workspace.api)
    await page.goto(workspace.path)
    const row = page.locator('tbody tr').first()
    await expect(row).toBeVisible()
    expect(await row.evaluate(node => node.getBoundingClientRect().bottom)).toBeLessThanOrEqual(480)
    const scope = page.getByRole('combobox', { name: '搜索范围' })
    const search = page.getByRole('textbox', { name: '搜索', exact: true })
    const start = await page.evaluate(() => scrollY)
    await scope.click()
    const menu = page.locator('[data-field-select-menu]')
    await expect(menu.getByText(/多个关键词用空格分隔/)).toBeInViewport({ ratio: 1 })
    await page.keyboard.press('End')
    await expect(menu.getByRole('option').last()).toBeInViewport({ ratio: 0.95 })
    expect(await page.evaluate(() => scrollY)).toBe(start)
    await page.keyboard.press('Enter')
    await expect(search).toBeFocused()
    await expect(search).toHaveAttribute('placeholder', '搜索人员')
    await scope.click()
    await menu.getByRole('option', { name: 'SKU', exact: true }).click()
    await expect(search).toHaveAttribute('placeholder', '搜索SKU')
    expect(await page.evaluate(() => scrollY)).toBe(start)
  })
}

test('报价材质和款式可分别选择，重开后仍为一条组合条件', async ({ page }, info) => {
  await page.setViewportSize({ width: info.project.name === 'desktop' ? 1440 : 900, height: 560 })
  await mockUiWorkspaces(page, '/api/quotes')
  await page.goto('/quotes')
  const open = page.getByRole('button', { name: /^筛选(?:\s*1)?$/ })
  await open.click()
  const panel = page.getByRole('dialog', { name: '设置筛选条件' })
  await panel.getByRole('button', { name: '添加条件' }).click()
  await panel.getByRole('button', { name: '第1条筛选字段' }).click()
  await page.getByRole('option', { name: '材质·款式', exact: true }).click()
  const picked: string[] = []
  for (const label of ['材质', '款式']) {
    const toggle = panel.getByRole('button', { name: label, exact: true })
    await expect(toggle).toHaveText('选' + label)
    await expectReachable(toggle)
    expect(await toggle.locator('span').first().evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true)
    await toggle.click()
    const option = page.getByRole('listbox', { name: label, exact: true }).getByRole('option').first()
    picked.push((await option.innerText()).trim())
    await option.click()
    await page.keyboard.press('Escape')
  }
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-workspace-filter-count]')).toHaveText('1')
  await open.click()
  await expect(panel.locator('[data-workspace-filter-row]')).toHaveCount(1)
  await expect(panel.getByRole('button', { name: '材质', exact: true })).toHaveText(picked[0])
  await expect(panel.getByRole('button', { name: '款式', exact: true })).toHaveText(picked[1])
})

async function expectReachable(control: Locator) {
  await expect.poll(() => control.evaluate(node => {
    const rect = node.getBoundingClientRect()
    return rect.top >= 0 && rect.bottom <= innerHeight && node.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2))
  })).toBe(true)
}

for (const workspace of uiWorkspaces) {
  test(`${workspace.path}: 矮窗口表头筛选可以编辑、应用并逐层关闭`, async ({ page }, info) => {
    const height = info.project.name === 'desktop' ? 560 : 480
    await page.setViewportSize({ width: 900, height })
    await mockUiWorkspaces(page, workspace.api)
    await page.goto(workspace.path)
    const header = page.locator('thead th[data-workspace-header-filter-target]').filter({ hasText: '状态' }).first()
    const menu = page.locator('[data-workspace-header-filter-menu] [role=dialog]')
    const apply = menu.getByRole('button', { name: '应用', exact: true })
    const cancel = menu.getByRole('button', { name: '取消', exact: true })
    await header.click({ button: 'right' })
    await expectReachable(cancel)
    await expectReachable(apply)
    const content = menu.locator(':scope > div').nth(1)
    const available = await content.evaluate(node => node.clientHeight)
    console.info(workspace.path, height, '筛选正文可见高度', available)
    expect(available).toBeGreaterThan(240)
    await page.screenshot({ path: info.outputPath('short-filter.png') })
    if (workspace.path !== '/supplier-contracts') {
      for (const label of ['流程状态', '关联进度']) {
        const toggle = menu.getByRole('button', { name: label, exact: true })
        await expectReachable(toggle)
        await toggle.click()
        const search = menu.getByRole('textbox', { name: `搜索${label}` })
        await expect(search).toBeFocused()
        await expectReachable(search)
        const options = menu.getByRole('group', { name: `${label}候选值` }).getByRole('checkbox')
        const first = options.nth(1)
        await expectReachable(first)
        await first.check()
        await expect(first).toBeChecked()
        await expectReachable(apply)
        await page.keyboard.press('Escape')
        await expect(toggle).toBeFocused()
        await expect(toggle).toHaveAttribute('aria-expanded', 'false')
      }
      await apply.click()
      await expect(menu).toHaveCount(0)
      await expect(page.locator('[data-workspace-filter-count]')).toHaveText('2')
      await header.click({ button: 'right' })
      await menu.getByRole('button', { name: '为空', exact: true }).first().click()
      await cancel.click()
      await header.click({ button: 'right' })
      await expect(menu.getByRole('button', { name: '按选项', exact: true }).first()).toHaveAttribute('aria-pressed', 'true')
    }
    await page.keyboard.press('Escape')
    await expect(menu).toHaveCount(0)
    await expect(header).toBeFocused()
  })
}
