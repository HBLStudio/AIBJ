import { expect, type Page } from '@playwright/test'

export async function dismissProductionIntro(page: Page) {
  const invite = page.getByRole('dialog', { name: '生产工作台快速上手', exact: true })
  await invite.getByRole('button', { name: '以后再说', exact: true }).click()
  await expect(invite).toBeHidden()
}
