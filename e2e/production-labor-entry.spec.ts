import { expect, test, type Page } from '@playwright/test'
import { openWorkspaceOperationMenu } from './workspace-operation-menu'
import ExcelJS from 'exceljs'
import { readFile } from 'node:fs/promises'
import { makePng } from '../shared/test-image-bytes'

async function fixture(page: Page, role: string | string[], grayEnabled: boolean) {
  const posts: Array<{ body: string; key: string | undefined }> = []
  const receiptKeys: Array<string | undefined> = []
  const productionPosts: string[] = []
  let fail = false
  let release: (() => void) | null = null
  let hold = false
  await page.addInitScript(() => localStorage.setItem('aibj.operation-settings.v1', JSON.stringify({ useGridCreateForms: false })))
  await page.route('**/api/**', async (route) => {
    const request = route.request()
    const pathname = new URL(request.url()).pathname
    let json: unknown = {}
    if (pathname === '/api/auth/me') json = { user: { unionId: 'on-creator', name: '建单测试', grayEnabled, roles: (Array.isArray(role) ? role : [role]).map((code) => ({ code, name: code === 'design_dev' ? '设计开发' : code === 'quoter' ? '报价员' : '超级管理员' })) } }
    else if (pathname === '/api/labor-fee-confirmations/design-dev-orders/submission-result') {
      receiptKeys.push(request.headers()['idempotency-key'])
      json = { state: 'absent' }
    } else if (pathname === '/api/labor-fee-confirmations/design-dev-orders') {
      posts.push({ body: request.postDataBuffer()!.toString('utf8'), key: request.headers()['idempotency-key'] })
      if (hold) await new Promise<void>((resolve) => { release = resolve })
      if (fail) return route.fulfill({ status: 500, json: { error: 'design_dev_order_create_failed' } })
      json = { created: 1, records: [{ orderId: 'local-labor-1', status: '报价处理', syncStatus: 'synced' }] }
    } else if (pathname === '/api/labor-fee-confirmations') json = { records: [], summary: { total: 0, byStatus: {} }, total: 0, page: 1, pageSize: 10 }
    else if (pathname === '/api/production-workspace') {
      if (request.method() === 'POST') productionPosts.push(request.postData() ?? '')
      json = { records: [], summary: { all: 0 }, total: 0, page: 1, pageSize: 10, permissions: { createManual: false, creationRoles: [], actions: [] } }
    }
    return route.fulfill({ json })
  })
  return { posts, receiptKeys, productionPosts, setFail: (value: boolean) => { fail = value }, setHold: () => { hold = true }, release: () => { hold = false; release?.() } }
}

async function fillLabor(page: Page, role: string, orderType = '样品') {
  await page.locator('[data-workspace-action-end]').getByRole('button', { name: '新建工费单', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '新建工费单', exact: true })
  await dialog.getByLabel('第1行 SKU', { exact: true }).fill('LOCAL-LABOR-1')
  if (role === 'design_dev') {
    if (orderType) {
      await dialog.getByLabel('第1行订单类型', { exact: true }).click()
      await page.getByRole('option', { name: orderType, exact: true }).click()
    }
    const image = await page.evaluate(() => {
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 128
      const ctx = canvas.getContext('2d')!
      const pixels = ctx.createImageData(128, 128)
      let seed = 17
      for (let index = 0; index < pixels.data.length; index++) {
        seed = (seed * 1664525 + 1013904223) >>> 0
        pixels.data[index] = index % 4 === 3 ? 255 : seed >>> 24
      }
      ctx.putImageData(pixels, 0, 0)
      return canvas.toDataURL('image/png').split(',')[1]
    })
    await dialog.getByLabel('第1行添加产品图', { exact: true }).setInputFiles({ name: 'product.png', mimeType: 'image/png', buffer: Buffer.from(image, 'base64') })
  }
  return dialog
}

