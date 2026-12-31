import { type Page } from '@playwright/test'

export async function openWorkspaceOperationMenu(page: Page, category: string, mode: 'toolbar' | 'context' = 'toolbar') {
  const trigger = page.getByRole(mode === 'toolbar' ? 'button' : 'menuitem', { name: category, exact: true })
    .and(page.locator('[data-workspace-operation-category]'))
  if (await trigger.getAttribute('aria-expanded') !== 'true') await trigger.click()
  return page.getByRole('menu', { name: category, exact: true })
}

export async function clickWorkspaceOperation(page: Page, category: string, name: string) {
  const menu = await openWorkspaceOperationMenu(page, category)
  await menu.getByRole('menuitem', { name, exact: true }).click()
}
