import { expect, test, type Page } from '@playwright/test'
import { cell, fixture, saveChanges } from './production-table-fixture'

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j7mQAAAAASUVORK5CYII='
const old = { fileToken: 'old-image', name: '旧图.png', url: 'data:image/png;base64,' + png, contentType: 'image/png' }
test.setTimeout(60_000)

test('image save never waits on the full detail read and an interrupted upload keeps the same mutation for retry', async ({ page }) => {
  const f = await fixture(page, 'order_follower', false, false, ['finalConfirmationImages'])
  const address = '**/api/production-workspace/' + f.records[0].id
  let detailReads = 0
  let failed = true
  const mutations: string[] = []
  const requestIds: string[] = []
  await page.route(address, async route => {
    if (route.request().method() === 'GET') { detailReads++; return route.fulfill({ status: 504, json: { error: 'detail_read_unavailable' } }) }
    if (route.request().method() !== 'PATCH') return route.fallback()
    const raw = route.request().postData() ?? ''
    const body = JSON.parse(raw.match(/name="payload"\r\n\r\n([^\r]+)/)![1]!)
    mutations.push(body.attachmentMutationId)
    requestIds.push(route.request().headers()['x-aibj-request-id'] ?? '')
    if (failed) return route.abort('timedout')
    return route.fulfill({ json: { ok: true } })
  })
  await cell(page, 'finalConfirmationImages').click({ position: { x: 3, y: 3 } })
  await paste(page, ['保留草稿.png'])
  await saveChanges(page)
  expect(detailReads).toBe(0)
  await expect(cell(page, 'finalConfirmationImages').locator('.production-attachment-draft')).toContainText('保留草稿.png')
  await expect(cell(page, 'finalConfirmationImages').getByRole('alert')).toContainText('请求 ID')
  const copy = page.getByRole('alert').filter({ has: page.getByRole('button', { name: '复制报错' }) })
  await expect(copy).toContainText(requestIds[0]!)
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: async (text: string) => { document.documentElement.dataset.copiedError = text },
    } })
  })
  await copy.getByRole('button', { name: '复制报错' }).click()
  await expect(copy.getByRole('status')).toHaveText('已复制')
  const copied = await page.locator('html').getAttribute('data-copied-error')
  expect(copied).toContain(requestIds[0])
  expect(copied).toContain('最终确认图片')
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => { throw new Error('permission denied') } } })
  })
  await copy.getByRole('button', { name: '复制报错' }).click()
  await expect(copy.getByRole('status')).toContainText('复制失败，请选中报错文字复制')
  await expect(cell(page, 'finalConfirmationImages').locator('.production-attachment-draft')).toContainText('保留草稿.png')
  failed = false
  await saveChanges(page)
  expect(mutations).toHaveLength(2)
  expect(new Set(mutations).size).toBe(1)
  expect(requestIds.every(id => /^[0-9a-f-]{36}$/.test(id))).toBe(true)
  expect(new Set(requestIds).size).toBe(2)
  await expect(cell(page, 'finalConfirmationImages').locator('.production-attachment-draft')).toHaveCount(0)
})

test('an actual image deadline retains the draft, reports uncertainty and never automatically repeats the upload', async ({ page }, info) => {
  const f = await fixture(page, 'order_follower', false, false, ['finalConfirmationImages'])
  await page.evaluate(() => {
    const original = window.setTimeout.bind(window)
    window.setTimeout = ((handler, timeout, ...args) => original(handler, timeout === 600_000 ? 200 : timeout, ...args)) as typeof window.setTimeout
  })
  let attempts = 0
  await page.route('**/api/production-workspace/' + f.records[0].id, async route => {
    if (route.request().method() !== 'PATCH') return route.fulfill({ status: 504, json: {} })
    attempts++
    await new Promise(resolve => setTimeout(resolve, 450))
    await route.fulfill({ json: { ok: true } }).catch(() => undefined)
  })
  await cell(page, 'finalConfirmationImages').click({ position: { x: 3, y: 3 } })
  await paste(page, ['超时保留.png'])
  await saveChanges(page)
  const target = cell(page, 'finalConfirmationImages')
  await expect(target.getByRole('alert')).toContainText('结果尚未确认')
  await expect(target.getByRole('alert')).toContainText('请求 ID')
  await expect(target.locator('.production-attachment-draft')).toContainText('超时保留.png')
  expect(attempts).toBe(1)
  await page.screenshot({ path: info.outputPath('image-save-timeout-keeps-draft.png') })
})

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