for (const gray of [false, true]) test(`quoter has no new labor entry or template access, gray=${gray}`, async ({ page }, testInfo) => {
  const f = await fixture(page, 'quoter', gray)
  await page.goto('/labor-fee')
  const submit = await openWorkspaceOperationMenu(page, '提交')
  await expect(submit.getByRole('menuitem', { name: '提交所选工费审核', exact: true })).toBeVisible()
  const create = page.getByRole('button', { name: '新建工费单', exact: true })
  await expect(create).toHaveCount(0)
  await expect(page.getByRole('dialog', { name: '新建工费单', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '下载 Excel 模板', exact: true })).toHaveCount(0)
  await page.screenshot({ path: testInfo.outputPath('quoter-without-new-labor.png'), animations: 'disabled' })
  await page.reload()
  await openWorkspaceOperationMenu(page, '提交')
  await expect(submit.getByRole('menuitem', { name: '提交所选工费审核', exact: true })).toBeVisible()
  await expect(create).toHaveCount(0)
  expect(f.posts).toHaveLength(0)
  expect(f.productionPosts).toHaveLength(0)
})

test('super admin with quoter role defaults to the remaining design development entry', async ({ page }) => {
  await fixture(page, ['super_admin', 'quoter'], true)
  await page.goto('/labor-fee')
  const dialog = await fillLabor(page, 'design_dev')
  await expect(dialog.getByLabel('第1行供应商参考价', { exact: true })).toBeAttached()
  await expect(dialog.getByLabel('第1行确认工费', { exact: true })).toHaveCount(0)
  const downloadEvent = page.waitForEvent('download')
  await dialog.getByRole('button', { name: '下载 Excel 模板', exact: true }).click()
  expect((await downloadEvent).suggestedFilename()).toBe('设计开发工费单模板.xlsx')
})

