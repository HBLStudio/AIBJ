import { expect, type Page } from '@playwright/test'

export async function expectWorkspaceCondition(page: Page, text: string) {
  const conditions = page.getByRole('group', { name: '已应用筛选和排序', exact: true })
  await conditions.getByRole('button', { name: /^查看全部\d+项条件$/ }).click()
  const panel = page.getByRole('dialog', { name: '筛选和排序条件', exact: true })
  await expect(panel).toContainText(text)
  await page.keyboard.press('Escape')
  await expect(panel).toHaveCount(0)
}
