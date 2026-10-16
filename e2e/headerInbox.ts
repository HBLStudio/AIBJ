import { expect, type Page } from '@playwright/test'

export async function openHeaderInbox(page: Page) {
  const button = page.getByRole('button', { name: '通知', exact: true })
  const dialog = page.getByRole('dialog', { name: '通知' })
  if (!await dialog.isVisible()) await button.click()
  await expect(dialog).toBeVisible()
  return dialog
}

export async function closeHeaderInbox(page: Page) {
  const button = page.getByRole('button', { name: '通知', exact: true })
  const dialog = page.getByRole('dialog', { name: '通知' })
  if (await dialog.isVisible()) await button.click()
  await expect(dialog).toHaveCount(0)
}
