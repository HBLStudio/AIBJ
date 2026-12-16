import { expect, test, type Page } from '@playwright/test'
import { cell, fixture, saveChanges, visibleCell } from './production-table-fixture'

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j7mQAAAAASUVORK5CYII='
test.setTimeout(60_000)

async function pasteFiles(page: Page, files: Array<{ name: string; type: string; content?: string }>) {
  return page.evaluate((incoming) => {
    const data = new DataTransfer()
    for (const file of incoming) data.items.add(new File([file.type.startsWith('image/') && file.content ? Uint8Array.from(atob(file.content), (char) => char.charCodeAt(0)) : file.content ?? 'test attachment'], file.name, { type: file.type }))
    const event = new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data })
    document.body.dispatchEvent(event)
    return event.defaultPrevented
  }, files)
}

test('hovering a cell pastes images and attachments into that row without opening a panel or saving', async ({ page }) => {
  await fixture(page, 'sales', true)
  const uploads: string[] = []
  await page.route('**/api/production-workspace/*', async (route) => {
    if (!route.request().headers()['content-type']?.includes('multipart/form-data')) return route.fallback()
    uploads.push(route.request().postData() ?? '')
    return route.fulfill({ json: { ok: true } })
  })
  await cell(page, 'image').hover()
  expect(await pasteFiles(page, [{ name: 'product.png', type: 'image/png', content: png }])).toBe(true)
  await expect(cell(page, 'image')).toContainText('product.png')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await (await visibleCell(page, 'dxfFiles', 1)).hover()
  expect(await pasteFiles(page, [{ name: 'drawing.dxf', type: 'application/dxf' }, { name: 'spec.pdf', type: 'application/pdf' }])).toBe(true)
  await expect(cell(page, 'dxfFiles', 1)).toContainText('drawing.dxf')
  await expect(cell(page, 'dxfFiles', 1)).toContainText('spec.pdf')
  expect(uploads).toHaveLength(0)
  await saveChanges(page)
  expect(uploads).toHaveLength(2)
  expect(uploads.some((body) => body.includes('name="productImages"') && body.includes('product.png'))).toBe(true)
  expect(uploads.some((body) => body.includes('name="dxfFiles"') && body.includes('spec.pdf'))).toBe(true)
})

test('pasted images remain editable until removed or explicitly saved', async ({ page }) => {
  await fixture(page, 'sales', true)
  await (await visibleCell(page, 'customerLogos', 2)).hover()
  expect(await pasteFiles(page, [{ name: 'clipboard-image.png', type: 'image/png', content: png }])).toBe(true)
  await expect(cell(page, 'customerLogos', 2)).toContainText('clipboard-image.png')
  await expect(cell(page, 'customerLogos', 0)).not.toContainText('clipboard-image.png')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await cell(page, 'customerLogos', 2).getByRole('button', { name: /^移除待保存文件 / }).click()
  await expect(cell(page, 'customerLogos', 2)).not.toContainText('待保存')
  await expect(page.getByRole('button', { name: /^保存/ })).toHaveCount(0)
})

test('paste respects ownership, read-only attachment sources, current pointer and modal boundaries', async ({ page }) => {
  const f = await fixture(page, 'sales', true)
  const files = [{ name: 'safe.png', type: 'image/png', content: png }]
  await cell(page, 'image', 4).hover()
  expect(await pasteFiles(page, files)).toBe(false)
  await (await visibleCell(page, 'packagingImages')).hover()
  expect(await pasteFiles(page, files)).toBe(false)
  await cell(page, 'image').hover()
  await page.locator('thead').hover()
  expect(await pasteFiles(page, files)).toBe(false)
  Object.assign(f.records[0], { productImages: [{ url: 'data:image/png;base64,' + png, name: 'safe.png', fileToken: 'preview-only' }] })
  await page.reload()
  await cell(page, 'image').getByRole('button', { name: '放大查看 safe.png' }).click()
  await expect(page.getByRole('dialog', { name: 'safe.png', exact: true })).toBeVisible()
  expect(await pasteFiles(page, [{ name: 'spec.pdf', type: 'application/pdf' }])).toBe(false)
  await page.getByRole('button', { name: '关闭图片预览' }).click()
  expect(f.writes).toHaveLength(0)
  await expect(page.getByRole('button', { name: /^保存/ })).toHaveCount(0)
})

test('plain text and focused text editing are not intercepted by hovered file cells', async ({ page }) => {
  await fixture(page, 'sales', true)
  await cell(page, 'image').hover()
  const plainPrevented = await page.evaluate(() => {
    const data = new DataTransfer(); data.setData('text/plain', 'plain text')
    const event = new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data })
    document.body.dispatchEvent(event); return event.defaultPrevented
  })
  expect(plainPrevented).toBe(false)
  await cell(page, 'productionRequirements').dblclick({ position: { x: 3, y: 3 } })
  await cell(page, 'image').hover()
  const filePrevented = await page.evaluate(() => {
    const data = new DataTransfer(); data.items.add(new File(['file'], 'document.pdf', { type: 'application/pdf' }))
    const event = new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data })
    document.querySelector('textarea')!.dispatchEvent(event); return event.defaultPrevented
  })
  expect(filePrevented).toBe(false)
  await page.locator('textarea').press('Escape')
  await expect(page.getByRole('button', { name: /^保存/ })).toHaveCount(0)
})

