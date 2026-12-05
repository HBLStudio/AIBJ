import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { expect, test } from '@playwright/test'
import { cell, fixture } from './production-table-fixture'
import { fingerprintWpsDib } from '../scripts/wps-dib'
import { createWpsHelperServer, WPS_HELPER_VERSION } from '../scripts/wps-image-helper-server'
import type { AddressInfo } from 'node:net'

const capture = process.env.AIBJ_WPS_CLIPBOARD_CAPTURE
const realHtml = capture ? readFileSync(capture + '/clipboard.html', 'utf8') : ''
const realPng = capture ? readFileSync(capture + '/clipboard.png').toString('base64') : ''
const originals = capture ? [2, 3].map(n => readFileSync(process.env.AIBJ_WPS_ORIGINALS_DIR
  ? `${process.env.AIBJ_WPS_ORIGINALS_DIR}/第${n - 1}格原图.png`
  : `${process.env.TEMP}/ksohtml/clip_cell_image${n}.png`).toString('base64')) : []
const refs = (html: string) => [...html.matchAll(/<img\b[^>]*src="([^"]+)"/g)].map(m => m[1]!)
const wpsHtml = '<table><tr><td><img src="file:///C:/Temp/ksohtml/clip_cell_image2.png"></td></tr><tr><td><img src="file:///C:/Temp/ksohtml/clip_cell_image3.png"></td></tr></table>'
const token = 'a'.repeat(64)
function streamImages(images: Array<{ reference: string; name: string; base64: string }>) {
  let total = 0
  const lines: unknown[] = []
  for (const image of images) {
    const bytes = Buffer.from(image.base64, 'base64')
    total += bytes.length
    lines.push({ type: 'image', reference: image.reference, name: image.name, size: bytes.length })
    for (let offset = 0; offset < bytes.length; offset += 1024 * 1024) lines.push({ type: 'chunk', offset, base64: bytes.subarray(offset, offset + 1024 * 1024).toString('base64') })
  }
  lines.push({ type: 'done', count: images.length, total })
  return { body: lines.map(line => JSON.stringify(line) + '\n').join(''), contentType: 'application/x-ndjson' }
}

test('unavailable originals never fall back to a cropped WPS thumbnail', async ({ page }) => {
  await page.goto('/')
  const result = await page.evaluate(async html => {
    const parser = await import('/src/productionImageClipboard.ts')
    const canvas = document.createElement('canvas'); canvas.width = 101; canvas.height = 113
    const blob = await new Promise<Blob>(resolve => canvas.toBlob(b => resolve(b!)))
    return parser.resolveProductionImageClipboard({ text: '', html, files: [new File([blob], 'image.png', { type: 'image/png' })] }, [[''], ['']])
  }, wpsHtml)
  expect(result.images).toEqual([])
  expect(result.issues).toHaveLength(2)
  expect(result.issues[0].reason).toContain('启用WPS原图')
})

test('explicit original resolver is called once and files follow references rather than return order', async ({ page }) => {
  await page.goto('/')
  const result = await page.evaluate(async html => {
    const parser = await import('/src/productionImageClipboard.ts')
    let calls = 0
    const result = await parser.resolveProductionImageClipboard({ text: '', html, files: [], resolveWpsOriginals: async () => {
      calls++
      return [new File(['three'], 'clip_cell_image3.png', { type: 'image/png' }), new File(['two'], 'clip_cell_image2.png', { type: 'image/png' })]
    } }, [[''], ['']])
    return { calls, images: await Promise.all(result.images.map(async item => ({ row: item.row, value: await item.files[0].text() }))), issues: result.issues }
  }, wpsHtml)
  expect(result).toEqual({ calls: 1, images: [{ row: 0, value: 'two' }, { row: 1, value: 'three' }], issues: [] })
})

test('actual WPS originals preserve full dimensions and SHA256; browser bitmap fingerprint matches native DIB', async ({ page }) => {
  test.skip(!capture, 'Requires explicitly supplied private WPS snapshot.')
  const native = fingerprintWpsDib(readFileSync(capture + '/clipboard.dib'))
  let requested: unknown
  await page.route('http://127.0.0.1:8794/images', async route => {
    requested = route.request().postDataJSON()
    await route.fulfill({ ...streamImages(refs(realHtml).map((reference, i) => ({ reference, name: `clip_cell_image${i + 2}.png`, base64: originals[i]! }))), headers: { 'Access-Control-Allow-Origin': new URL(page.url()).origin } })
  })
  await page.goto('/')
  const result = await page.evaluate(async ({ html, png, token }) => {
    const parser = await import('/src/productionImageClipboard.ts')
    const helper = await import('/src/productionWpsOriginalImages.ts')
    const files = [new File([Uint8Array.from(atob(png), c => c.charCodeAt(0))], 'image.png', { type: 'image/png' })]
    const result = await parser.resolveProductionImageClipboard({ text: '', html, files, resolveWpsOriginals: references => helper.readWpsOriginalImages(references, files, token) }, [[''], ['']])
    return { issues: result.issues, images: await Promise.all(result.images.map(async item => {
      const file = item.files[0], image = await createImageBitmap(file)
      const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer())), n => n.toString(16).padStart(2, '0')).join('')
      const value = { row: item.row, width: image.width, height: image.height, hash }; image.close(); return value
    })) }
  }, { html: realHtml, png: realPng, token })
  expect(requested).toEqual({ references: refs(realHtml), fingerprint: native, stream: true })
  expect(result.issues).toEqual([])
  expect(result.images).toEqual(originals.map((base64, row) => ({ row, width: 1697, height: 956, hash: createHash('sha256').update(Buffer.from(base64, 'base64')).digest('hex') })))
})

