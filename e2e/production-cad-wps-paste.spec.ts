import { expect, test, type Page } from '@playwright/test'
import { cell, fixture, saveChanges } from './production-table-fixture'
import { WPS_HELPER_VERSION } from '../web/src/productionWpsOriginalImages'

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEUlEQVR4nGMQqc/8D8IMMAYAQggH7Q4qcOUAAAAASUVORK5CYII='
const old = { fileToken: 'original', name: '原附件.png', url: 'data:image/png;base64,' + png, contentType: 'image/png' }
const reference = (index: number) => `file:///C:/Temp/ksohtml/clip_cell_image${index}.png`

async function paste(page: Page, html: string, text: string, files: number[]) {
  await page.evaluate(({ html, text, files, png }) => {
    const data = new DataTransfer()
    data.setData('text/html', html)
    data.setData('text/plain', text)
    for (const index of files) data.items.add(new File([Uint8Array.from(atob(png), c => c.charCodeAt(0))], `clip_cell_image${index}.png`, { type: 'image/png' }))
    document.activeElement!.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }))
  }, { html, text, files, png })
}

for (const [field, slot, role] of [
  ['image', 'productImages', 'sales'],
  ['customerLogos', 'customerLogos', 'sales'],
  ['cadImages', 'cadImages', 'order_follower'],
  ['finalConfirmationImages', 'finalConfirmationImages', 'order_follower'],
] as const) {
  test(`WPS image references with cell text remain positioned attachments in ${field}`, async ({ page }, info) => {
    const f = await fixture(page, role, false, false, [field])
    for (const record of f.records.slice(0, 3)) Object.assign(record, { [slot]: [old], status: role === 'sales' ? '待指派跟单员' : '待提交CAD', rowHeight: 140 })
    await page.reload()
    const saved: { id: string; payload: Record<string, unknown> }[] = []
    await page.route('**/api/production-workspace/*', async route => {
      if (route.request().method() !== 'PATCH') return route.fallback()
      const id = new URL(route.request().url()).pathname.split('/').at(-1)!
      const raw = route.request().postData() ?? ''
      const payload = JSON.parse(raw.match(/name="payload"\r\n\r\n([^\r]+)/)![1]!) as Record<string, unknown>
      saved.push({ id, payload })
      Object.assign(f.records.find(record => record.id === id)!, { [slot]: [{ ...old, fileToken: 'saved-' + id, name: '已保存.png' }] })
      return route.fulfill({ json: { ok: true } })
    })
    await cell(page, field).click({ position: { x: 3, y: 3 } })
    await cell(page, field, 2).click({ position: { x: 3, y: 3 }, modifiers: ['Shift'] })
    const html = '<table>' + [1, 2, 3].map(index => `<tr><td>图纸${index}<img src="${reference(index)}"></td></tr>`).join('') + '</table>'
    await paste(page, html, '图纸1\n图纸2\n图纸3', [3, 1, 2])
    const preview = page.getByRole('dialog', { name: /确认.*粘贴/ })
    await expect(preview).toBeVisible()
    await expect(preview.getByLabel('图片与生产单对应关系')).toContainText(f.records[2]!.businessId)
    await preview.getByRole('button', { name: /^粘贴可写单元格/ }).click()
    for (let row = 0; row < 3; row++) await expect(cell(page, field, row).locator('.production-attachment-draft')).toContainText(`clip_cell_image${row + 1}.png`)
    await expect(page.getByLabel('粘贴处理结果', { exact: true })).toHaveCount(0)
    expect(saved).toHaveLength(0)
    await page.keyboard.press('Control+z')
    await expect(page.locator('.production-attachment-draft')).toHaveCount(0)
    await page.keyboard.press('Control+Shift+z')
    await expect(page.locator('.production-attachment-draft')).toHaveCount(3)
    if (field === 'cadImages') await page.screenshot({ path: info.outputPath('cad-three-wps-attachments-staged.png') })
    await saveChanges(page)
    expect(saved.map(item => item.id)).toEqual(f.records.slice(0, 3).map(record => record.id))
    for (const item of saved) {
      expect(item.payload.attachmentModes).toEqual({ [slot]: 'replace' })
      expect(item.payload.expectedAttachments).toEqual({ [slot]: ['original'] })
    }
    await expect(page.locator('.production-attachment-draft')).toHaveCount(0)
    await page.reload()
    for (let row = 0; row < 3; row++) await expect(cell(page, field, row).getByRole('button', { name: '放大查看 已保存.png' })).toBeVisible()
  })
}

