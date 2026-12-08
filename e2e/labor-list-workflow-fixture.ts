import { expect, type Page } from '@playwright/test'

export async function reloadLaborAfterWorkflow(page: Page) {
  await page.getByRole('button', { name: '涨价工费', exact: true }).first().click()
  const confirmation = page.getByRole('dialog', { name: '涨价工费', exact: true })
  await confirmation.getByRole('button', { name: '涨价工费', exact: true }).click()
  await expect(confirmation).toHaveCount(0)
}
