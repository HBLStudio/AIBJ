import { expect, type Locator } from '@playwright/test'

export async function expectFieldValue(control: Locator, value: string) {
  await expect(control).toHaveAttribute('data-value', value)
}

export async function selectFieldValue(control: Locator, optionLabel: string, expectedValue = optionLabel) {
  const page = control.page()
  const name = await control.getAttribute('aria-label')
  if (!name) throw new Error('FieldSelect is missing aria-label')
  await control.click()
  const listbox = page.getByRole('listbox', { name, exact: true })
  await expect(listbox).toBeVisible()
  await listbox.getByRole('option', { name: optionLabel, exact: true }).click()
  await expect(listbox).toHaveCount(0)
  await expectFieldValue(control, expectedValue)
}

export async function expectFieldOptions(control: Locator, options: string[]) {
  const page = control.page()
  const name = await control.getAttribute('aria-label')
  if (!name) throw new Error('FieldSelect is missing aria-label')
  await control.click()
  const listbox = page.getByRole('listbox', { name, exact: true })
  await expect(listbox.getByRole('option')).toHaveText(options)
  await page.keyboard.press('Escape')
  await expect(listbox).toHaveCount(0)
}