test('mixed WPS text and CAD references use the expanded active target without reading text previews', async ({ page }) => {
  const f = await fixture(page, 'design_dev', false, false, ['mabangOrder', 'cadImages'])
  Object.assign(f.records[1]!, {
    status: '待确认供应商', handler: { unionId: 'sales', name: '设计本人' }, cadImages: [old],
    sameOwnerAccess: { editSalesFields: true, editFollowerFields: true, actions: [] },
  })
  await page.reload()
  let helperReads = 0
  await page.route('http://127.0.0.1:8794/**', async route => { helperReads++; await route.abort('connectionrefused') })
  await cell(page, 'mabangOrder').click({ position: { x: 3, y: 3 } })
  await cell(page, 'mabangOrder', 1).click({ position: { x: 3, y: 3 }, modifiers: ['Shift'] })
  await paste(page, `<table><tr><td>100<img src="${reference(91)}"></td><td>图纸<img src="${reference(1)}"></td></tr></table>`, '100\t图纸', [1])
  const preview = page.getByRole('dialog', { name: /确认.*粘贴/ })
  await expect(preview).toContainText('从活动格')
  await preview.getByRole('button', { name: /^粘贴可写单元格/ }).click()
  await expect(cell(page, 'mabangOrder', 1)).toHaveText('100')
  await expect(cell(page, 'cadImages', 1).locator('.production-attachment-draft')).toContainText('clip_cell_image1.png')
  await expect(cell(page, 'cadImages').locator('.production-attachment-draft')).toHaveCount(0)
  await expect(cell(page, 'mabangOrder')).toHaveText(f.records[0]!.mabangOrder)
  expect(helperReads).toBe(0)
  expect(f.writes).toHaveLength(0)
})

test('CAD captions reach the image helper and failed authorization preserves originals for a direct retry', async ({ page }, info) => {
  const f = await fixture(page, 'order_follower', false, false, ['cadImages'])
  for (const record of f.records.slice(0, 3)) Object.assign(record, { cadImages: [old], status: '待提交CAD', rowHeight: 140 })
  await page.reload()
  let trusted = false
  const reads: string[][] = []
  await page.route('http://127.0.0.1:8794/**', async route => {
    const path = new URL(route.request().url()).pathname
    const headers = { 'Access-Control-Allow-Origin': new URL(page.url()).origin }
    if (path === '/health') return route.fulfill({ headers, json: { app: 'aibj-wps-images', version: WPS_HELPER_VERSION } })
    if (path === '/session') return route.fulfill({ headers, status: trusted ? 200 : 401, json: trusted ? { token: 'd'.repeat(64) } : { error: '请先确认信任此网站' } })
    if (path !== '/images') return route.fulfill({ headers, status: 404, json: {} })
    const references = route.request().postDataJSON().references as string[]
    reads.push(references)
    const size = Buffer.from(png, 'base64').length
    const messages = references.flatMap(reference => [
      { type: 'image', reference, name: reference.split('/').at(-1)!, size },
      { type: 'chunk', offset: 0, base64: png },
    ])
    const body = [...messages, { type: 'done', count: references.length, total: references.length * size }].map(value => JSON.stringify(value) + '\n').join('')
    return route.fulfill({ headers, contentType: 'application/x-ndjson', body })
  })
  await cell(page, 'cadImages').click({ position: { x: 3, y: 3 } })
  await cell(page, 'cadImages', 2).click({ position: { x: 3, y: 3 }, modifiers: ['Shift'] })
  const html = '<table>' + [1, 2, 3].map(index => `<tr><td>CAD图${index}<img src="${reference(index)}"></td></tr>`).join('') + '</table>'
  await paste(page, html, 'CAD图1\nCAD图2\nCAD图3', [99])
  const helper = page.getByRole('dialog', { name: '图片助手', exact: true })
  await expect(helper).toContainText('请先确认信任此网站')
  await helper.getByRole('button', { name: '稍后处理', exact: true }).click()
  const report = page.getByLabel('粘贴处理结果', { exact: true })
  await expect(report).toContainText('写入草稿 0 个 · 跳过 3 个')
  await report.getByText('查看跳过明细（3）', { exact: true }).click()
  await expect(report).toContainText('请先确认信任此网站')
  await expect(report).not.toContainText('需在附件格')
  await expect(page.locator('[data-production-range-selected=true]')).toHaveCount(3)
  await expect(page.locator('.production-attachment-draft')).toHaveCount(0)
  for (let row = 0; row < 3; row++) await expect(cell(page, 'cadImages', row).getByRole('button', { name: '放大查看 原附件.png' })).toBeVisible()
  await page.screenshot({ path: info.outputPath('cad-helper-failure-preserves-targets.png') })
  trusted = true
  await cell(page, 'cadImages').focus()
  await paste(page, html, 'CAD图1\nCAD图2\nCAD图3', [99])
  const preview = page.getByRole('dialog', { name: /确认.*粘贴/ })
  await expect(preview).toBeVisible()
  await preview.getByRole('button', { name: /^粘贴可写单元格/ }).click()
  for (let row = 0; row < 3; row++) await expect(cell(page, 'cadImages', row).locator('.production-attachment-draft')).toContainText(`clip_cell_image${row + 1}.png`)
  expect(reads).toEqual([[reference(1), reference(2), reference(3)]])
  expect(f.writes).toHaveLength(0)
  await page.keyboard.press('Control+z')
  await expect(page.locator('.production-attachment-draft')).toHaveCount(0)
})
