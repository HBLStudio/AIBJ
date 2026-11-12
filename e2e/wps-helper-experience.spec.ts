import { expect, test, type Page } from '@playwright/test'
import { cell, fixture } from './production-table-fixture'

const token = 'd'.repeat(64)
const reference = 'file:///C:/Temp/ksohtml/clip_cell_image2.png'
const html = `<table><tr><td><img src="${reference}"></td></tr></table>`

async function follower(page: Page) {
  const f = await fixture(page, 'order_follower', false, false, ['cadImages'])
  for (const record of f.records.slice(0, 2)) Object.assign(record, { status: '待提交CAD' })
  await page.reload()
  await expect(cell(page, 'cadImages')).toBeVisible({ timeout: 20000 })
  return f
}

async function paste(page: Page) {
  return page.evaluate(html => {
    const canvas = document.createElement('canvas'); canvas.width = 2; canvas.height = 2
    const context = canvas.getContext('2d')!; context.fillStyle = '#147f69'; context.fillRect(0, 0, 2, 2)
    return new Promise<string>(resolve => canvas.toBlob(blob => {
      const data = new DataTransfer(); data.setData('text/html', html)
      data.items.add(new File([blob!], 'image.png', { type: 'image/png' }))
      document.activeElement!.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }))
      resolve(canvas.toDataURL().split(',')[1]!)
    }))
  }, html)
}

async function helper(page: Page, options: { trusted?: boolean; expired?: boolean; delay?: Promise<void>; version?: string } = {}) {
  const calls: string[] = []
  let images = 0
  await page.route('http://127.0.0.1:8794/**', async route => {
    const path = new URL(route.request().url()).pathname
    calls.push(path)
    const headers = { 'Access-Control-Allow-Origin': new URL(page.url()).origin }
    if (path === '/health') return route.fulfill({ headers, json: { app: 'aibj-wps-images', version: options.version ?? '1.1.0' } })
    if (path === '/session') return route.fulfill({ headers, status: options.trusted === false ? 401 : 200, json: options.trusted === false ? { error: '请先确认信任此网站' } : { token } })
    if (path === '/revoke') { options.trusted = false; return route.fulfill({ headers, json: { ok: true } }) }
    if (path === '/images') {
      images++
      if (options.expired && images === 1) return route.fulfill({ headers, status: 401, json: { error: '连接已过期' } })
      if (options.delay) await options.delay
      // Synthetic PNG tests connection and staging; it is not a WPS original fidelity sample.
      const base64 = await page.evaluate(() => {
        const canvas = document.createElement('canvas'); canvas.width = 2; canvas.height = 2
        return canvas.toDataURL().split(',')[1]!
      })
      return route.fulfill({ headers, json: { images: [{ reference, name: 'clip_cell_image2.png', base64 }] } })
    }
    return route.fulfill({ headers, status: 404, json: {} })
  })
  return calls
}

test('trusted site resumes on paste without permanent controls or a second user action', async ({ page }) => {
  const f = await follower(page)
  const calls = await helper(page)
  await cell(page, 'cadImages').click({ position: { x: 3, y: 3 } })
  await paste(page)
  await expect(page.locator('.production-attachment-draft [role=listitem]')).toHaveCount(1)
  await expect(page.getByRole('dialog', { name: '图片助手', exact: true })).toHaveCount(0)
  expect(calls).toEqual(['/health', '/session', '/images'])
  await expect(page.getByText('WPS原图粘贴', { exact: true })).toHaveCount(0)
  expect(f.writes).toHaveLength(0)
  await page.keyboard.press('Control+z')
  await expect(page.locator('.production-attachment-draft')).toHaveCount(0)
})

test('expired connection resumes once using remembered trust and retains the original paste', async ({ page }) => {
  await follower(page)
  await page.evaluate(() => sessionStorage.setItem('aibj-wps-original-images', 'a'.repeat(64)))
  await page.reload()
  const calls = await helper(page, { expired: true })
  await cell(page, 'cadImages').click({ position: { x: 3, y: 3 } })
  await paste(page)
  await expect(page.locator('.production-attachment-draft [role=listitem]')).toHaveCount(1)
  expect(calls).toEqual(['/health', '/images', '/health', '/session', '/images'])
  await expect(page.getByRole('dialog', { name: '图片助手', exact: true })).toHaveCount(0)
})

