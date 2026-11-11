import { expect, test } from '@playwright/test'
import { cell, fixture, saveChanges } from './production-table-fixture'

test('binary fields toggle in one click and only persist on save', async ({ page }, testInfo) => {
  const f = await fixture(page, 'sales', false, false, ['needsCadConfirmation', 'needsMold', 'laborFlow'])
  for (const field of ['needsCadConfirmation', 'needsMold']) {
    const checkbox = cell(page, field).getByRole('checkbox')
    await expect(checkbox).not.toBeChecked()
    await checkbox.check()
    await expect(checkbox).toBeChecked()
  }
  expect(f.writes).toHaveLength(0)
  await expect(page.getByRole('listbox')).toHaveCount(0)
  await page.screenshot({ path: '.tmp/production-checkbox-' + testInfo.project.name + '.png' })
  await saveChanges(page)
  expect(f.writes.map(({ body }) => body)).toEqual([{ inline: true, needsCadConfirmation: true }, { inline: true, needsMold: true }])
  await cell(page, 'needsMold').getByRole('checkbox').uncheck()
  await saveChanges(page)
  expect(f.writes.at(-1)?.body).toEqual({ inline: true, needsMold: false })
})

test('checkbox changes support keyboard undo redo and cancellation', async ({ page }) => {
  const f = await fixture(page, 'sales', false, false, ['needsMold'])
  const checkbox = cell(page, 'needsMold').getByRole('checkbox')
  await checkbox.focus()
  await checkbox.press('Space')
  await expect(checkbox).toBeChecked()
  await checkbox.press('Control+z')
  await expect(checkbox).not.toBeChecked()
  await checkbox.press('Control+y')
  await expect(checkbox).toBeChecked()
  await checkbox.press('Enter')
  await expect(checkbox).not.toBeChecked()
  await expect(page.getByRole('button', { name: /^保存/ })).toHaveCount(0)
  expect(f.writes).toHaveLength(0)
})

test('failed saves retain checkbox drafts and allow retry', async ({ page }) => {
  const f = await fixture(page, 'sales', false, false, ['needsMold'])
  const checkbox = cell(page, 'needsMold').getByRole('checkbox')
  await checkbox.check()
  f.fail()
  await saveChanges(page)
  await expect(page.getByRole('alert')).toContainText('需要确认版种')
  await expect(checkbox).toBeChecked()
  expect(f.records[0].needsMold).toBe(false)
  await page.getByRole('button', { name: '重试保存', exact: true }).click()
  await expect.poll(() => f.records[0].needsMold).toBe(true)
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('locked rows keep labor checkbox read only outside supplier confirmation', async ({ page }) => {
  const f = await fixture(page, 'sales', false, false, ['needsCadConfirmation', 'needsMold', 'laborFlow'])
  await expect(cell(page, 'needsMold', 4).getByRole('checkbox')).toBeDisabled()
  await expect(cell(page, 'needsCadConfirmation', 5).getByRole('checkbox')).toBeDisabled()
  await expect(cell(page, 'laborFlow').getByRole('checkbox')).toBeDisabled()
  expect(f.writes).toHaveLength(0)
})

test('labor review choice saves as a local checkbox before supplier confirmation', async ({ page }) => {
  const f = await fixture(page, 'order_follower', false, false, ['laborFlow'])
  const target = cell(page, 'laborFlow', 5)
  const checkbox = target.getByRole('checkbox')
  await expect(checkbox).toBeChecked()
  await checkbox.uncheck()
  await expect(checkbox).not.toBeChecked()
  expect(f.writes).toHaveLength(0)
  await saveChanges(page)
  expect(f.writes).toHaveLength(1)
  expect(f.writes[0].url).toMatch(/\/supplier-draft$/)
  expect(f.writes[0].body).toEqual({ needLaborConfirmation: false })
  expect(f.records[5].laborFlow).toBe('否')
  expect(f.records[5].status).toBe('待确认供应商')
})

test('empty labor review choice defaults to checked and remains binary', async ({ page }) => {
  const f = await fixture(page, 'order_follower', false, false, ['laborFlow'])
  f.records[5].laborFlow = ''
  await page.reload()
  const checkbox = cell(page, 'laborFlow', 5).getByRole('checkbox')
  await expect(checkbox).toBeChecked()
  await expect(checkbox).toHaveJSProperty('indeterminate', false)
  await checkbox.uncheck()
  await saveChanges(page)
  expect(f.writes[0].body).toEqual({ needLaborConfirmation: false })
  expect(f.records[5].laborFlow).toBe('否')
})

test('checkbox focus preserves yes no copy and validated paste without saving', async ({ page }) => {
  const f = await fixture(page, 'sales', false, false, ['needsMold'])
  const checkbox = cell(page, 'needsMold').getByRole('checkbox')
  const copy = () => checkbox.evaluate((element) => {
    const clipboardData = new DataTransfer()
    element.dispatchEvent(new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData }))
    return clipboardData.getData('text/plain')
  })
  await checkbox.focus()
  expect(await copy()).toBe('否')
  await checkbox.evaluate((element) => {
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', '是')
    element.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }))
  })
  await expect(checkbox).toBeChecked()
  expect(await copy()).toBe('是')
  expect(f.writes).toHaveLength(0)
  await saveChanges(page)
  expect(f.writes[0].body).toEqual({ inline: true, needsMold: true })
})

test('boolean field labels omit the question prefix', async ({ page }) => {
  await fixture(page, 'sales', false, false, ['needsCadConfirmation', 'needsMold', 'laborFlow'])
  for (const label of ['需要确认CAD', '需要确认版种', '需要工费审核']) {
    await expect(page.getByRole('columnheader').filter({ hasText: label })).toHaveCount(1)
  }
  await expect(page.getByRole('columnheader').filter({ hasText: '是否' })).toHaveCount(0)
})

test('unset booleans require an explicit choice instead of becoming false', async ({ page }) => {
  const f = await fixture(page, 'sales', false, false, ['needsMold'])
  Object.assign(f.records[0], { needsMold: null })
  await page.reload()
  const target = cell(page, 'needsMold')
  await expect(target.getByRole('checkbox')).toHaveCount(0)
  await expect(target).toContainText('—')
  await target.getByRole('button', { name: /^编辑 / }).click()
  await page.getByRole('listbox').getByRole('option', { name: '否', exact: true }).click()
  await page.getByRole('button', { name: /^保存/ }).click()
  await expect(target.getByRole('checkbox')).not.toBeChecked()
  expect(f.writes[0].body).toEqual({ inline: true, needsMold: false })
})
