import { type Page } from '@playwright/test'

export async function reloadLaborAfterWorkflow(page: Page) {
  await page.locator('tbody').getByRole('button', { name: '提交工费审核', exact: true }).first().click()
}