test('helper errors retain originals and do not stage thumbnail replacements', async ({ page }) => {
  const f = await fixture(page, 'order_follower', false, false, ['cadImages'])
  for (const row of f.records.slice(0, 2)) Object.assign(row, { status: '待提交CAD' })
  await page.reload()
  await expect(cell(page, 'cadImages')).toBeVisible()
  await page.route('http://127.0.0.1:8794/**', route => route.abort('connectionrefused'))
  await cell(page, 'cadImages').click({ position: { x: 3, y: 3 } })
  await page.evaluate(html => {
    const data = new DataTransfer(); data.setData('text/html', html)
    document.activeElement!.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }))
  }, wpsHtml)
  const access = page.getByRole('dialog', { name: '图片助手', exact: true })
  await expect(access).toBeVisible()
  await expect(access.locator('footer').getByRole('button', { name: '检查连接', exact: true })).toBeVisible()
  await expect(page.locator('.production-attachment-draft')).toHaveCount(0)
  expect(f.writes).toHaveLength(0)
})

test('authorized real WPS paste previews originals, cancellation and undo preserve existing pictures', async ({ page }, info) => {
  test.skip(!capture, 'Requires explicitly supplied private WPS snapshot.')
  const f = await fixture(page, 'order_follower', false, false, ['cadImages'])
  for (const row of f.records.slice(0, 2)) Object.assign(row, { status: '待提交CAD', rowHeight: 180 })
  await page.evaluate(token => sessionStorage.setItem('aibj-wps-original-images', token), token)
  await page.route('http://127.0.0.1:8794/images', route => route.fulfill({ ...streamImages(refs(realHtml).map((reference, i) => ({ reference, name: `clip_cell_image${i + 2}.png`, base64: originals[i]! }))), headers: { 'Access-Control-Allow-Origin': new URL(page.url()).origin } }))
  await page.reload()
  const paste = async () => {
    await cell(page, 'cadImages').click({ position: { x: 3, y: 3 } })
    await page.evaluate(({ html, png }) => {
      const data = new DataTransfer(); data.setData('text/html', html)
      data.items.add(new File([Uint8Array.from(atob(png), c => c.charCodeAt(0))], 'image.png', { type: 'image/png' }))
      document.activeElement!.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }))
    }, { html: realHtml, png: realPng })
  }
  await paste()
  const dialog = page.getByRole('dialog', { name: /确认.*粘贴/ })
  await expect(dialog.getByRole('img')).toHaveCount(2)
  expect(await dialog.getByRole('img').first().evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(1697)
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  await expect(page.locator('.production-attachment-draft')).toHaveCount(0)
  await paste()
  await dialog.screenshot({ path: info.outputPath('wps-original-preview.png') })
  await dialog.getByRole('button', { name: /^粘贴可写单元格/ }).click()
  await expect(page.locator('.production-attachment-draft [role=listitem]')).toHaveCount(2)
  await page.keyboard.press('Control+z')
  await expect(page.locator('.production-attachment-draft')).toHaveCount(0)
  expect(f.writes).toHaveLength(0)
})

