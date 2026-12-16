import { expect, test } from '@playwright/test'
import { resolve } from 'node:path'
import { cell, edit, fixture, saveChanges } from './production-table-fixture'

test.setTimeout(60_000)

test('production workspace no longer exposes bulk follower assignment', async ({ page }) => {
  await fixture(page)
  await expect(page.getByRole('button', { name: '批量选择跟单员', exact: true })).toHaveCount(0)
})

test('homepage text and numeric cells save only after the explicit button and preserve zero', async ({ page }, info) => {
  const f = await fixture(page)
  const sku = await edit(page, 'businessSku')
  await sku.fill('00012-NEW')
  expect(f.writes).toHaveLength(0)
  await sku.press('Tab')
  await saveChanges(page)
  await expect(cell(page, 'businessSku')).toContainText('00012-NEW')
  await expect.poll(() => f.writes.length).toBe(1)
  expect(f.writes[0].body).toEqual({ sku: '00012-NEW' })
  const quantity = await edit(page, 'orderQuantity')
  await quantity.fill('0')
  await quantity.press('Enter')
  await saveChanges(page)
  await expect(cell(page, 'orderQuantity')).toContainText('0')
  expect(f.writes[1].body).toEqual({ inline: true, orderQuantity: 0 })
  const requirements = await edit(page, 'productionRequirements')
  await expect(requirements).toHaveCSS('resize', 'none')
  expect((await requirements.boundingBox())!.height).toBeGreaterThanOrEqual(140)
  const textScroll = cell(page, 'productionRequirements').locator('.production-row-cell-scroll')
  await expect(textScroll).toHaveCSS('overflow-y', 'hidden')
  expect(await textScroll.evaluate((element) => element.scrollHeight - element.clientHeight)).toBeLessThanOrEqual(1)
  await expect.poll(async () => (await requirements.boundingBox())!.x + (await requirements.boundingBox())!.width - (await cell(page, 'productionRequirements').locator('..').locator('[data-production-actions]').boundingBox())!.x).toBeLessThanOrEqual(0)
  await page.screenshot({ path: info.outputPath('long-text-editing.png') })
  await requirements.fill('第一行要求\n第二行保留')
  await requirements.press('Control+Enter')
  await saveChanges(page)
  await expect(cell(page, 'productionRequirements')).toContainText('第二行保留')
  await expect(page.getByRole('status').filter({ hasText: /业务数据已保存/ })).toBeVisible()
  expect(f.records[0].status).toBe('待指派跟单员')
  await expect(page).toHaveURL(/\/production-orders$/)
  await page.screenshot({ path: info.outputPath('text-saved.png') })
})

test('dropdown changes wait for explicit save, Escape cancels, sample has no mold', async ({ page }, testInfo) => {
  const f = await fixture(page)
  const urgencyCell = cell(page, 'urgency')
  const urgencyBounds = await urgencyCell.boundingBox()
  const urgencyEdit = urgencyCell.getByRole('button', { name: /^编辑 / })
  const urgencyEditBounds = await urgencyEdit.boundingBox()
  expect(urgencyEditBounds!.width).toBeGreaterThanOrEqual(urgencyBounds!.width - 20)
  expect(urgencyEditBounds!.height).toBeGreaterThanOrEqual(urgencyBounds!.height - 2)
  expect(Math.abs((urgencyEditBounds!.x + urgencyEditBounds!.width / 2) - (urgencyBounds!.x + urgencyBounds!.width / 2))).toBeLessThanOrEqual(1)
  if (testInfo.project.name === 'narrow-desktop') {
    for (const field of ['sku', 'image']) {
      await expect(page.locator(`.production-workspace-table tbody [data-production-field='${field}']`).first()).toHaveCSS('left', 'auto')
    }
    await urgencyEdit.click()
  } else {
    await urgencyCell.click({ position: { x: urgencyBounds!.width - 14, y: urgencyBounds!.height / 2 } })
  }
  const urgency = urgencyCell.getByRole('combobox')
  await expect(urgency).toHaveAttribute('aria-expanded', 'true')
  await page.getByRole('option', { name: '正常交期', exact: true }).click()
  expect(f.writes).toHaveLength(0)
  await urgency.press('Tab')
  await saveChanges(page)
  await expect(cell(page, 'urgency')).toContainText('正常交期')
  expect(f.writes[0].body).toEqual({ inline: true, urgency: '正常交期' })
  const type = await edit(page, 'orderType')
  await page.getByRole('option', { name: '样品', exact: true }).click()
  await type.press('Escape')
  await expect(cell(page, 'orderType')).toContainText('大货')
  expect(f.writes).toHaveLength(1)
  const typeAgain = await edit(page, 'orderType')
  await page.getByRole('option', { name: '样品', exact: true }).click()
  await typeAgain.press('Tab')
  await saveChanges(page)
  await expect(cell(page, 'orderType')).toContainText('样品')
  await expect(cell(page, 'needsMold').getByRole('button', { name: /^编辑 / })).toHaveCount(0)
  expect(f.records[0].needsMold).toBe(false)
  expect(f.records[0].status).toBe('待指派跟单员')
})

