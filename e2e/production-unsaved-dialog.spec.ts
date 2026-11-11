import { expect, test } from '@playwright/test'
import { cell, edit, fixture, saveChanges } from './production-table-fixture'

test('F5 and refresh shortcuts use the app dialog and cancellation preserves the draft', async ({ page }) => {
  const f = await fixture(page)
  const native: string[] = []
  page.on('dialog', async (dialog) => { native.push(dialog.type()); await dialog.dismiss() })
  const input = await edit(page, 'businessSku')
  await input.fill('KEEP-UNSAVED')
  await input.press('Tab')
  for (const key of ['F5', 'Control+r', 'Meta+r']) {
    await page.keyboard.press(key)
    const dialog = page.getByRole('dialog', { name: '有未保存的修改', exact: true })
    await expect(dialog).toBeVisible()
    await expect(dialog).toHaveClass(/ui-dialog/)
    await expect(dialog.getByText('刷新此页面后，尚未保存的内容将丢失。', { exact: true })).toBeVisible()
    await dialog.getByRole('button', { name: '继续编辑', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await expect(cell(page, 'businessSku')).toContainText('KEEP-UNSAVED')
  }
  expect(native).toEqual([])
  expect(f.writes).toHaveLength(0)
  await saveChanges(page)
})

test('confirmed reload discards only after confirmation without a second native prompt', async ({ page }) => {
  const f = await fixture(page)
  const native: string[] = []
  page.on('dialog', async (dialog) => { native.push(dialog.type()); await dialog.dismiss() })
  const input = await edit(page, 'businessSku')
  await input.fill('DISCARD-ON-CONFIRM')
  await input.press('Tab')
  await page.keyboard.press('F5')
  const dialog = page.getByRole('dialog', { name: '有未保存的修改', exact: true })
  await expect(dialog).toBeVisible()
  await Promise.all([page.waitForEvent('domcontentloaded'), dialog.getByRole('button', { name: '仍要刷新', exact: true }).click()])
  await expect(cell(page, 'businessSku')).toContainText('GSE2554-1')
  expect(native).toEqual([])
  expect(f.writes).toHaveLength(0)
})

test('in-app navigation shares the same warning and continue-editing action', async ({ page }) => {
  const f = await fixture(page)
  const input = await edit(page, 'businessSku')
  await input.fill('NAVIGATION-DRAFT')
  await input.press('Tab')
  await page.locator('a[href="/quotes"]').click()
  const dialog = page.getByRole('dialog', { name: '有未保存的修改', exact: true })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('button', { name: '仍要离开', exact: true })).toBeVisible()
  await dialog.getByRole('button', { name: '继续编辑', exact: true }).click()
  expect(new URL(page.url()).pathname).toBe('/production-orders')
  await expect(cell(page, 'businessSku')).toContainText('NAVIGATION-DRAFT')
  expect(f.writes).toHaveLength(0)
  await saveChanges(page)
})

test('browser initiated reload retains the native data-loss fallback', async ({ page }) => {
  const f = await fixture(page)
  const input = await edit(page, 'businessSku')
  await input.fill('NATIVE-FALLBACK')
  await input.press('Tab')
  const event = page.waitForEvent('dialog')
  const reload = page.reload({ timeout: 5000 }).catch((error: Error) => error)
  const dialog = await event
  expect(dialog.type()).toBe('beforeunload')
  await dialog.dismiss()
  await reload
  await expect(cell(page, 'businessSku')).toContainText('NATIVE-FALLBACK')
  expect(f.writes).toHaveLength(0)
  await saveChanges(page)
})
