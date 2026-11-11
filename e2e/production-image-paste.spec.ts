import { expect, test, type Page } from '@playwright/test'
import { cell, fixture, saveChanges } from './production-table-fixture'
import JSZip from 'jszip'

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j7mQAAAAASUVORK5CYII='
const old = { fileToken: 'old-image', name: '旧图.png', url: 'data:image/png;base64,' + png, contentType: 'image/png' }
test.setTimeout(60_000)

async function paste(page: Page, names: string[] = [], html = '') {
  await page.evaluate(({ names, html, png }) => {
    const data = new DataTransfer()
    if (html) data.setData('text/html', html)
    for (const name of names) data.items.add(new File([Uint8Array.from(atob(png), (c) => c.charCodeAt(0))], name, { type: 'image/png' }))
    const target = document.activeElement?.closest('td[data-production-field]') ?? document.querySelector('td[data-production-active-cell=true]')
    if (!target) throw new Error('Missing selected target')
    target.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }))
  }, { names, html, png })
}

for (const [field, slot, role] of [
  ['image', 'productImages', 'sales'],
  ['customerLogos', 'customerLogos', 'sales'],
  ['cadImages', 'cadImages', 'order_follower'],
  ['finalConfirmationImages', 'finalConfirmationImages', 'order_follower'],
] as const) {
  test(`${field}: selected replace, editing append, replace again, undo and saved refresh`, async ({ page }, info) => {
    const f = await fixture(page, role, false, false, [field])
    Object.assign(f.records[0], { [slot]: [old], status: role === 'order_follower' ? '待提交CAD' : '待指派跟单员', rowHeight: 180 })
    await page.reload()
    const writes: Record<string, unknown>[] = []
    await page.route('**/api/production-workspace/' + f.records[0].id, async (route) => {
      if (route.request().method() === 'GET') return route.fulfill({ json: { ...f.records[0], productImages: field === 'image' ? [old] : [], [slot]: [old], actions: [], payload: {} } })
      if (route.request().method() !== 'PATCH') return route.fallback()
      const raw = route.request().postData() ?? ''
      const body = JSON.parse(raw.match(/name="payload"\r\n\r\n([^\r]+)/)![1]!) as Record<string, unknown>
      writes.push(body)
      Object.assign(f.records[0], { [slot]: [{ ...old, fileToken: 'saved-new', name: '丙.png' }] })
      return route.fulfill({ json: { ok: true } })
    })
    const target = cell(page, field)
    await target.click({ position: { x: 3, y: 3 } })
    await paste(page, ['甲.png'])
    await expect(target.locator('.production-attachment-draft')).toContainText('甲.png')
    await expect(target.getByRole('button', { name: '撤销删除 旧图.png' })).toBeVisible()
    await target.dblclick({ position: { x: 3, y: 3 } })
    await expect(target.locator('[data-production-image-editing]')).toBeVisible()
    await paste(page, ['乙.png'])
    await expect(target.locator('.production-attachment-draft [role=listitem]')).toHaveCount(2)
    await target.click({ position: { x: 3, y: 3 } })
    await paste(page, ['丙.png'])
    await expect(target.locator('.production-attachment-draft [role=listitem]')).toHaveCount(1)
    await expect(target.locator('.production-attachment-draft')).toContainText('丙.png')
    await page.keyboard.press('Control+z')
    await expect(target.locator('.production-attachment-draft [role=listitem]')).toHaveCount(2)
    await page.keyboard.press('Control+Shift+z')
    await expect(target.locator('.production-attachment-draft [role=listitem]')).toHaveCount(1)
    expect(writes).toHaveLength(0)
    if (field === 'finalConfirmationImages') await target.screenshot({ path: info.outputPath('image-paste-selected-replace.png') })
    await saveChanges(page)
    expect(writes).toHaveLength(1)
    expect(writes[0]!.attachmentModes).toEqual({ [slot]: 'replace' })
    expect(writes[0]!.expectedAttachments).toEqual({ [slot]: ['old-image'] })
    await expect(target.locator('.production-attachment-draft')).toHaveCount(0)
    await expect(target.getByRole('button', { name: '放大查看 丙.png' })).toBeVisible()
  })
}

test('multi-row positioned image groups preview and overwrite each row even from editing mode; one undo restores all', async ({ page }, info) => {
  const f = await fixture(page, 'order_follower', false, false, ['finalConfirmationImages'])
  for (const row of f.records.slice(0, 3)) Object.assign(row, { finalConfirmationImages: [old], rowHeight: 180 })
  await page.reload()
  const target = cell(page, 'finalConfirmationImages')
  await target.dblclick({ position: { x: 3, y: 3 } })
  await paste(page, [], `<table><tr><td><img src="data:image/png;base64,${png}"><img src="data:image/png;base64,${png}"></td></tr><tr><td></td></tr><tr><td><img src="data:image/png;base64,${png}"></td></tr></table>`)
  const dialog = page.getByRole('dialog', { name: /确认.*粘贴/ })
  await expect(dialog.getByLabel('图片与生产单对应关系')).toContainText(f.records[2].businessId)
  await expect(dialog.getByLabel('图片与生产单对应关系')).toContainText('覆盖')
  await expect(target.locator('.production-attachment-draft')).toHaveCount(0)
  await dialog.evaluate((node) => Promise.all(node.getAnimations({ subtree: true }).map((animation) => animation.finished.catch(() => undefined))))
  await page.screenshot({ path: info.outputPath('multi-image-row-preview.png') })
  await dialog.getByRole('button', { name: /^粘贴可写单元格/ }).click()
  await expect(target.locator('.production-attachment-draft [role=listitem]')).toHaveCount(2)
  await expect(cell(page, 'finalConfirmationImages', 1).locator('.production-attachment-draft')).toHaveCount(0)
  await expect(cell(page, 'finalConfirmationImages', 2).locator('.production-attachment-draft [role=listitem]')).toHaveCount(1)
  await expect(target).toContainText('覆盖原图')
  await page.keyboard.press('Control+z')
  await expect(page.locator('.production-attachment-draft')).toHaveCount(0)
  await page.keyboard.press('Control+Shift+z')
  await expect(page.locator('.production-attachment-draft')).toHaveCount(2)
  expect(f.writes).toHaveLength(0)
})