test('authorization requires a real popup approval; revoke removes the browser token', async ({ page }) => {
  const f = await fixture(page, 'order_follower', false, false, ['cadImages'])
  for (const row of f.records.slice(0, 2)) Object.assign(row, { status: '待提交CAD' })
  const origin = new URL(page.url()).origin
  const server = createWpsHelperServer({ origins: [origin], read: async () => [] })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const local = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  let holdGrant = false
  let releaseGrant!: () => void, grantStarted!: () => void
  const held = new Promise<void>(resolve => { releaseGrant = resolve })
  const started = new Promise<void>(resolve => { grantStarted = resolve })
  await page.context().route('http://127.0.0.1:8794/**', async route => {
    const url = new URL(route.request().url())
    const source = route.request().headers().origin === 'http://127.0.0.1:8794' ? local : origin
    const response = await fetch(local + url.pathname + url.search, { method: route.request().method(), headers: { Origin: source, 'Content-Type': 'application/json', Authorization: route.request().headers().authorization ?? '' }, body: route.request().postData() ?? undefined })
    const body = await response.text()
    if (holdGrant && url.pathname === '/grant') { grantStarted(); await held }
    if (route.request().isNavigationRequest() || !holdGrant || url.pathname !== '/grant') await route.fulfill({ status: response.status, body, headers: { 'Content-Type': response.headers.get('content-type') ?? 'application/json', 'Access-Control-Allow-Origin': origin } })
    else try { await route.fulfill({ status: response.status, body, headers: { 'Content-Type': 'application/json' } }) } catch { /* popup was deliberately closed by revoke */ }
  })
  try {
    await page.reload()
    await cell(page, 'cadImages').click({ position: { x: 3, y: 3 } })
    await page.evaluate(html => {
      const data = new DataTransfer(); data.setData('text/html', html)
      document.activeElement!.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }))
    }, wpsHtml)
    const access = page.getByRole('dialog', { name: '图片助手', exact: true })
    const popupPromise = page.waitForEvent('popup')
    await access.getByRole('button', { name: '确认网站', exact: true }).click()
    const popup = await popupPromise
    await page.evaluate(() => window.postMessage({ type: 'aibj-wps-authorized', token: 'b'.repeat(64) }, location.origin))
    expect(await page.evaluate(() => sessionStorage.getItem('aibj-wps-original-images'))).toBeNull()
    await popup.getByRole('button', { name: '授权此网站' }).click()
    await expect(access).toContainText('已连接，可以开始粘贴')
    expect(await page.evaluate(() => sessionStorage.getItem('aibj-wps-original-images'))).toMatch(/^[a-f0-9]{64}$/)
    holdGrant = true
    const secondPopup = page.waitForEvent('popup')
    await access.locator('summary').click()
    await access.getByRole('button', { name: '重新确认网站' }).click()
    const waitingPopup = await secondPopup
    await waitingPopup.getByRole('button', { name: '授权此网站' }).click()
    await started
    await access.getByRole('button', { name: '取消网站确认' }).click()
    await expect(access).toContainText('已撤销本站信任')
    await expect.poll(() => waitingPopup.isClosed()).toBe(true)
    releaseGrant()
    expect(await page.evaluate(() => sessionStorage.getItem('aibj-wps-original-images'))).toBeNull()
    await expect(access.getByRole('button', { name: '确认网站', exact: true })).toBeEnabled()
    expect(f.writes).toHaveLength(0)
  } finally { releaseGrant(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())) }
})

test('simulated official HTTPS origin reaches loopback helper only with browser local-network permission', async ({ page }) => {
  const origin = 'https://mongo.u622068.nyat.app:19092'
  const server = createWpsHelperServer({ origins: [origin], read: async () => { throw new Error('No clipboard access in this network-only test') } })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const cdp = await page.context().newCDPSession(page)
  try {
    const { targetInfo } = await cdp.send('Target.getTargetInfo')
    const browserContextId = targetInfo.browserContextId
    await page.route(origin + '/__wps_network_test__', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>WPS网络授权隔离验证</title>' }))
    await cdp.send('Browser.setPermission', { permission: { name: 'loopback-network' }, setting: 'denied', origin, browserContextId })
    await page.goto(origin + '/__wps_network_test__')
    const denied = await page.evaluate(async base => {
      try { await fetch(base + '/health', { signal: AbortSignal.timeout(4000) }); return false } catch { return true }
    }, base)
    expect(denied).toBe(true)
    await cdp.send('Browser.setPermission', { permission: { name: 'loopback-network' }, setting: 'granted', origin, browserContextId })
    await page.reload()
    const health = await page.evaluate(async base => (await fetch(base + '/health', { signal: AbortSignal.timeout(4000) })).json(), base)
    expect(health).toEqual({ app: 'aibj-wps-images', version: WPS_HELPER_VERSION })
    const unpaired = await page.evaluate(async base => (await fetch(base + '/images', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status, base)
    expect(unpaired).toBe(401)
  } finally { await cdp.detach(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())) }
})

test('header-only or corrupt WPS originals are rejected before replacement drafts', async ({ page }) => {
  await page.goto('/')
  await page.route('http://127.0.0.1:8794/images', async route => {
    const header = Buffer.alloc(33); header.set([137, 80, 78, 71, 13, 10, 26, 10]); header.writeUInt32BE(13, 8); header.write('IHDR', 12)
    header.writeUInt32BE(100, 16); header.writeUInt32BE(100, 20)
    await route.fulfill({ ...streamImages([{ reference: refs(wpsHtml)[0]!, name: 'clip_cell_image2.png', base64: header.toString('base64') }]), headers: { 'Access-Control-Allow-Origin': new URL(page.url()).origin } })
  })
  const error = await page.evaluate(async ({ reference, token }) => {
    const helper = await import('/src/productionWpsOriginalImages.ts')
    const canvas = document.createElement('canvas'); canvas.width = 1; canvas.height = 1
    const blob = await new Promise<Blob>(resolve => canvas.toBlob(value => resolve(value!)))
    try { await helper.readWpsOriginalImages([reference], [new File([blob], 'image.png', { type: 'image/png' })], token); return '' }
    catch (error) { return (error as Error).message }
  }, { reference: refs(wpsHtml)[0]!, token })
  expect(error).toMatch(/无法解码|损坏/)
})