test('first setup is compact, preserves target selection and can be reopened from the existing paste result', async ({ page }, info) => {
  const f = await follower(page)
  const access = { trusted: false }
  await helper(page, access)
  const target = cell(page, 'cadImages')
  await target.click({ position: { x: 3, y: 3 } })
  await paste(page)
  const dialog = page.getByRole('dialog', { name: '图片助手', exact: true })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('button', { name: '确认网站', exact: true })).toBeVisible()
  const box = await dialog.boundingBox()
  expect(box!.width).toBeLessThanOrEqual(361)
  expect(box!.x).toBeGreaterThanOrEqual(0)
  expect(box!.x + box!.width).toBeLessThanOrEqual(page.viewportSize()!.width)
  await dialog.screenshot({ path: info.outputPath('wps-compact-setup.png') })
  await dialog.getByRole('button', { name: '稍后处理' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(target).toBeFocused()
  await page.getByRole('button', { name: '处理图片助手' }).click()
  await expect(dialog).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(target).toBeFocused()
  await expect(page.locator('.production-attachment-draft')).toHaveCount(0)
  expect(f.writes).toHaveLength(0)
  access.trusted = true
  await paste(page)
  await expect(target.locator('.production-attachment-draft [role=listitem]')).toHaveCount(1)
  await page.keyboard.press('Control+z')
  await expect(page.locator('.production-attachment-draft')).toHaveCount(0)
})

for (const cached of [false, true]) {
  test(`installed 1.0.0 prompts an update and recovers after upgrade, cached connection=${cached}`, async ({ page }, info) => {
    const f = await follower(page)
    if (cached) {
      await page.evaluate(() => sessionStorage.setItem('aibj-wps-original-images', 'a'.repeat(64)))
      await page.reload()
    }
    const options = { version: '1.0.0' }
    const calls = await helper(page, options)
    const target = cell(page, 'cadImages')
    await target.click({ position: { x: 3, y: 3 } })
    await paste(page)
    const dialog = page.getByRole('dialog', { name: '图片助手更新', exact: true })
    await expect(dialog).toBeVisible()
    await expect(dialog).toContainText('当前版本1.0.0，请更新至1.1.0')
    await expect(dialog.getByRole('link', { name: '下载更新', exact: true })).toHaveAttribute('href', '/downloads/AIBJ-WPS-Image-Helper.zip')
    await expect(dialog.getByRole('link', { name: '打开旧版助手管理', exact: true })).toHaveAttribute('href', 'http://127.0.0.1:8794')
    await expect(dialog).toContainText('先退出旧版助手')
    await expect(dialog.getByRole('button', { name: '确认网站', exact: true })).toHaveCount(0)
    expect(calls).toEqual(['/health'])
    expect(f.writes).toHaveLength(0)
    expect((await dialog.boundingBox())!.width).toBeLessThanOrEqual(361)
    if (!cached) await dialog.screenshot({ path: info.outputPath('wps-update-required.png') })
    options.version = '1.1.0'
    await dialog.getByRole('button', { name: '更新完成，检查连接', exact: true }).click()
    const connected = page.getByRole('dialog', { name: '图片助手', exact: true })
    await expect(connected).toContainText('已连接，可直接粘贴WPS原图。')
    await expect(connected.getByRole('link', { name: '下载更新', exact: true })).toHaveCount(0)
    await connected.getByRole('button', { name: '完成', exact: true }).click()
    await expect(target).toBeFocused()
    await paste(page)
    await expect(target.locator('.production-attachment-draft [role=listitem]')).toHaveCount(1)
    expect(f.writes).toHaveLength(0)
  })
}

test('changing target during helper response never writes pictures to either cell', async ({ page }) => {
  const f = await follower(page)
  let finish!: () => void
  const delayed = new Promise<void>(resolve => { finish = resolve })
  const calls = await helper(page, { delay: delayed })
  try {
    await cell(page, 'cadImages').click({ position: { x: 3, y: 3 } })
    await paste(page)
    await expect.poll(() => calls.includes('/images')).toBe(true)
    await cell(page, 'cadImages', 1).click({ position: { x: 3, y: 3 } })
    finish()
    await expect(page.getByText('读取期间目标选区或编辑方式已变化，请在当前目标重新粘贴。')).toBeVisible()
    await expect(page.locator('.production-attachment-draft')).toHaveCount(0)
    expect(f.writes).toHaveLength(0)
    await paste(page)
    await expect(cell(page, 'cadImages', 1).locator('.production-attachment-draft [role=listitem]')).toHaveCount(1)
    await expect(cell(page, 'cadImages', 0).locator('.production-attachment-draft')).toHaveCount(0)
  } finally { finish() }
})

test('settings owns helper management and does not probe local network before a user action', async ({ page }, info) => {
  await follower(page)
  const calls = await helper(page)
  await page.getByRole('link', { name: '操作设置', exact: true }).click()
  const section = page.getByRole('region', { name: '图片助手设置' })
  await expect(section).toBeVisible()
  expect(calls).toEqual([])
  await section.getByRole('button', { name: '管理', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '图片助手', exact: true })
  await dialog.locator('footer').getByRole('button', { name: '检查连接', exact: true }).click()
  await expect(dialog).toContainText('已连接，可直接粘贴WPS原图。')
  await dialog.screenshot({ path: info.outputPath('wps-compact-connected.png') })
  expect(calls).toEqual(['/health', '/session'])
  await dialog.locator('summary').click()
  await dialog.getByRole('button', { name: '撤销本站信任' }).click()
  await expect(dialog).toContainText('已撤销本站信任')
  expect(calls).toEqual(['/health', '/session', '/revoke'])
  await dialog.getByRole('button', { name: '稍后处理' }).click()
  await expect(dialog).toHaveCount(0)
})

test('an offline helper clears stale connected display and can recover without changing the selected cell', async ({ page }) => {
  await follower(page)
  await page.evaluate(() => sessionStorage.setItem('aibj-wps-original-images', 'a'.repeat(64)))
  await page.reload()
  await page.route('http://127.0.0.1:8794/**', route => route.abort('connectionrefused'))
  const target = cell(page, 'cadImages')
  await target.click({ position: { x: 3, y: 3 } })
  await paste(page)
  const dialog = page.getByRole('dialog', { name: '图片助手', exact: true })
  await expect(dialog).toContainText('图片助手未连接')
  await expect(dialog.getByText('已连接，可直接粘贴WPS原图。', { exact: true })).toHaveCount(0)
  await expect(dialog.locator('footer').getByRole('button', { name: '检查连接', exact: true })).toBeEnabled()
  await page.unroute('http://127.0.0.1:8794/**')
  await helper(page)
  await dialog.locator('footer').getByRole('button', { name: '检查连接', exact: true }).click()
  await expect(dialog).toContainText('已连接，可直接粘贴WPS原图。')
  await dialog.getByRole('button', { name: '完成', exact: true }).click()
  await expect(target).toHaveAttribute('data-production-paste-target', 'true')
  await paste(page)
  await expect(target.locator('.production-attachment-draft [role=listitem]')).toHaveCount(1)
})