test('same-owner editable image cells explain missing clipboard images and allow direct retry and undo', async ({ page }, info) => {
  const fields = ['image', 'customerLogos', 'cadImages', 'finalConfirmationImages']
  const f = await fixture(page, 'design_dev', false, false, fields)
  Object.assign(f.records[0], {
    status: '待确认供应商', handler: { unionId: 'sales', name: '设计本人' }, rowHeight: 180,
    sameOwnerAccess: { editSalesFields: true, editFollowerFields: true, actions: ['confirm_supplier'] },
    productImages: [old], customerLogos: [old], cadImages: [old], finalConfirmationImages: [old],
  })
  await page.reload()
  for (const field of fields) {
    await expect(page.locator('[data-operation-toast] section')).toHaveCount(0, { timeout: 8000 })
    const target = cell(page, field)
    await target.dblclick({ position: { x: 3, y: 3 } })
    await expect(target.locator('[data-production-image-editing]')).toBeVisible()
    await target.evaluate((node) => {
      const data = new DataTransfer()
      data.setData('text/plain', 'CAD图片.png')
      node.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }))
    })
    const report = page.getByLabel('粘贴处理结果', { exact: true })
    await expect(report).toContainText('写入草稿 0 个 · 跳过 1 个')
    await report.getByText('查看跳过明细（1）', { exact: true }).click()
    await expect(report).toContainText('本次剪贴板没有可读取的图片或附件')
    await expect(report).not.toContainText('只读')
    await expect(target).toHaveAttribute('data-production-active-cell', 'true')
    await expect(page.locator('[data-operation-toast] section')).toHaveCount(0, { timeout: 8000 })
    if (field === 'cadImages') await page.screenshot({ path: info.outputPath('editable-cad-missing-image.png') })
    await paste(page, ['重新复制.png'])
    await expect(target.locator('.production-attachment-draft')).toContainText('重新复制.png')
    await page.keyboard.press('Control+z')
    await expect(target.locator('.production-attachment-draft')).toHaveCount(0)
  }
  expect(f.writes).toHaveLength(0)
})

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

for (const names of [[], ['image.png']]) {
  test(`unmatched Office images preserve selection for direct paste retry without Excel reading (${names.length} bitmap)`, async ({ page }) => {
    const f = await fixture(page, 'order_follower', false, false, ['finalConfirmationImages'])
    for (const row of f.records.slice(0, 2)) Object.assign(row, { finalConfirmationImages: [old], rowHeight: 180 })
    await page.reload()
    await expect(page.getByRole('button', { name: '从原Excel读取图片', exact: true })).toHaveCount(0)
    await expect(page.getByText('先选中目标图片格；剪贴板未提供图片时', { exact: false })).toHaveCount(0)
    await cell(page, 'finalConfirmationImages').click({ position: { x: 3, y: 3 } })
    await paste(page, names, '<table><tr><td><img src="file:///C:/Temp/clip/image001.png"></td></tr><tr><td><img src="file:///C:/Temp/clip/image002.png"></td></tr></table>')
    const report = page.getByLabel('粘贴处理结果', { exact: true })
    await expect(report).toContainText('写入草稿 0 个 · 跳过 2 个')
    await report.getByText('查看跳过明细（2）', { exact: true }).click()
    await expect(report).not.toContainText('Excel')
    await expect(report).toContainText('请单独复制图片后粘贴')
    await expect(page.locator('[data-production-range-selected=true]')).toHaveCount(2)
    await expect(page.locator('.production-attachment-draft')).toHaveCount(0)
    await cell(page, 'finalConfirmationImages').click({ position: { x: 3, y: 3 } })
    await paste(page, ['重新复制的图片.png'])
    await expect(cell(page, 'finalConfirmationImages').locator('.production-attachment-draft')).toContainText('重新复制的图片.png')
    await expect(cell(page, 'finalConfirmationImages', 1).locator('.production-attachment-draft')).toHaveCount(0)
    await page.keyboard.press('Control+z')
    await expect(page.locator('.production-attachment-draft')).toHaveCount(0)
    await page.getByRole('textbox', { name: '搜索', exact: true }).click()
    await expect(page.locator('[data-production-range-selected=true]')).toHaveCount(0)
    expect(f.writes).toHaveLength(0)
  })
}
