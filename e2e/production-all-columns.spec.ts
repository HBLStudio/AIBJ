import { productionFields } from '../web/src/productionWorkspaceTypes'
import { expect, test } from '@playwright/test'
import { cell, edit, fixture, saveChanges } from './production-table-fixture'

test.setTimeout(60_000)

test('remaining editable columns save and handler selection stays at assignment', async ({ page }) => {
  const f = await fixture(page, 'sales', true)
  for (const field of ['gramWeight', 'castingWeight']) {
    const input = await edit(page, field)
    await input.fill('0')
    await input.press('Tab')
    await saveChanges(page)
    await expect(cell(page, field)).toContainText('0')
    expect(f.writes.at(-1)?.body).toEqual({ [field]: '0' })
  }
  const style = await edit(page, 'style')
  const current = await style.inputValue()
  const option = await style.locator('option').evaluateAll((items, selected) => items.map((item) => (item as HTMLOptionElement).value).find((value) => value && value !== selected), current)
  await style.selectOption(option!)
  await style.press('Tab')
    await saveChanges(page)
  await expect.poll(() => f.writes.length).toBe(3)
  const person = await edit(page, 'handler')
  await expect(person.locator('option', { hasText: '新跟单员' })).toHaveCount(1)
  await person.selectOption('follower-new')
  await person.press('Tab')
    await saveChanges(page)
  await expect(cell(page, 'handler')).toContainText('新跟单员')
  expect(f.writes.at(-1)?.body).toEqual({ ids: [f.records[0].id], handlerId: 'follower-new', submit: false })
  expect(f.records[0].status).toBe('待指派跟单员')
  await expect(page).toHaveURL(/\/production-orders$/)
})

test('supplier and quoter save separately and purchaser follows supplier roster', async ({ page }) => {
  const f = await fixture(page, 'order_follower', true)
  const supplier = await edit(page, 'supplier', 5)
  await supplier.selectOption('测试供应商')
  await supplier.press('Tab')
    await saveChanges(page)
  await expect(cell(page, 'supplier', 5)).toContainText('测试供应商')
  await expect(cell(page, 'purchaser', 5)).toContainText('新采购员')
  const quoter = await edit(page, 'quoter', 5)
  await quoter.selectOption('quoter-new')
  await quoter.press('Tab')
    await saveChanges(page)
  await expect(cell(page, 'quoter', 5)).toContainText('新报价员')
  expect(f.writes.map((write) => write.body)).toEqual([{ supplier: '测试供应商' }, { quoterUnionId: 'quoter-new' }])
  expect(f.writes.every((write) => write.url.endsWith('/supplier-draft'))).toBe(true)
  expect(f.records[5].status).toBe('待确认供应商')
  await expect(cell(page, 'quoter', 0).getByRole('button', { name: /^编辑 / })).toHaveCount(0)
})

test('logo and DXF upload from homepage and failure preserves selected files', async ({ page }) => {
  await fixture(page, 'sales', true)
  let fail = true
  const uploaded: string[] = []
  await page.route('**/api/production-workspace/*', async (route) => {
    if (route.request().method() !== 'PATCH' || !route.request().headers()['content-type']?.includes('multipart/form-data')) return route.fallback()
    uploaded.push(route.request().postData() ?? '')
    return route.fulfill({ status: fail ? 503 : 200, json: fail ? { error: 'service_unavailable' } : { saved: true } })
  })
  await cell(page, 'customerLogos').getByRole('button', { name: /^上传 / }).click()
  const panel = page.getByRole('dialog')
  await expect(panel.getByText('暂无附件')).toBeVisible()
  await panel.getByLabel('选择客户 Logo', { exact: true }).setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j7mQAAAAASUVORK5CYII=', 'base64') })
  await panel.getByRole('button', { name: '上传并保存' }).click()
  await expect(panel.getByRole('alert')).toBeVisible()
  await expect(panel.getByRole('button', { name: '查看待上传 logo.png', exact: true })).toBeVisible()
  fail = false
  await panel.getByRole('button', { name: '上传并保存' }).click()
  await expect(panel.getByRole('status')).toHaveText('已保存')
  expect(uploaded[1]).toContain('name="customerLogos"')
  await panel.getByRole('button', { name: '关闭字段面板' }).click()
  await cell(page, 'dxfFiles').getByRole('button', { name: /^上传 / }).click()
  await panel.getByLabel('选择DXF', { exact: true }).setInputFiles({ name: 'cut.dxf', mimeType: 'application/dxf', buffer: Buffer.from('0 SECTION\n0 EOF') })
  await panel.getByRole('button', { name: '上传并保存' }).click()
  await expect(panel.getByRole('status')).toHaveText('已保存')
  expect(uploaded.at(-1)).toContain('name="dxfFiles"')
  await panel.getByRole('button', { name: '关闭字段面板' }).click()
  await expect(page).toHaveURL(/\/production-orders$/)
})

