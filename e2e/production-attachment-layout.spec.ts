import { expect, test } from '@playwright/test'
import { cell, fixture } from './production-table-fixture'

const images = ['#b39745', '#719f92', '#8f9fac'].map((color, index) => ({
  name: `产品图${index + 1}.svg`, fileToken: `layout-${index}`,
  url: 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><rect width="96" height="96" fill="#f8faf9"/><ellipse cx="48" cy="48" rx="28" ry="18" fill="none" stroke="${color}" stroke-width="7"/><circle cx="48" cy="28" r="8" fill="${color}"/></svg>`),
}))

for (const width of [138, 172]) {
  test(`attachment toolbar leaves ${width}px available for three thumbnails`, async ({ page }, testInfo) => {
    const f = await fixture(page)
    Object.assign(f.records[0], { productImages: images })
    await page.reload()
    const target = cell(page, 'image')
    const toolbar = target.locator('[data-attachment-toolbar]')
    await toolbar.evaluate((element, value) => { element.style.width = `${value}px`; element.style.maxWidth = '100%' }, width)

    const add = target.getByRole('button', { name: /^上传 / })
    await expect(add).toHaveCount(0)
    await target.click({ position: { x: 2, y: 2 } })
    await expect(add).toBeVisible()
    const previews = target.getByRole('button', { name: /^放大查看 / })
    await expect(previews).toHaveCount(3)
    const rects = await previews.evaluateAll((items) => items.map((item) => { const r = item.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, right: r.right } }))
    expect(Math.max(...rects.map((r) => r.y)) - Math.min(...rects.map((r) => r.y))).toBeLessThan(1)
    expect(rects.every((r) => r.width >= 40 && r.width <= 48)).toBe(true)

    const addBox = await add.boundingBox()
    expect(addBox!.y + addBox!.height).toBeLessThanOrEqual(rects[0].y)
    expect(addBox!.x).toBeLessThanOrEqual(rects[0].x)
    const downloads = target.getByRole('link', { name: /^下载 / })
    await expect(downloads).toHaveCount(3)
    await expect(downloads.first()).toHaveAttribute('download', images[0].name)
    expect(await downloads.first().textContent()).toBe('')
    await expect(target.getByText(/共\s*\d+\s*(张|个)/)).toHaveCount(0)
    const deleteButtons = target.getByRole('button', { name: /^删除 / })
    await expect(deleteButtons).toHaveCount(3)
    await page.mouse.move(0, 0)
    await target.screenshot({ path: testInfo.outputPath(`attachment-${width}.png`) })
    await previews.first().click()
    await expect(page.getByRole('dialog', { name: '图片预览' })).toBeVisible()
    await page.getByRole('button', { name: '关闭图片预览' }).click()
    await target.click({ position: { x: 2, y: 2 } })
    await expect(add).toBeVisible()
    const fileChooser = page.waitForEvent('filechooser')
    await add.focus()
    await add.press('Enter')
    await (await fileChooser).setFiles({ name: 'extra.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j7mQAAAAASUVORK5CYII=', 'base64') })
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(target.getByText('待保存 1 个')).toBeVisible()
    expect(f.writes).toHaveLength(0)
    await cell(page, 'sku').click({ position: { x: 2, y: 2 } })
    await expect(add).toHaveCount(0)
    await target.click({ position: { x: 2, y: 2 } })
    await expect(add).toBeVisible()
    await page.getByRole('textbox', { name: '搜索' }).click()
    await expect(add).toHaveCount(0)
  })
}

test('empty, single image, and read-only cells keep their existing actions', async ({ page }, testInfo) => {
  const f = await fixture(page)
  Object.assign(f.records[0], { productImages: images.slice(0, 1) })
  Object.assign(f.records[4], { productImages: images })
  await page.reload()
  const single = cell(page, 'image')
  const singleAdd = single.getByRole('button', { name: /^上传 / })
  await expect(singleAdd).toHaveCount(0)
  await single.click({ position: { x: 2, y: 2 } })
  await expect(singleAdd).toBeVisible()
  const previewBox = await single.getByRole('button', { name: /^放大查看 / }).boundingBox()
  const addBox = await single.getByRole('button', { name: /^上传 / }).boundingBox()
  expect(addBox!.y + addBox!.height).toBeLessThanOrEqual(previewBox!.y)
  await expect(single.getByRole('button', { name: '删除 产品图1.svg' })).toBeVisible()
  const empty = cell(page, 'image', 1)
  const emptyAdd = empty.getByRole('button', { name: /^上传 / })
  await expect(emptyAdd).toHaveCount(0)
  await empty.click({ position: { x: 2, y: 2 } })
  await expect(emptyAdd).toBeVisible()
  await expect(cell(page, 'image', 1).getByRole('button', { name: /^删除 / })).toHaveCount(0)
  await expect(cell(page, 'image', 4).getByRole('button', { name: /^上传 / })).toHaveCount(0)
  await expect(cell(page, 'image', 4).getByRole('button', { name: /^放大查看 / })).toHaveCount(3)
  await expect(cell(page, 'image', 4).getByRole('button', { name: /^删除 / })).toHaveCount(0)
  await cell(page, 'image', 4).click({ position: { x: 2, y: 2 } })
  await expect(emptyAdd).toHaveCount(0)
  await expect(singleAdd).toHaveCount(0)
  await expect(page.getByText(/共\s*\d+\s*(张|个)/)).toHaveCount(0)
  const remove = single.getByRole('button', { name: '删除 产品图1.svg' })
  await remove.click()
  await expect(single.getByRole('button', { name: '撤销删除 产品图1.svg' })).toBeVisible()
  await expect(page.getByRole('button', { name: /^保存（1）$/ })).toBeEnabled()
  await single.getByRole('button', { name: '撤销删除 产品图1.svg' }).click()
  await single.screenshot({ path: testInfo.outputPath('attachment-single.png') })
  await cell(page, 'image', 1).screenshot({ path: testInfo.outputPath('attachment-empty.png') })
  expect(f.writes).toHaveLength(0)
})

test('editable attachment removal commits only from the table save button', async ({ page }) => {
  const f = await fixture(page)
  Object.assign(f.records[0], { productImages: images })
  await page.reload()
  let savedPayload: Record<string, unknown> | null = null
  let current = [...images]
  await page.route('**/api/production-workspace/' + f.records[0].id, async (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { ...f.records[0], productImages: current, actions: [], payload: {}, canEditSalesFields: true, canEditFollowerFields: false } })
    if (route.request().method() === 'PATCH') {
      const raw = route.request().postData() ?? ''
      const serialized = raw.match(/name="payload"\r\n\r\n([^\r]+)/)?.[1]
      savedPayload = serialized ? JSON.parse(serialized) as Record<string, unknown> : null
      const removal = (savedPayload?.removeAttachments as Array<{ slot: string; fileToken: string }> | undefined) ?? []
      current = current.filter((file) => !removal.some((item) => item.slot === 'productImages' && item.fileToken === file.fileToken))
      f.records[0].productImages = current
      return route.fulfill({ json: { ok: true, saved: true } })
    }
    return route.fallback()
  })
  const target = cell(page, 'image')
  await expect(target.getByRole('button', { name: /^上传 / })).toHaveCount(0)
  await target.getByRole('button', { name: '删除 产品图1.svg' }).click()
  await expect(target.getByRole('button', { name: '撤销删除 产品图1.svg' })).toBeVisible()
  await expect(target.getByRole('button', { name: /^上传 / })).toBeVisible()
  expect(savedPayload).toBeNull()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  const save = page.getByRole('button', { name: /^保存/ })
  await save.click()
  await expect(save).not.toHaveText('保存中…')
  await expect.poll(() => savedPayload).not.toBeNull()
  expect(savedPayload?.removeAttachments).toEqual([{ slot: 'productImages', fileToken: 'layout-0' }])
  await expect(target.getByRole('button', { name: /^放大查看 / })).toHaveCount(2)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(f.writes).toHaveLength(0)
})
