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
  const option = page.getByRole('listbox').getByRole('option', { selected: false }).first()
  const nextStyle = (await option.innerText()).trim()
  await option.click()
  await expect(style).toHaveAttribute('data-value', nextStyle)
  await style.press('Tab')
    await saveChanges(page)
  await expect.poll(() => f.writes.length).toBe(3)
  const person = await edit(page, 'handler')
  await page.getByRole('option', { name: /新跟单员/ }).click()
  await expect(person).toHaveAttribute('data-value', 'follower-new')
  await person.press('Tab')
    await saveChanges(page)
  await expect(cell(page, 'handler')).toContainText('新跟单员')
  expect(f.writes.at(-1)?.url).toBe('/api/production-workspace/' + f.records[0].id + '/handler-assignment')
  expect(f.writes.at(-1)?.body).toEqual({ handlerId: 'follower-new' })
  expect(f.records[0].status).toBe('待指派跟单员')
  await expect(page).toHaveURL(/\/production-orders$/)
})

test('supplier and quoter save separately and purchaser follows supplier roster', async ({ page }) => {
  const f = await fixture(page, 'order_follower', true)
  const supplier = await edit(page, 'supplier', 5)
  await page.getByRole('option', { name: '测试供应商', exact: true }).click()
  await supplier.press('Tab')
    await saveChanges(page)
  await expect(cell(page, 'supplier', 5)).toContainText('测试供应商')
  await expect(cell(page, 'purchaser', 5)).toContainText('新采购员')
  const quoter = await edit(page, 'quoter', 5)
  await page.getByRole('option', { name: /新报价员/ }).click()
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
  const logos = cell(page, 'customerLogos')
  await logos.getByLabel('选择LOGO图', { exact: true }).setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j7mQAAAAASUVORK5CYII=', 'base64') })
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(logos.getByText('待保存 1 个')).toBeVisible()
  const save = page.getByRole('button', { name: /^保存/ })
  await save.click()
  await expect(page.getByRole('button', { name: '保存中…', exact: true })).toHaveCount(0)
  await expect(logos.getByRole('alert')).toHaveText(/^附件保存失败，文件已保留，请点击保存重试。\s*请求 ID：[a-zA-Z0-9-]+$/)
  await expect(logos.getByText('待保存 1 个')).toBeVisible()
  fail = false
  await save.click()
  await expect(page.getByRole('button', { name: '保存中…', exact: true })).toHaveCount(0)
  await expect.poll(() => uploaded.length).toBe(2)
  await expect(logos.getByRole('list', { name: 'LOGO图待保存文件' })).toHaveCount(0)
  expect(uploaded[1]).toContain('logo.png')
  expect(uploaded[1]).toContain('name="customerLogos"')
  const dxf = cell(page, 'dxfFiles')
  await dxf.getByLabel('选择DXF图纸', { exact: true }).setInputFiles({ name: 'cut.dxf', mimeType: 'application/dxf', buffer: Buffer.from('0 SECTION\n0 EOF') })
  await save.click()
  await expect(page.getByRole('button', { name: '保存中…', exact: true })).toHaveCount(0)
  await expect.poll(() => uploaded.length).toBe(3)
  expect(uploaded.at(-1)).toContain('cut.dxf')
  expect(uploaded.at(-1)).toContain('name="dxfFiles"')
  await expect(dxf.getByText('待保存 1 个', { exact: true })).toHaveCount(0)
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
  await page.getByRole('option', { name: /新跟单员/ }).click()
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
  const cad = cell(page, 'cadImages', 5)
  const files = Array.from({ length: 10 }, (_, index) => ({ fileToken: 'old' + index, name: '旧版' + index + '.png', url: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j7mQAAAAASUVORK5CYII=' }))
  let uploaded = ''
  await page.route('**/api/production-workspace/' + f.records[5].id, async (route) => {
    if (route.request().method() === 'PATCH') { uploaded = route.request().postData() ?? ''; return route.fulfill({ json: { saved: true } }) }
    return route.fulfill({ json: { ...f.records[5], payload: {}, cadImages: files, actions: ['submit_cad'] } })
  })
  await cad.getByLabel('选择CAD图', { exact: true }).setInputFiles({ name: 'new.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j7mQAAAAASUVORK5CYII=', 'base64') })
  const save = page.getByRole('button', { name: /^保存/ })
  await save.click()
  await expect(page.getByRole('button', { name: '保存中…', exact: true })).toHaveCount(0)
  expect(uploaded).toContain('name="cadImages"')
})