test('workflow and source columns show values without inline action links', async ({ page }) => {
  const f = await fixture(page, 'sales', true)
  const workflowFields = ['cadResult', 'sampleResult', 'status', 'orderStatus'].filter((id) => productionFields.some((field) => field.id === id))
  expect(workflowFields.length).toBeGreaterThanOrEqual(2)
  for (const field of workflowFields) {
    await expect(cell(page, field).getByRole('button', { name: /^办理 / })).toHaveCount(0)
    await expect(cell(page, field)).toContainText(/.+/)
  }
  await expect(page.getByText('查看/办理', { exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /^办理 / })).toHaveCount(0)
  for (const field of ['salesperson', 'purchaser']) {
    await expect(cell(page, field).getByRole('button', { name: /^查看 / })).toHaveCount(0)
    await expect(cell(page, field).locator('[title]').first()).toHaveAttribute('title', /.+/)
  }
  await expect(page.getByText('查看来源', { exact: true })).toHaveCount(0)
  for (const field of ['saleExchangeRate', 'salePriceRmb', 'createdAt', 'createMethod', 'recordId']) await expect(cell(page, field).locator('[title]').first()).toHaveAttribute('title', /.+/)
  expect(f.writes).toHaveLength(0)
})

test('new numeric and person columns support the existing downward fill', async ({ page }) => {
  const f = await fixture(page, 'sales', true)
  const weight = await edit(page, 'gramWeight')
  await weight.fill('3.5')
  await weight.press('Tab')
    await saveChanges(page)
  await expect.poll(() => f.writes.length).toBe(1)
  await cell(page, 'gramWeight').hover()
  const sourceHandle = cell(page, 'gramWeight').getByRole('button', { name: /填充/ })
  await sourceHandle.focus()
  await sourceHandle.press('Enter')
  await expect(cell(page, 'gramWeight', 1)).toContainText('3.5')
  await saveChanges(page)
  const handler = await edit(page, 'handler')
  await handler.selectOption('follower-new')
  await handler.press('Tab')
    await saveChanges(page)
  await expect(cell(page, 'handler')).toContainText('新跟单员')
  await cell(page, 'handler').hover()
  await cell(page, 'handler').getByRole('button', { name: /填充/ }).focus()
  await cell(page, 'handler').getByRole('button', { name: /填充/ }).press('Enter')
  await expect(cell(page, 'handler', 1)).toContainText('新跟单员')
  await saveChanges(page)
  expect(f.records[1].status).toBe('待指派跟单员')
})

test('CAD new version can replace ten existing drawings from the homepage', async ({ page }) => {
  const f = await fixture(page, 'order_follower', true)
  f.records[5].status = '待提交CAD'
  await page.reload()
  await expect(cell(page, 'cadImages', 5).getByRole('button', { name: /^上传 / })).toBeVisible()
  const files = Array.from({ length: 10 }, (_, index) => ({ fileToken: 'old' + index, name: '旧版' + index + '.png', url: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j7mQAAAAASUVORK5CYII=' }))
  let uploaded = ''
  await page.route('**/api/production-workspace/' + f.records[5].id, async (route) => {
    if (route.request().method() === 'PATCH') { uploaded = route.request().postData() ?? ''; return route.fulfill({ json: { saved: true } }) }
    return route.fulfill({ json: { ...f.records[5], payload: {}, cadImages: files, actions: ['submit_cad'] } })
  })
  await cell(page, 'cadImages', 5).getByRole('button', { name: /^上传 / }).click()
  const panel = page.getByRole('dialog')
  await expect(panel.getByText('新上传的 CAD 会作为新版本替换当前 CAD 图纸。')).toBeVisible()
  await panel.getByLabel('选择CAD 图', { exact: true }).setInputFiles({ name: 'new.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j7mQAAAAASUVORK5CYII=', 'base64') })
  await panel.getByRole('button', { name: '上传并保存' }).click()
  await expect(panel.getByRole('status')).toHaveText('已保存')
  expect(uploaded).toContain('name="cadImages"')
  await panel.getByRole('button', { name: '关闭字段面板' }).click()
})
