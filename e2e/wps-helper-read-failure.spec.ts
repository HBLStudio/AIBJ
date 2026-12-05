import { expect, test, type Page } from '@playwright/test'
import { cell, fixture } from './production-table-fixture'
import { WPS_HELPER_VERSION } from '../web/src/productionWpsOriginalImages'

test.setTimeout(120_000)
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEUlEQVR4nGMQqc/8D8IMMAYAQggH7Q4qcOUAAAAASUVORK5CYII='
const token = 'd'.repeat(64)
const references = [1, 2, 3].map(index => `file:///C:/Temp/ksohtml/clip_cell_image${index}.png`)
const contentError = 'WPS图片已损坏或内容不完整，请重新复制或上传原图'
type Failure = 'rejected' | 'stream' | 'decode' | 'none'

async function paste(page: Page) {
  await page.evaluate(({ references, png }) => {
    const data = new DataTransfer()
    data.setData('text/html', '<table>' + references.map(src => `<tr><td><img src="${src}"></td></tr>`).join('') + '</table>')
    data.setData('text/plain', '\n\n')
    data.items.add(new File([Uint8Array.from(atob(png), c => c.charCodeAt(0))], 'image.png', { type: 'image/png' }))
    document.activeElement!.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }))
  }, { references, png })
}

async function helper(page: Page, options: { failure: Failure }) {
  const calls: string[] = []
  await page.route('http://127.0.0.1:8794/**', async route => {
    const path = new URL(route.request().url()).pathname
    calls.push(path)
    const headers = { 'Access-Control-Allow-Origin': new URL(page.url()).origin }
    if (path === '/health') return route.fulfill({ headers, json: { app: 'aibj-wps-images', version: WPS_HELPER_VERSION } })
    if (path === '/session') return route.fulfill({ headers, json: { token } })
    if (path !== '/images') return route.fulfill({ headers, status: 404, json: {} })
    if (options.failure === 'rejected') return route.fulfill({ headers, status: 422, json: { error: contentError } })
    const base64 = options.failure === 'decode' ? Buffer.alloc(64).toString('base64') : png
    const size = Buffer.from(base64, 'base64').length
    const messages: unknown[] = references.flatMap(reference => [
      { type: 'image', reference, name: reference.split('/').at(-1)!, size },
      { type: 'chunk', offset: 0, base64 },
    ])
    messages.push(options.failure === 'stream' ? { type: 'error', error: contentError } : { type: 'done', count: 3, total: 3 * size })
    return route.fulfill({ headers, contentType: 'application/x-ndjson', body: messages.map(value => JSON.stringify(value) + '\n').join('') })
  })
  return calls
}