test('long production text has no obstructive native title popup', async ({ page }) => {
  const f = await fixture(page)
  f.records[0]!.remark = '测试备注长文本，使用页面编辑入口查看完整内容。'
  f.records[0]!.quoteDetails = '测试报价明细长文本，避免悬浮时遮挡相邻列。'
  await page.reload()
  for (const field of ['productionRequirements', 'remark', 'quoteDetails']) {
    await expect(cell(page, field).locator('p')).not.toHaveAttribute('title')
  }
})

test('read-only production text stays inline without a blocking preview', async ({ page }) => {
  const f = await fixture(page, 'production_reader', true)
  f.records[0]!.remark = '只读备注全文仍可查看。'
  f.records[0]!.quoteDetails = '只读报价明细全文仍可查看。'
  await page.reload()
  for (const [field, value] of [['productionRequirements', f.records[0]!.productionRequirements], ['remark', f.records[0]!.remark], ['quoteDetails', f.records[0]!.quoteDetails]] as const) {
    await expect(cell(page, field).locator('p')).toHaveText(value)
    await expect(cell(page, field).locator('p')).not.toHaveAttribute('title')
    await expect(cell(page, field).getByRole('button', { name: /全文/ })).toHaveCount(0)
  }
  await expect(page.getByRole('dialog', { name: /全文/ })).toHaveCount(0)
})

test('single handler and quoter choices show avatar beside each person name', async ({ page }) => {
  const f = await fixture(page, 'sales', true)
  const handlerCell = cell(page, 'handler')
  await edit(page, 'handler')
  const handlerPicker = handlerCell.getByRole('combobox')
  await expect(handlerPicker).toHaveAttribute('aria-expanded', 'true')
  await expect(handlerPicker.getByRole('img', { name: '测试跟单员头像' })).toBeVisible()
  const handlerOption = page.getByRole('option', { name: '新跟单员' })
  await expect(handlerOption.getByRole('img', { name: '新跟单员头像' })).toBeVisible()
  await handlerOption.click()
  await handlerPicker.press('Tab')
  await saveChanges(page)
  await expect.poll(() => f.writes.length).toBe(1)
  expect(f.writes[0]).toEqual({ url: '/api/production-workspace/' + f.records[0]!.id + '/handler-assignment', body: { handlerId: 'follower-new' } })

  await fixture(page, 'order_follower', true)
  const quoterCell = cell(page, 'quoter', 5)
  await edit(page, 'quoter', 5)
  await expect(quoterCell.getByRole('combobox')).toHaveAttribute('aria-expanded', 'true')
  const quoterOption = page.getByRole('option', { name: '新报价员' })
  await expect(quoterOption.getByRole('img', { name: '新报价员头像' })).toBeVisible()
})

test('failure preserves the changed value and retries the exact field', async ({ page }) => {
  const f = await fixture(page)
  f.fail()
  const sku = await edit(page, 'businessSku')
  await sku.fill('RETRY-001')
  await sku.press('Tab')
  await saveChanges(page)
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(cell(page, 'businessSku')).toContainText('RETRY-001')
  expect(f.records[0].sku).toBe('GSE2554-1')
  await page.getByRole('button', { name: '重试保存', exact: true }).click()
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(cell(page, 'businessSku')).toContainText('RETRY-001')
  expect(f.writes.map((write) => write.body)).toEqual([{ sku: 'RETRY-001' }, { sku: 'RETRY-001' }])
})

test('explicit save serializes same-order requests and blocks duplicate submissions', async ({ page }) => {
  const f = await fixture(page)
  const sku = await edit(page, 'businessSku')
  await sku.fill('SERIAL-001')
  const quantity = await edit(page, 'orderQuantity')
  await quantity.fill('40')
  expect(f.writes).toHaveLength(0)
  f.hold()
  try {
    await page.getByRole('button', { name: /^保存/ }).click()
    await expect.poll(() => f.writes.length).toBe(1)
    await expect(page.getByRole('status').filter({ hasText: /^正在保存$/ })).toBeVisible()
    await expect(page.getByRole('button', { name: /^保存/ })).toBeDisabled()
    await expect(cell(page, 'businessSku').locator('[data-production-edit-trigger]')).toBeDisabled()
  } finally { f.release() }
  await expect.poll(() => f.writes.length).toBe(2)
  await expect(page.getByRole('button', { name: /^保存/ })).toHaveCount(0)
  await expect(cell(page, 'orderQuantity')).toContainText('40')
  expect(f.writes.map((write) => write.body)).toEqual([{ sku: 'SERIAL-001' }, { inline: true, orderQuantity: 40 }])
})