test('same order files are grouped and a failed order retains files without repeating successful uploads', async ({ page }) => {
  const f = await fixture(page, 'sales', true)
  const uploads: Array<{ id: string; body: string }> = []
  let fail = true
  await page.route('**/api/production-workspace/*', async (route) => {
    if (!route.request().headers()['content-type']?.includes('multipart/form-data')) return route.fallback()
    const id = new URL(route.request().url()).pathname.split('/').at(-1)!
    uploads.push({ id, body: route.request().postData() ?? '' })
    const rejected = fail && id === f.records[1].id
    return route.fulfill({ status: rejected ? 503 : 200, json: rejected ? { error: 'service_unavailable' } : { ok: true } })
  })
  for (const [field, row, name, type] of [['image', 0, 'first.png', 'image/png'], ['dxfFiles', 0, 'first.dxf', 'application/dxf'], ['dxfFiles', 1, 'retry.pdf', 'application/pdf']] as const) {
    await (await visibleCell(page, field, row)).hover()
    expect(await pasteFiles(page, [{ name, type, content: type === 'image/png' ? png : undefined }])).toBe(true)
  }
  await saveChanges(page)
  expect(uploads).toHaveLength(2)
  expect(uploads.find((item) => item.id === f.records[0].id)?.body).toContain('name="productImages"')
  expect(uploads.find((item) => item.id === f.records[0].id)?.body).toContain('name="dxfFiles"')
  await expect(cell(page, 'image')).not.toContainText('待保存')
  await expect(cell(page, 'dxfFiles', 1)).toContainText('retry.pdf')
  await expect(cell(page, 'dxfFiles', 1).getByRole('alert')).toBeVisible()
  await page.getByRole('button', { name: '查看修改', exact: true }).click()
  const review = page.getByRole('dialog')
  await expect(review).toContainText(f.records[1].businessId)
  await expect(review).toContainText('retry.pdf')
  await expect(review.getByRole('alert')).toBeVisible()
  await review.getByRole('button', { name: '关闭弹窗', exact: true }).click()
  await expect(cell(page, 'dxfFiles', 1)).toContainText('retry.pdf')
  expect(uploads).toHaveLength(2)
  fail = false
  await saveChanges(page)
  expect(uploads).toHaveLength(3)
  expect(uploads.filter((item) => item.id === f.records[0].id)).toHaveLength(1)
  await expect(page.getByRole('button', { name: /^保存/ })).toHaveCount(0)
})

test('invalid file types and count limits preserve the files already staged', async ({ page }) => {
  await fixture(page, 'sales', true)
  await cell(page, 'image').hover()
  await pasteFiles(page, [{ name: 'wrong.pdf', type: 'application/pdf' }])
  await expect(page.getByRole('alert').filter({ hasText: '此栏仅支持图片文件' })).toBeVisible()
  await expect(page.getByRole('button', { name: /^保存/ })).toHaveCount(0)
  await (await visibleCell(page, 'dxfFiles')).hover()
  await pasteFiles(page, Array.from({ length: 10 }, (_, i) => ({ name: 'part-' + i + '.dxf', type: 'application/dxf' })))
  await expect(cell(page, 'dxfFiles')).toContainText('待保存 10 个')
  await (await visibleCell(page, 'dxfFiles')).hover()
  expect(await pasteFiles(page, [{ name: 'overflow.dxf', type: 'application/dxf' }])).toBe(true)
  await expect(page.getByRole('alert').filter({ hasText: '最多保存 10 个文件' })).toBeVisible()
  await expect(cell(page, 'dxfFiles')).not.toContainText('overflow.dxf')
  for (let i = 0; i < 10; i++) await cell(page, 'dxfFiles').getByRole('button', { name: /^移除待保存文件 / }).first().press('Enter')
  await expect(page.getByRole('button', { name: /^保存/ })).toHaveCount(0)
})

test('CAD clipboard PDF follows the current follower permission and replaces ten existing files', async ({ page }) => {
  const f = await fixture(page, 'order_follower', true)
  f.records[5].status = '待提交CAD'
  await page.reload()
  let uploaded = ''
  await page.route('**/api/production-workspace/' + f.records[5].id, async (route) => {
    if (route.request().method() === 'PATCH') { uploaded = route.request().postData() ?? ''; return route.fulfill({ json: { ok: true } }) }
    return route.fulfill({ json: { ...f.records[5], cadImages: Array.from({ length: 10 }, (_, i) => ({ fileToken: 'old-' + i, name: 'old.png', url: '/old.png' })) } })
  })
  await (await visibleCell(page, 'cadImages', 5)).hover()
  expect(await pasteFiles(page, [{ name: 'new-version.pdf', type: 'application/pdf' }])).toBe(true)
  await expect(cell(page, 'cadImages', 5)).toContainText('替换当前版本')
  expect(uploaded).toBe('')
  await saveChanges(page)
  expect(uploaded).toContain('name="cadImages"')
  expect(uploaded).toContain('new-version.pdf')
  expect(f.records[5].status).toBe('待提交CAD')
})

test('pending attachments trigger the shared leave warning and survive cancellation', async ({ page }) => {
  await fixture(page, 'sales', true)
  await cell(page, 'image').hover()
  await pasteFiles(page, [{ name: 'keep.png', type: 'image/png', content: png }])
  await page.keyboard.press('F5')
  const dialog = page.getByRole('dialog', { name: '有未保存的修改' })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: '继续编辑' }).click()
  await expect(cell(page, 'image')).toContainText('keep.png')
  await cell(page, 'image').getByRole('button', { name: /^移除待保存文件 / }).click()
  await expect(page.getByRole('button', { name: /^保存/ })).toHaveCount(0)
})