for (const failure of ['rejected', 'stream', 'decode'] as const) {
  test(`three final pictures failing at ${failure} retain connection, originals and a useful retry`, async ({ page }, info) => {
    const f = await fixture(page, 'order_follower', false, false, ['finalConfirmationImages'])
    const original = { fileToken: 'original', name: '原附件.png', url: 'data:image/png;base64,' + png, contentType: 'image/png' }
    for (const record of f.records.slice(0, 3)) Object.assign(record, { finalConfirmationImages: [original], rowHeight: 140 })
    const cached = failure === 'stream'
    if (cached) await page.evaluate(token => sessionStorage.setItem('aibj-wps-original-images', token), token)
    await page.reload()
    const seedDraft = async () => {
      await cell(page, 'finalConfirmationImages', 4).click({ position: { x: 3, y: 3 } })
      await page.evaluate(png => {
        const data = new DataTransfer()
        data.items.add(new File([Uint8Array.from(atob(png), c => c.charCodeAt(0))], '已有草稿.png', { type: 'image/png' }))
        document.activeElement!.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }))
      }, png)
      await expect(cell(page, 'finalConfirmationImages', 4).locator('.production-attachment-draft')).toContainText('已有草稿.png')
    }
    await seedDraft()
    const options = { failure: failure as Failure }
    const calls = await helper(page, options)
    const select = async () => {
      await cell(page, 'finalConfirmationImages').click({ position: { x: 3, y: 3 } })
      await cell(page, 'finalConfirmationImages', 2).click({ position: { x: 3, y: 3 }, modifiers: ['Shift'] })
    }
    await select()
    await paste(page)
    const report = page.getByLabel('粘贴处理结果', { exact: true })
    await expect(report).toContainText('写入草稿 0 个 · 跳过 3 个')
    const dialog = page.getByRole('dialog', { name: '图片助手', exact: true })
    await expect(dialog).toHaveCount(0)
    await expect(page.locator('.production-attachment-draft')).toHaveCount(1)
    for (let row = 0; row < 3; row++) await expect(cell(page, 'finalConfirmationImages', row).getByRole('button', { name: '放大查看 原附件.png' })).toBeVisible()
    expect(f.writes).toHaveLength(0)
    expect(calls).toEqual(cached ? ['/health', '/images'] : ['/health', '/session', '/images'])
    await report.getByRole('button', { name: '处理图片助手' }).click()
    await expect(dialog).toContainText('助手已连接，上次图片未读取成功')
    await expect(dialog.getByRole('link', { name: '安装图片助手', exact: true })).toHaveCount(0)
    await expect(dialog).toContainText('无需重新安装')
    await dialog.screenshot({ path: info.outputPath(`wps-${failure}-connected-read-failure.png`) })
    await dialog.getByRole('button', { name: '返回表格', exact: true }).click()
    await page.keyboard.press('Control+z')
    await expect(page.locator('.production-attachment-draft')).toHaveCount(0)

    // A fresh settings hook must check connectivity and retain the separate read failure.
    await page.getByRole('link', { name: '个人设置', exact: true }).click()
    await page.getByRole('region', { name: '图片助手设置' }).getByRole('button', { name: '管理', exact: true }).click()
    await expect(dialog).toContainText('助手已连接，上次图片未读取成功')
    await expect(dialog.getByRole('link', { name: '安装图片助手', exact: true })).toHaveCount(0)
    expect(calls.filter(path => path === '/images')).toHaveLength(1)
    await dialog.getByRole('button', { name: '完成', exact: true }).click()
    await page.goBack()
    await expect(cell(page, 'finalConfirmationImages')).toBeVisible()
    await seedDraft()
    await select()
    await paste(page)
    await expect(report).toContainText('写入草稿 0 个 · 跳过 3 个')
    await expect(dialog).toHaveCount(0)
    expect(calls.filter(path => path === '/images')).toHaveLength(2)
    expect(calls.filter(path => path === '/session')).toHaveLength(cached ? 2 : 3)

    options.failure = 'none'
    await select()
    await paste(page)
    const preview = page.getByRole('dialog', { name: /确认.*粘贴/ })
    await expect(preview).toBeVisible()
    await preview.getByRole('button', { name: /^粘贴可写单元格/ }).click()
    await expect(page.locator('.production-attachment-draft')).toHaveCount(4)
    expect(await page.evaluate(() => sessionStorage.getItem('aibj-wps-last-read-error'))).toBeNull()
    await page.keyboard.press('Control+z')
    await expect(page.locator('.production-attachment-draft')).toHaveCount(1)
    await expect(cell(page, 'finalConfirmationImages', 4).locator('.production-attachment-draft')).toContainText('已有草稿.png')
    expect(f.writes).toHaveLength(0)
  })
}

test('opening settings checks an installed helper before offering installation', async ({ page }) => {
  await fixture(page, 'order_follower', false, false, ['cadImages'])
  const calls = await helper(page, { failure: 'none' })
  await page.getByRole('link', { name: '个人设置', exact: true }).click()
  expect(calls).toEqual([])
  await page.getByRole('region', { name: '图片助手设置' }).getByRole('button', { name: '管理', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '图片助手', exact: true })
  await expect(dialog).toContainText('已连接，可以开始粘贴')
  await expect(dialog.getByRole('link', { name: '安装图片助手', exact: true })).toHaveCount(0)
  expect(calls).toEqual(['/health', '/session'])
})