for (const status of [401, 409]) {
  test('save status ' + status + ' retains the draft and permits explicit cancellation', async ({ page }) => {
    const f = await fixture(page)
    f.fail(status)
    const sku = await edit(page, 'businessSku')
    await sku.fill('UNSAVED-' + status)
    await sku.press('Tab')
    await saveChanges(page)
    if (status === 401) {
      const checkLogin = page.getByRole('button', { name: '我已登录，重新检查', exact: true })
      await expect(checkLogin).toBeVisible()
      await expect(cell(page, 'businessSku')).toContainText('UNSAVED-401')
      expect(f.writes).toHaveLength(1)
      await checkLogin.click()
      await expect(checkLogin).toHaveCount(0)
    } else {
      await expect(page.getByRole('alert')).toBeVisible()
    }
    await expect(cell(page, 'businessSku')).toContainText('UNSAVED-' + status)
    expect(f.records[0].sku).toBe('GSE2554-1')
    await page.getByRole('button', { name: '取消修改', exact: true }).click()
    await expect(cell(page, 'businessSku')).toContainText('GSE2554-1')
    expect(f.writes).toHaveLength(1)
  })
}

test('readonly cells do not open details and unauthorized rows have no editor', async ({ page }) => {
  const f = await fixture(page)
  for (const field of ['sku', 'businessSku', 'orderType', 'productionRequirements']) await expect(cell(page, field, 4).getByRole('button', { name: /^编辑 / })).toHaveCount(0)
  for (const field of ['status', 'recordId']) { await expect(cell(page, field).getByRole('button', { name: /^编辑 / })).toHaveCount(0); await cell(page, field).click() }
  await expect(page).toHaveURL(/\/production-orders$/)
  expect(f.writes).toHaveLength(0)
  await page.getByRole('checkbox', { name: '选择生产单 SC202610280001', exact: true }).check()
  await expect(page.getByRole('checkbox', { name: '选择生产单 SC202610280001', exact: true })).toBeChecked()
  await expect(page.getByRole('button', { name: '查看生产单 SC202610280001', exact: true })).toHaveCount(0)
  await page.locator('tbody tr').first().locator('td').nth(1).click()
  await expect(page).toHaveURL(/\/production-orders$/)
})

test('follower edits its explicit SKU source while the dynamic SKU stays readonly', async ({ page }) => {
  const f = await fixture(page, 'order_follower')
  await expect(cell(page, 'sku').locator('[data-production-edit-trigger]')).toHaveCount(0)
  const sku = await edit(page, 'followerSku', 5)
  await sku.fill('FOLLOW-UPDATED')
  await sku.press('Tab')
  await saveChanges(page)
  await expect(cell(page, 'followerSku', 5)).toContainText('FOLLOW-UPDATED')
  expect(f.writes[0].body).toEqual({ followerSku: 'FOLLOW-UPDATED' })
  expect(f.records[5].businessSku).toBe('GSE2554-6')
})

test('invalid input stays recoverable; a committed save is not repeated on list-refresh failure', async ({ page }) => {
  const f = await fixture(page)
  const quantity = await edit(page, 'orderQuantity')
  await quantity.fill('-1')
  await quantity.press('Tab')
  await saveChanges(page)
  await expect(page.getByRole('alert')).toContainText('不小于 0')
  expect(f.writes).toHaveLength(0)
  await page.getByRole('button', { name: '取消修改', exact: true }).click()
  await expect(cell(page, 'orderQuantity')).toContainText('25')
  f.failRefresh()
  const sku = await edit(page, 'businessSku')
  await sku.fill('SAVED-REFRESH-FAILED')
  await sku.press('Tab')
  await saveChanges(page)
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(page.getByRole('button', { name: '重试保存', exact: true })).toHaveCount(0)
  expect(f.records[0].sku).toBe('SAVED-REFRESH-FAILED')
  await expect(cell(page, 'businessSku')).toContainText('SAVED-REFRESH-FAILED')
  expect(f.writes).toHaveLength(1)
})

test('table preview keeps the current visual style and supports an active dropdown', async ({ page }, info) => {
  await fixture(page)
  if (info.project.name === 'desktop') await page.setViewportSize({ width: 1697, height: 957 })
  const urgency = await edit(page, 'urgency')
  await expect(urgency).toBeVisible()
  await page.screenshot({ path: resolve('logs/production-table-preview-20261028-' + info.project.name + '.png') })
  await urgency.press('Escape')
  const requirements = await edit(page, 'productionRequirements')
  await expect(requirements).toBeVisible()
  await page.screenshot({ path: info.outputPath('requirements-editor.png') })
  await requirements.press('Escape')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
})
