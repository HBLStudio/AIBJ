import { createHash } from 'node:crypto'
import { crc32 } from 'node:zlib'
import { expect, test } from '@playwright/test'
import { cell, fixture, saveChanges } from './production-table-fixture'

const original = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=', 'base64')
const padding = Buffer.alloc(20 * 1024 * 1024 + 12)
padding.writeUInt32BE(padding.length - 12, 0); padding.write('raNd', 4)
padding.writeUInt32BE(crc32(padding.subarray(4, -4)), padding.length - 4)
const bytes = Buffer.concat([original.subarray(0, -12), padding, original.subarray(-12)])
const sha = (value: Buffer) => createHash('sha256').update(value).digest('hex')

test('an actual image above 16MB with clipboard HTML above 24M can preview, undo, retry and save exact bytes', async ({ page }) => {
  test.setTimeout(120_000)
  const f = await fixture(page, 'sales', false, false, ['image'])
  let uploaded: Buffer | undefined
  let fail = true
  await page.route('**/api/production-workspace/' + f.records[0].id, async route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { ...f.records[0], productImages: [], actions: [], payload: {} } })
    if (route.request().method() !== 'PATCH') return route.fallback()
    if (fail) { fail = false; return route.fulfill({ status: 503, json: { error: 'database_unavailable' } }) }
    uploaded = route.request().postDataBuffer()!
    Object.assign(f.records[0], { productImages: [{ fileToken: 'saved-capacity', name: '粘贴图片-1.png', url: '/saved.png', contentType: 'image/png' }] })
    return route.fulfill({ json: { ok: true } })
  })
  const paste = async () => {
    await cell(page, 'image').click({ position: { x: 3, y: 3 } })
    await page.evaluate(base64 => {
      const data = new DataTransfer()
      data.setData('text/html', `<table><tr><td><img src="data:image/png;base64,${base64}"></td></tr></table>`)
      document.activeElement!.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }))
    }, bytes.toString('base64'))
    await expect(cell(page, 'image').locator('.production-attachment-draft [role=listitem]')).toHaveCount(1)
  }
  await paste()
  await page.keyboard.press('Control+z')
  await expect(page.locator('.production-attachment-draft')).toHaveCount(0)
  await paste()
  await saveChanges(page)
  await expect(page.locator('.production-attachment-draft [role=listitem]')).toHaveCount(1)
  await saveChanges(page)
  await expect(page.locator('.production-attachment-draft')).toHaveCount(0)
  expect(uploaded).toBeDefined()
  const start = uploaded!.indexOf(bytes.subarray(0, 33))
  expect(start).toBeGreaterThan(0)
  expect(sha(uploaded!.subarray(start, start + bytes.length))).toBe(sha(bytes))
})