test('remaining creation entry rejects an old quoter template and preserves the draft', async ({ page }) => {
  const f = await fixture(page, ['design_dev', 'quoter'], true)
  await page.goto('/labor-fee')
  const dialog = await fillLabor(page, 'design_dev')
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.readFile('web/public/报价员生产单模板.xlsx')
  const sheet = workbook.worksheets[0]!
  const headers = sheet.getRow(1).values as string[]
  sheet.getRow(2).getCell(headers.indexOf('SKU')).value = 'RETIRED-QUOTER-ENTRY'
  await dialog.getByLabel('导入工费单 Excel', { exact: true }).setInputFiles({ name: 'old-quoter.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(await workbook.xlsx.writeBuffer()) })
  await expect(dialog.getByRole('alert')).toContainText('模板与当前身份不匹配')
  await expect(dialog.getByLabel('第1行 SKU', { exact: true })).toHaveValue('LOCAL-LABOR-1')
  await expect(dialog.getByLabel('第1行供应商参考价', { exact: true })).toBeAttached()
  expect(f.posts).toHaveLength(0)
})

for (const role of ['design_dev']) for (const gray of [false, true]) {
  test(`${role} creates local labor with simplified fields, gray=${gray}`, async ({ page }, testInfo) => {
    const f = await fixture(page, role, gray)
    await page.goto('/labor-fee')
    const dialog = await fillLabor(page, role)
    if (role === 'design_dev') await expect(dialog).toContainText('进入报价处理，由本人提交老板审核')
    await expect(dialog.getByLabel('第1行订单类型', { exact: true })).toContainText('样品')
    for (const label of ['紧急程度', '需要确认版种', '材质', '报价员']) await expect(dialog.getByRole('columnheader', { name: label, exact: true })).toHaveCount(0)
    await expect(dialog.getByLabel(`第1行${role === 'design_dev' ? '供应商参考价' : '确认工费'}`, { exact: true })).toBeAttached()
    await expect(dialog.getByRole('columnheader', { name: role === 'design_dev' ? '倒模重量' : '克重', exact: true })).toHaveCount(0)
    await expect(dialog.getByRole('columnheader', { name: role === 'design_dev' ? 'CAD图' : '包装图', exact: true })).toHaveCount(0)
    await expect(dialog.getByRole('heading', { name: '新建工费单', exact: true })).toBeInViewport()
    await expect(dialog.getByRole('button', { name: '提交工费单', exact: true })).toBeInViewport()
    expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true)
    await dialog.locator('table').evaluate((element) => { element.parentElement!.scrollLeft = 0 })
    await page.screenshot({ path: testInfo.outputPath('local-labor-form.png'), animations: 'disabled' })
    f.setHold()
    await dialog.getByRole('button', { name: '提交工费单', exact: true }).click()
    await expect.poll(() => f.posts.length).toBe(1)
    await expect(dialog.getByRole('button', { name: '提交中…', exact: true })).toBeDisabled()
    await expect(dialog.getByLabel('第1行 SKU', { exact: true })).toBeDisabled()
    f.release()
    await expect(dialog).toBeHidden()
    await expect(page.getByRole('button', { name: '新建工费单', exact: true })).toBeFocused()
    expect(f.posts).toHaveLength(1)
    expect(f.posts[0].body).toContain(`"origin":"${role}"`)
    expect(f.posts[0].body).toContain('"orderType":"样品"')
    expect(f.posts[0].body).not.toContain('"quoterUnionId"')
    expect(f.productionPosts).toHaveLength(0)
    if (gray) {
      await page.goto('/production-orders')
      await expect(page.getByRole('button', { name: '新建生产单', exact: true })).toHaveCount(0)
    }
  })
}

test('failed local labor submission retains the draft and retries with the same key', async ({ page }) => {
  const f = await fixture(page, 'design_dev', true)
  await page.goto('/labor-fee')
  const dialog = await fillLabor(page, 'design_dev')
  f.setFail(true)
  await dialog.getByRole('button', { name: '提交工费单', exact: true }).click()
  await expect(dialog.getByRole('alert')).toBeVisible()
  await expect(dialog.getByLabel('第1行 SKU', { exact: true })).toHaveValue('LOCAL-LABOR-1')
  await expect(dialog.getByRole('button', { name: '提交工费单', exact: true })).toBeEnabled()
  await page.locator('[data-operation-toast]').getByRole('button', { name: '关闭提示' }).click()
  await dialog.getByLabel('第1行订单类型', { exact: true }).click()
  await page.getByRole('option', { name: '大货', exact: true }).click()
  await dialog.getByRole('button', { name: '提交工费单', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('恢复原内容')
  expect(f.posts).toHaveLength(1)
  await dialog.getByLabel('第1行订单类型', { exact: true }).click()
  await page.getByRole('option', { name: '样品', exact: true }).click()
  await dialog.getByLabel('第1行 SKU', { exact: true }).fill('CHANGED')
  await dialog.getByRole('button', { name: '提交工费单', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('恢复原内容')
  expect(f.posts).toHaveLength(1)
  await dialog.getByLabel('第1行 SKU', { exact: true }).fill('LOCAL-LABOR-1')
  f.setFail(false)
  await dialog.getByRole('button', { name: '提交工费单', exact: true }).click()
  await expect(dialog).toBeHidden()
  expect(f.posts).toHaveLength(2)
  expect(f.posts[0].key).toBeTruthy()
  expect(f.receiptKeys).toEqual([f.posts[0].key])
  expect(f.posts[1].key).toBe(f.posts[0].key)
})

for (const role of ['design_dev']) test(`${role} downloads and imports its Excel template, adjusts rows, height and column order`, async ({ page }, testInfo) => {
  const f = await fixture(page, role, true)
  await page.goto('/labor-fee')
  await page.locator('[data-workspace-action-end]').getByRole('button', { name: '新建工费单', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '新建工费单', exact: true })
  const downloadEvent = page.waitForEvent('download')
  await dialog.getByRole('button', { name: '下载 Excel 模板', exact: true }).click()
  const download = await downloadEvent
  expect(download.suggestedFilename()).toBe(role === 'design_dev' ? '设计开发工费单模板.xlsx' : '报价员工费单模板.xlsx')
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(await readFile((await download.path())!))
  const sheet = workbook.worksheets[0]!
  const headers = sheet.getRow(1).values as string[]
  expect(headers).toContain('订单类型')
  const values: Record<string, string> = { SKU: 'FROM-EXCEL', 订单类型: '大货', 款式: '戒指', 生产要求: '导入后保留', 数量: '3', 下单数量: '3', 确认工费: '0', 克重: '2.5', 倒模重量: '4.2' }
  headers.forEach((header, index) => { if (values[header] !== undefined) sheet.getRow(2).getCell(index).value = values[header] })
  if (role === 'design_dev') {
    const image = await page.evaluate(() => {
      const canvas = document.createElement('canvas'); canvas.width = canvas.height = 128
      const ctx = canvas.getContext('2d')!, pixels = ctx.createImageData(128, 128)
      let seed = 17
      for (let index = 0; index < pixels.data.length; index++) { seed = (seed * 1664525 + 1013904223) >>> 0; pixels.data[index] = index % 4 === 3 ? 255 : seed >>> 24 }
      ctx.putImageData(pixels, 0, 0); return canvas.toDataURL('image/png')
    })
    const id = workbook.addImage({ base64: image, extension: 'png' })
    sheet.addImage(id, { tl: { col: headers.indexOf('图片') - 1, row: 1 }, ext: { width: 128, height: 128 } })
  }
  await dialog.getByLabel('导入工费单 Excel', { exact: true }).setInputFiles({ name: 'filled-labor.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(await workbook.xlsx.writeBuffer()) })
  await expect(dialog.getByLabel('第1行 SKU', { exact: true })).toHaveValue('FROM-EXCEL')
  await expect(dialog.getByLabel('第1行订单类型', { exact: true })).toContainText('大货')
  await expect(dialog.getByLabel('第1行生产要求', { exact: true })).toHaveValue('导入后保留')
  await dialog.getByLabel('添加行数', { exact: true }).fill('2')
  await dialog.getByRole('button', { name: '添加', exact: true }).click()
  await expect(dialog.getByText('共 3 行 / 最多 100 行', { exact: true })).toBeVisible()
  await dialog.getByRole('button', { name: '中', exact: true }).click()
  await expect(dialog.getByLabel('自定义行高', { exact: true })).toHaveValue('81')
  await expect(dialog.locator('tbody tr').first()).toHaveCSS('height', '81px')
  await dialog.getByLabel('自定义行高', { exact: true }).fill('95')
  await expect(dialog.locator('tbody tr').first()).toHaveCSS('height', '95px')
  await dialog.getByLabel('第2行 SKU', { exact: true }).press('Control+d')
  await expect(dialog.getByLabel('第2行 SKU', { exact: true })).toHaveValue('FROM-EXCEL')
  await dialog.getByRole('button', { name: '字段顺序', exact: true }).click()
  const settings = page.getByRole('dialog', { name: '字段顺序', exact: true })
  await settings.getByRole('button', { name: '下移SKU', exact: true }).click()
  await settings.getByRole('button', { name: '完成', exact: true }).click()
  await expect(dialog.getByRole('columnheader').nth(1)).toContainText('订单类型')
  await expect(dialog.getByLabel('第1行 SKU', { exact: true })).toHaveValue('FROM-EXCEL')
  await dialog.getByRole('button', { name: '删除第3行', exact: true }).click()
  await dialog.getByRole('button', { name: '删除第2行', exact: true }).click()
  await page.screenshot({ path: testInfo.outputPath('labor-import-toolbar.png'), animations: 'disabled' })
  await dialog.getByRole('button', { name: '提交工费单', exact: true }).click()
  await expect(dialog).toBeHidden()
  expect(f.posts).toHaveLength(1)
  expect(f.posts[0].body).toContain('FROM-EXCEL')
  expect(f.posts[0].body).toContain(`"origin":"${role}"`)
  expect(f.posts[0].body).toContain('"orderType":"大货"')
  if (role === 'design_dev') expect(f.posts[0].body).toContain('order-0-image-0')
  await page.locator('[data-workspace-action-end]').getByRole('button', { name: '新建工费单', exact: true }).click()
  await expect(dialog.getByRole('columnheader').nth(1)).toContainText('订单类型')
})

test('design labor requires a type and preserves the draft when it is cleared', async ({ page }, testInfo) => {
  const f = await fixture(page, 'design_dev', true)
  await page.goto('/labor-fee')
  const dialog = await fillLabor(page, 'design_dev', '')
  await expect(dialog.getByLabel('第1行订单类型', { exact: true })).toContainText('请选择')
  await dialog.getByRole('button', { name: '提交工费单', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('第 1 行请选择订单类型')
  expect(f.posts).toHaveLength(0)
  await dialog.getByLabel('第1行订单类型', { exact: true }).click()
  await page.getByRole('option', { name: '大货', exact: true }).click()
  await dialog.getByLabel('第1行订单类型', { exact: true }).click()
  await page.getByRole('option', { name: '请选择', exact: true }).click()
  await dialog.getByRole('button', { name: '提交工费单', exact: true }).click()
  expect(f.posts).toHaveLength(0)
  await expect(dialog.getByLabel('第1行 SKU', { exact: true })).toHaveValue('LOCAL-LABOR-1')
  await dialog.getByLabel('第1行订单类型', { exact: true }).click()
  await page.getByRole('option', { name: '大货', exact: true }).click()
  await expect(dialog.getByRole('alert')).toHaveCount(0)
  await dialog.locator('table').evaluate((element) => { element.parentElement!.scrollLeft = 0 })
  await page.screenshot({ path: testInfo.outputPath('labor-type-required.png'), animations: 'disabled' })
  await dialog.getByRole('button', { name: '提交工费单', exact: true }).click()
  await expect(dialog).toBeHidden()
  expect(f.posts[0].body).toContain('"orderType":"大货"')
})

for (const kind of ['legacy', 'blank', 'invalid']) test(`imports ${kind} type without losing the row and requires correction`, async ({ page }) => {
  const f = await fixture(page, 'design_dev', true)
  await page.goto('/labor-fee')
  await page.locator('[data-workspace-action-end]').getByRole('button', { name: '新建工费单', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '新建工费单', exact: true })
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.readFile('web/public/设计开发生产单模板.xlsx')
  const sheet = workbook.worksheets[0]!
  const headers = sheet.getRow(1).values as string[]
  sheet.getCell(2, headers.indexOf('SKU')).value = `NEEDS-TYPE-${kind}`
  if (kind === 'legacy') sheet.spliceColumns(headers.indexOf('订单类型'), 1)
  else if (kind === 'invalid') sheet.getCell(2, headers.indexOf('订单类型')).value = '小样'
  const image = workbook.addImage({ buffer: makePng(128, 128), extension: 'png' })
  sheet.addImage(image, { tl: { col: headers.indexOf('图片') - 1, row: 1 }, ext: { width: 128, height: 128 } })
  await dialog.getByLabel('导入工费单 Excel', { exact: true }).setInputFiles({ name: `${kind}.xlsx`, mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(await workbook.xlsx.writeBuffer()) })
  await expect(dialog.getByLabel('第1行 SKU', { exact: true })).toHaveValue(`NEEDS-TYPE-${kind}`)
  await expect(dialog.getByRole('status')).toContainText('订单类型')
  await expect(dialog.getByLabel('第1行订单类型', { exact: true })).toContainText('请选择')
  await dialog.getByRole('button', { name: '提交工费单', exact: true }).click()
  expect(f.posts).toHaveLength(0)
  await expect(dialog.getByRole('alert')).toContainText('订单类型')
  await dialog.getByLabel('第1行订单类型', { exact: true }).click()
  await page.getByRole('option', { name: '样品', exact: true }).click()
  await dialog.getByRole('button', { name: '提交工费单', exact: true }).click()
  await expect(dialog).toBeHidden()
  expect(f.posts[0].body).toContain('"orderType":"样品"')
  expect(f.posts[0].body).toContain(`NEEDS-TYPE-${kind}`)
})
