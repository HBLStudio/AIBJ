import { expect, test, type Page } from '@playwright/test'
import { cell, fixture, saveChanges } from './production-table-fixture'

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j7mQAAAAASUVORK5CYII='
const images = Array.from({ length: 4 }, (_, i) => ({ name: `产品图-${i + 1}.png`, fileToken: `image-${i}`, url: `data:image/png;base64,${png}#${i}` }))
test.setTimeout(60_000)

async function pasteImages(page: Page, count = 4) {
  await cell(page, 'image').hover()
  await page.evaluate(({ png, count }) => {
    const data = new DataTransfer()
    for (let i = 0; i < count; i++) data.items.add(new File([Uint8Array.from(atob(png), (char) => char.charCodeAt(0))], `粘贴-${i + 1}.png`, { type: 'image/png', lastModified: i }))
    document.body.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }))
  }, { png, count })
}

test('pending image previews stay loaded through removal and remain compact in a narrow column', async ({ page }, testInfo) => {
  await fixture(page, 'sales', true)
  await pasteImages(page)
  const pending = cell(page, 'image').getByRole('list', { name: '产品图待保存文件' })
  await expect(pending.locator('img')).toHaveCount(4)
  await expect.poll(() => pending.locator('img').evaluateAll((items) => items.every((image) => (image as HTMLImageElement).complete && (image as HTMLImageElement).naturalWidth > 0))).toBe(true)
  await expect(cell(page, 'image')).toContainText('待保存 4 个')
  expect((await cell(page, 'image').boundingBox())!.height).toBeLessThan(220)
  await page.screenshot({ path: `logs/product-images-pending-${testInfo.project.name}.png` })
  await pending.getByRole('button', { name: '移除待保存文件 粘贴-1.png', exact: true }).click()
  await expect(pending.locator('img')).toHaveCount(3)
  await expect.poll(() => pending.locator('img').evaluateAll((items) => items.every((image) => (image as HTMLImageElement).naturalWidth > 0))).toBe(true)
  await expect(cell(page, 'image')).toContainText('待保存 3 个')
})

test('object URLs are recreated safely and released when duplicate-name drafts are removed', async ({ page }) => {
  await page.addInitScript(() => {
    const live = new Set<string>()
    const create = URL.createObjectURL.bind(URL)
    const revoke = URL.revokeObjectURL.bind(URL)
    URL.createObjectURL = (file) => { const url = create(file); live.add(url); return url }
    URL.revokeObjectURL = (url) => { live.delete(url); revoke(url) }
    Object.assign(window, { livePreviewUrlCount: () => live.size })
  })
  await fixture(page, 'sales', true)
  await pasteImages(page, 1)
  await pasteImages(page, 1)
  const pending = cell(page, 'image').getByRole('list', { name: '产品图待保存文件' })
  await expect.poll(() => page.evaluate(() => (window as unknown as { livePreviewUrlCount: () => number }).livePreviewUrlCount())).toBe(2)
  await pending.getByRole('button', { name: /^移除待保存文件 / }).first().click()
  await expect(pending.locator('img')).toHaveCount(1)
  await expect.poll(() => pending.locator('img').evaluateAll((items) => items.every((image) => (image as HTMLImageElement).naturalWidth > 0))).toBe(true)
  await pending.getByRole('button', { name: /^移除待保存文件 / }).click()
  await expect.poll(() => page.evaluate(() => (window as unknown as { livePreviewUrlCount: () => number }).livePreviewUrlCount())).toBe(0)
  await expect(page.getByRole('button', { name: /^保存/ })).toBeDisabled()
})

test('an unreadable image has a visible fallback and can still be removed', async ({ page }) => {
  await fixture(page, 'sales', true)
  await cell(page, 'image').hover()
  await page.evaluate(() => {
    const data = new DataTransfer()
    data.items.add(new File(['not an image'], '损坏.png', { type: 'image/png' }))
    document.body.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }))
  })
  await expect(cell(page, 'image').getByRole('img', { name: '无法预览 损坏.png', exact: true })).toBeVisible()
  await expect(cell(page, 'image')).toContainText('待保存 1 个')
  await cell(page, 'image').getByRole('button', { name: '移除待保存文件 损坏.png', exact: true }).click()
  await expect(page.getByRole('button', { name: /^保存/ })).toBeDisabled()
})

test('all saved product images appear and open the complete gallery at the selected image', async ({ page }, testInfo) => {
  const f = await fixture(page, 'sales', true)
  Object.assign(f.records[0], { image: images[0].url, productImages: images })
  await page.reload()
  const imageCell = cell(page, 'image')
  await expect(imageCell.getByRole('button', { name: /^放大查看 / })).toHaveCount(4)
  await expect(imageCell).toContainText('4 张')
  await expect.poll(() => imageCell.locator('img').evaluateAll((items) => items.every((image) => (image as HTMLImageElement).naturalWidth > 0))).toBe(true)
  for (const image of images) await expect(imageCell.getByRole('link', { name: `下载 ${image.name}`, exact: true })).toBeVisible()
  await page.screenshot({ path: `logs/product-images-saved-${testInfo.project.name}.png` })
  await imageCell.getByRole('button', { name: '放大查看 产品图-3.png', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '图片预览', exact: true })
  await expect(dialog).toBeVisible()
  await expect(dialog.locator('img').first()).toHaveAttribute('src', images[2].url)
  await page.keyboard.press('ArrowRight')
  await expect(dialog.locator('img').first()).toHaveAttribute('src', images[3].url)
  await page.keyboard.press('Escape')
  await expect(page.locator('tbody tr').first().getByRole('checkbox')).not.toBeChecked()
  expect(f.writes).toHaveLength(0)
})

test('saved image count is included in the ten image limit before staging', async ({ page }) => {
  const f = await fixture(page, 'sales', true)
  Object.assign(f.records[0], { image: images[0].url, productImages: Array.from({ length: 9 }, (_, i) => ({ ...images[0], fileToken: `old-${i}`, url: images[0].url + i })) })
  await page.reload()
  await pasteImages(page, 2)
  await expect(page.getByRole('alert').filter({ hasText: '最多保存 10 个文件' })).toBeVisible()
  await expect(cell(page, 'image')).not.toContainText('待保存')
  await expect(page.getByRole('button', { name: /^保存/ })).toBeDisabled()
})

test('saving multiple pasted images refreshes all thumbnails and clears only successful drafts', async ({ page }) => {
  const f = await fixture(page, 'sales', true)
  const uploads: string[] = []
  await page.route('**/api/production-workspace/' + f.records[0].id, async (route) => {
    if (route.request().method() !== 'PATCH') return route.fallback()
    uploads.push(route.request().postData() ?? '')
    Object.assign(f.records[0], { image: images[0].url, productImages: images })
    return route.fulfill({ json: { ok: true } })
  })
  await pasteImages(page)
  expect(uploads).toHaveLength(0)
  await saveChanges(page)
  expect(uploads).toHaveLength(1)
  expect(uploads[0].match(/name="productImages"/g)).toHaveLength(4)
  await expect(cell(page, 'image')).not.toContainText('待保存')
  await expect(cell(page, 'image').getByRole('button', { name: /^放大查看 / })).toHaveCount(4)
  await expect(page.getByRole('button', { name: /^保存/ })).toBeDisabled()
})