test('editing append on a saved CAD group preserves originals and failed retry reuses the mutation', async ({ page }) => {
  const f = await fixture(page, 'order_follower', false, false, ['cadImages'])
  Object.assign(f.records[0], { cadImages: [old], status: '待提交CAD', rowHeight: 180 })
  await page.reload()
  const attempts: Record<string, unknown>[] = []
  let fail = true
  await page.route('**/api/production-workspace/' + f.records[0].id, async (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { ...f.records[0], cadImages: [old], actions: [], payload: {} } })
    if (route.request().method() !== 'PATCH') return route.fallback()
    attempts.push(JSON.parse((route.request().postData() ?? '').match(/name="payload"\r\n\r\n([^\r]+)/)![1]!))
    return route.fulfill({ status: fail ? 503 : 200, json: fail ? { error: 'service_unavailable' } : { ok: true } })
  })
  const target = cell(page, 'cadImages')
  await target.dblclick({ position: { x: 3, y: 3 } })
  await paste(page, ['追加.png'])
  await expect(target.locator('.production-attachment-draft')).toContainText('追加图片')
  await expect(target.getByRole('button', { name: '删除 旧图.png' })).toBeVisible()
  await saveChanges(page)
  await expect(target.getByRole('alert')).toBeVisible()
  await expect(target.locator('.production-attachment-draft')).toContainText('追加.png')
  fail = false
  await saveChanges(page)
  expect(attempts.length).toBeGreaterThanOrEqual(2)
  expect(new Set(attempts.map((body) => body.attachmentMutationId)).size).toBe(1)
  expect(attempts[0]!.attachmentModes).toEqual({ cadImages: 'append' })
  expect(attempts[0]!.removeAttachments).toEqual([])
})

test('multi-cell target cannot reuse a stale append state or spread one bitmap into every production row', async ({ page }) => {
  await fixture(page, 'sales', false, false, ['image'])
  await cell(page, 'image').dblclick({ position: { x: 3, y: 3 } })
  await cell(page, 'image', 1).click({ position: { x: 3, y: 3 }, modifiers: ['Shift'] })
  await paste(page, ['单张.png'])
  await page.getByRole('dialog').getByRole('button', { name: /^粘贴可写单元格/ }).click()
  await expect(page.locator('.production-attachment-draft')).toHaveCount(1)
  await expect(cell(page, 'image')).toContainText('覆盖原图')
  await expect(cell(page, 'image', 1).locator('.production-attachment-draft')).toHaveCount(0)
})

test('original Excel region feeds the selected production rows through the same confirmation and undo flow', async ({ page }) => {
  const f = await fixture(page, 'order_follower', false, false, ['finalConfirmationImages'])
  const zip = new JSZip()
  zip.file('xl/workbook.xml', '<workbook><sheets><sheet name="原表" r:id="s"/></sheets></workbook>')
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="s" Target="worksheets/sheet1.xml"/></Relationships>')
  zip.file('xl/worksheets/sheet1.xml', '<worksheet><sheetData><row><c r="B2"><f>DISPIMG("IMAGE",1)</f></c></row><row><c r="B4"><f>DISPIMG("IMAGE",1)</f></c></row></sheetData></worksheet>')
  zip.file('xl/cellimages.xml', '<cellImages><cellImage><pic><cNvPr name="IMAGE"/><blip r:embed="p"/></pic></cellImage></cellImages>')
  zip.file('xl/_rels/cellimages.xml.rels', '<Relationships><Relationship Id="p" Target="media/image.png"/></Relationships>')
  zip.file('xl/media/image.png', Buffer.from(png, 'base64'))
  await cell(page, 'finalConfirmationImages', 1).click({ position: { x: 3, y: 3 } })
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: '从原Excel读取图片', exact: true }).click()
  await (await chooser).setFiles({ name: '原文件.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: await zip.generateAsync({ type: 'nodebuffer' }) })
  const source = page.getByRole('dialog', { name: '从原Excel读取图片' })
  await source.getByLabel('工作表', { exact: true }).selectOption('原表')
  await source.getByLabel('Excel区域', { exact: true }).fill('B2:B4')
  await source.getByRole('button', { name: '读取并预览对应关系' }).click()
  const preview = page.getByRole('dialog', { name: /确认.*粘贴/ })
  await expect(preview.getByLabel('图片与生产单对应关系')).toContainText(f.records[1].businessId)
  await expect(preview.getByLabel('图片与生产单对应关系')).toContainText(f.records[3].businessId)
  await preview.getByRole('button', { name: /^粘贴可写单元格/ }).click()
  await expect(cell(page, 'finalConfirmationImages', 1).locator('.production-attachment-draft')).toBeVisible()
  await expect(cell(page, 'finalConfirmationImages', 2).locator('.production-attachment-draft')).toHaveCount(0)
  await expect(cell(page, 'finalConfirmationImages', 3).locator('.production-attachment-draft')).toBeVisible()
  await page.keyboard.press('Control+z')
  await expect(page.locator('.production-attachment-draft')).toHaveCount(0)
  expect(f.writes).toHaveLength(0)
})
