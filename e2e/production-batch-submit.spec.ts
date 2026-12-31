import { expect, test, type Page } from '@playwright/test'
import { collapseComments, edit, fixture } from './production-table-fixture'

async function clickBatchSubmit(page: Page) {
  await page.getByRole('button', { name: '提交', exact: true }).click()
  await page.getByRole('menuitem', { name: '按当前环节提交生产单', exact: true }).click()
}

async function setup(page: Page) {
  const f = await fixture(page)
  const posts: Array<{ id: string; body: Record<string, unknown> }> = []
  let failId = ''
  let delay = false
  let failRead = ''
  let changed = ''
  const records = f.records.slice(0, 3)
  records.forEach((record, index) => Object.assign(record, { actions: ['confirm_order'], orderQuantity: String(index ? 20 : 0) }))
  await page.route(/\/api\/production-workspace\/[^/?]+(?:\/actions)?$/, async route => {
    const id = new URL(route.request().url()).pathname.split('/')[3]
    const record = f.records.find(item => item.id === id)
    if (!record) return route.fallback()
    if (route.request().method() === 'GET') {
      if (failRead === id) return route.fulfill({ status: 503, json: { error: 'service_unavailable' } })
      return route.fulfill({ json: { ...record, ...(changed === id ? { actions: [] } : {}), payload: { needsCadConfirmation: false, needsMold: false }, finalConfirmationImages: [], sampleImages: [], moldImages: [] } })
    }
    const body = route.request().postDataJSON() as Record<string, unknown>
    posts.push({ id, body })
    if (delay) await new Promise(resolve => setTimeout(resolve, 150))
    if (failId === id) { failId = ''; return route.fulfill({ status: 503, json: { error: 'service_unavailable' } }) }
    Object.assign(record, { status: '待确认供应商', actions: ['confirm_supplier'] })
    return route.fulfill({ json: { ok: true } })
  })
  await page.reload()
  await collapseComments(page)
  const select = async (indices = [0, 1]) => {
    for (const index of indices) await page.getByRole('checkbox', { name: '选择生产单 ' + records[index].businessId, exact: true }).check()
  }
  const open = async () => {
    await clickBatchSubmit(page)
    const dialog = page.getByRole('dialog', { name: '按当前环节提交生产单', exact: true })
    await expect(dialog).toBeVisible()
    await expect(dialog.getByText('正在逐单核对资料…')).toHaveCount(0)
    return dialog
  }
  return { ...f, records, posts, select, open, fail: (id: string) => { failId = id }, slow: () => { delay = true }, failRead: (id: string) => { failRead = id }, change: (id: string) => { changed = id } }
}

test('batch preview requires selection, allows cancellation, keeps individual saved values and blocks duplicate clicks', async ({ page }, info) => {
  const f = await setup(page)
  await page.getByRole('button', { name: '提交', exact: true }).click()
  await expect(page.getByRole('menuitem', { name: '按当前环节提交生产单', exact: true })).toBeDisabled()
  await page.keyboard.press('Escape')
  await f.select()
  let dialog = await f.open()
  await expect(dialog).toContainText('已勾选 2 条')
  await expect(page.getByRole('checkbox', { name: /^选择生产单 /, checked: true })).toHaveCount(2)
  expect(f.posts).toHaveLength(0)
  await page.screenshot({ path: info.outputPath('batch-submit-preview.png') })
  await dialog.getByRole('button', { name: '关闭', exact: true }).click()
  expect(f.posts).toHaveLength(0)
  await expect(page.getByRole('checkbox', { name: /^选择生产单 /, checked: true })).toHaveCount(2)
  dialog = await f.open()
  f.slow()
  await dialog.getByRole('button', { name: '确认按当前环节提交生产单', exact: true }).evaluate(node => { (node as HTMLButtonElement).click(); (node as HTMLButtonElement).click() })
  await expect(dialog).toContainText('已成功 2 条')
  expect(f.posts.map(item => item.body.orderQuantity)).toEqual([0, 20])
  expect(f.posts.every(item => item.body.action === 'confirm_order' && item.body.needsMold === false)).toBe(true)
  await expect(dialog.getByRole('button', { name: '重试未成功项' })).toBeDisabled()
})

test('生产单操作列显示本行环节的文字按钮，办理对象不随勾选改变', async ({ page }, info) => {
  const f = await setup(page)
  Object.assign(f.records[1], { status: '待确认CAD', actions: ['confirm_cad'] })
  Object.assign(f.records[2], { status: '待确认CAD', actions: [] })
  await page.reload()

  const operationCell = (index: number) => page.getByRole('row').filter({
    has: page.getByRole('checkbox', { name: '选择生产单 ' + f.records[index].businessId, exact: true }),
  }).locator('[data-production-actions]')
  for (const [index, label] of ['指派跟单', '确认CAD图'].entries()) {
    const buttons = operationCell(index).getByRole('button')
    await expect(buttons).toHaveCount(2)
    await expect(buttons.first()).toHaveText(label)
    await expect(buttons.last()).toHaveAccessibleName('单据关系与历史 ' + f.records[index].businessId)
  }
  await expect(operationCell(2).getByRole('button')).toHaveCount(1)

  await f.select([0])
  if (info.project.name === 'narrow-desktop') {
    await page.getByRole('button', { name: '提交', exact: true }).click()
    await expect(page.getByRole('menuitem', { name: '按当前环节提交生产单', exact: true })).toBeEnabled()
    await page.screenshot({ path: info.outputPath('production-operations-900.png') })
    await page.keyboard.press('Escape')
  }
  await operationCell(1).getByRole('button', { name: '确认CAD图', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '列表办理：确认CAD图', exact: true })
  await expect(dialog).toContainText(f.records[1].businessId)
  await dialog.getByRole('button', { name: '关闭办理弹窗' }).click()
  await expect(page.getByRole('checkbox', { name: '选择生产单 ' + f.records[0].businessId, exact: true })).toBeChecked()
  expect(f.posts).toEqual([])
})

test('partial failure retries only failed rows and refresh failure does not replay successful writes', async ({ page }) => {
  const f = await setup(page)
  f.fail(f.records[1].id)
  await f.select()
  const dialog = await f.open()
  f.failRefresh()
  await dialog.getByRole('button', { name: '确认按当前环节提交生产单' }).click()
  await expect(dialog).toContainText('已成功 1 条')
  await dialog.getByRole('button', { name: '重试未成功项' }).click()
  await expect(dialog).toContainText('已成功 2 条')
  expect(f.posts.map(item => item.id)).toEqual([f.records[0].id, f.records[1].id, f.records[1].id])
})

test('latest permissions and missing saved data block only affected records', async ({ page }) => {
  const f = await setup(page)
  f.records[1].handler = null
  await f.select()
  const dialog = await f.open()
  f.change(f.records[0].id)
  await dialog.getByRole('button', { name: '确认按当前环节提交生产单' }).click()
  await expect(dialog).toContainText('已成功 0 条')
  await expect(dialog).toContainText('权限已变化')
  await expect(dialog).toContainText('请选择跟单员')
  expect(f.posts).toHaveLength(0)
})

test('read failures can retry without writing and escape returns focus', async ({ page }) => {
  const f = await setup(page)
  f.failRead(f.records[1].id)
  await f.select()
  const dialog = await f.open()
  await expect(dialog.getByRole('alert')).toBeVisible()
  f.failRead('')
  await dialog.getByRole('button', { name: '重试读取' }).click()
  await expect(dialog.getByRole('alert')).toHaveCount(0)
  expect(f.posts).toHaveLength(0)
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(page.getByRole('button', { name: '提交', exact: true })).toBeFocused()
  await expect(page.getByRole('checkbox', { name: /^选择生产单 /, checked: true })).toHaveCount(2)
})

test('draft save guard retains the original selected batch across toolbar dismissal', async ({ page }) => {
  const f = await setup(page)
  const input = await edit(page, 'mabangOrder')
  await input.fill('草稿单号')
  await input.press('Tab')
  await f.select()
  await clickBatchSubmit(page)
  const guard = page.getByRole('dialog', { name: '办理前保存业务数据', exact: true })
  await expect(guard).toBeVisible()
  expect(f.posts).toHaveLength(0)
  await guard.getByRole('button', { name: '保存后继续办理' }).click()
  await expect(page.getByRole('dialog', { name: '按当前环节提交生产单' })).toContainText('已勾选 2 条')
})

test('selection from multiple pages submits every selected record', async ({ page }) => {
  const f = await setup(page)
  await page.route(/\/api\/production-workspace\?/, async route => {
    const params = new URL(route.request().url()).searchParams
    return route.fulfill({ json: { page: Number(params.get('page') || '1'), pageSize: 10, total: 11,
      permissions: f.permissions, summary: { all: 11, assign: 11 }, records: [f.records[params.get('page') === '2' ? 2 : 0]] } })
  })
  await page.reload()
  await f.select([0])
  await page.getByRole('button', { name: '下一页', exact: true }).click()
  await f.select([2])
  const dialog = await f.open()
  await expect(dialog).toContainText('已勾选 2 条')
  await dialog.getByRole('button', { name: '确认按当前环节提交生产单' }).click()
  await expect(dialog).toContainText('已成功 2 条')
  expect(f.posts.map(item => item.id)).toEqual([f.records[0].id, f.records[2].id])
})

test('mixed stages require explicit decisions and keep per-row results', async ({ page }) => {
  const f = await setup(page)
  Object.assign(f.records[0], { status: '待确认CAD', actions: ['confirm_cad'] })
  Object.assign(f.records[1], { status: '待确认样品', orderType: '样品', actions: ['confirm_sample'] })
  await page.reload()
  await f.select()
  const dialog = await f.open()
  await expect(dialog.locator('footer').getByRole('button', { name: '补充并提交', exact: true })).toBeVisible()
  expect(f.posts).toHaveLength(0)
  await dialog.getByLabel('确认结果 ' + f.records[0].businessId, { exact: true }).selectOption('重画')
  await dialog.getByLabel('原因 ' + f.records[0].businessId, { exact: true }).fill('尺寸需调整')
  await dialog.getByLabel('确认结果 ' + f.records[1].businessId, { exact: true }).selectOption('确认做大货')
  await dialog.getByLabel('大货数量 ' + f.records[1].businessId, { exact: true }).fill('50')
  const order = dialog.getByRole('region', { name: '生产单 ' + f.records[1].businessId })
  await order.getByRole('radiogroup', { name: '需要确认版种', exact: true }).getByRole('radio', { name: '不需要', exact: true }).click()
  expect(f.posts).toHaveLength(0)
  await order.getByRole('radiogroup', { name: '是否需要提供产品影像', exact: true }).getByRole('radio', { name: '需要', exact: true }).click()
  await dialog.getByRole('button', { name: '确认按当前环节提交生产单' }).click()
  await expect(dialog).toContainText('已成功 2 条')
  expect(f.posts.map(item => item.body)).toEqual([{ action: 'confirm_cad', cadResult: '重画', reason: '尺寸需调整' }, { action: 'confirm_sample', sampleResult: '确认做大货', orderQuantity: 50, needsMold: false, needsProductImages: true }])
})

async function supplierFlow(page: Page) {
  const f = await setup(page)
  const record = f.records[0]
  const image = { fileToken: 'final-photo', name: '确认图片.svg', contentType: 'image/svg+xml', url: '/batch-confirm.svg' }
  let images = [image]
  let failAction = false
  let failSave = false
  const saves: Record<string, unknown>[] = []
  const payload: Record<string, unknown> = { needsCadConfirmation: false, needsMold: false, skipLaborConfirmation: false }
  Object.assign(record, { status: '待确认供应商', actions: ['confirm_supplier'], followerSku: '', followerRequirements: '' })
  await page.route('**/batch-confirm.svg', route => route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480"><rect width="640" height="480" fill="#e1f1eb"/><circle cx="320" cy="240" r="120" fill="none" stroke="#087f68" stroke-width="24"/></svg>' }))
  await page.route(new RegExp('/api/production-workspace/' + record.id + '(/actions)?$'), async route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { ...record, payload, finalConfirmationImages: images } })
    if (route.request().method() === 'PATCH') {
      const raw = route.request().postData() || ''
      const saved = JSON.parse(raw.match(/name="payload"\r\n\r\n([^\r]+)/)?.[1] || '{}') as Record<string, unknown>
      saves.push(saved)
      if (failSave) { failSave = false; return route.fulfill({ status: 503, json: { error: 'service_unavailable' } }) }
      Object.assign(record, saved)
      Object.assign(payload, saved)
      if (raw.includes('name="finalConfirmationImages"')) images = [image]
      return route.fulfill({ json: { ok: true } })
    }
    const body = route.request().postDataJSON() as Record<string, unknown>
    f.posts.push({ id: record.id, body })
    if (failAction) { failAction = false; return route.fulfill({ status: 503, json: { error: 'service_unavailable' } }) }
    Object.assign(record, { status: '工费确认中', actions: [] })
    return route.fulfill({ json: { ok: true } })
  })
  await page.reload()
  return { ...f, saves, noImage: () => { images = [] }, failAction: () => { failAction = true }, failSave: () => { failSave = true } }
}

async function fillSupplier(page: Page) {
  const form = page.getByRole('dialog', { name: '列表办理：确认供应商', exact: true })
  await form.getByRole('textbox', { name: '跟单 SKU', exact: true }).fill('FOLLOW-NEW')
  await form.getByRole('textbox', { name: '跟单生产要求', exact: true }).fill('按本次确认资料生产')
  await form.getByRole('combobox', { name: '供应商', exact: true }).fill('测试')
  await form.getByRole('option', { name: '测试供应商', exact: true }).click()
  await form.getByRole('button', { name: '报价员', exact: true }).click()
  const option = page.getByRole('option', { name: /新报价员$/ })
  await expect(option).toBeVisible()
  const hit = await option.evaluate(element => { const box = element.getBoundingClientRect(); return element.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)) })
  expect(hit).toBe(true)
  await option.click()
  return form
}

test('supplementing saves fields and uploads, keeps failed action retryable and returns confirmed success to the batch', async ({ page }, info) => {
  const f = await supplierFlow(page)
  f.noImage()
  await f.select()
  const batch = await f.open()
  await batch.getByRole('region', { name: '生产单 ' + f.records[0].businessId }).getByRole('button', { name: '补充并提交', exact: true }).click()
  const form = await fillSupplier(page)
  await form.locator('input[type=file]').setInputFiles({ name: '确认.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j7oUAAAAASUVORK5CYII=', 'base64') })
  f.failSave()
  await form.getByRole('button', { name: '确认并继续', exact: true }).click()
  await expect(form.getByRole('alert')).toBeVisible()
  expect(f.posts).toHaveLength(0)
  await expect(form.getByRole('textbox', { name: '跟单 SKU', exact: true })).toHaveValue('FOLLOW-NEW')
  f.failAction()
  await form.getByRole('button', { name: '确认并继续', exact: true }).click()
  await expect(form.getByRole('alert')).toContainText('资料已保存')
  await form.getByRole('button', { name: '确认并继续', exact: true }).click()
  await expect(batch).toContainText('已成功 1 条')
  await expect(batch.getByRole('region', { name: '生产单 ' + f.records[0].businessId })).toContainText('提交成功')
  expect(f.saves).toHaveLength(2)
  expect(f.posts).toHaveLength(2)
  expect(f.saves[1]).toEqual({ followerSku: 'FOLLOW-NEW', followerRequirements: '按本次确认资料生产' })
  await page.screenshot({ path: info.outputPath('batch-supplement-success.png') })
  await batch.getByRole('button', { name: '重试未成功项', exact: true }).click()
  await expect(batch).toContainText('已成功 2 条')
  expect(f.posts.filter(item => item.id === f.records[0].id)).toHaveLength(2)
})

test('batch thumbnails, hover and full preview stay above the modal and escape closes only the top layer', async ({ page }, info) => {
  const f = await supplierFlow(page)
  await f.select()
  const batch = await f.open()
  const thumbnail = batch.getByRole('button', { name: '放大查看 确认图片.svg', exact: true })
  const box = await thumbnail.boundingBox()
  expect(box!.width).toBeLessThanOrEqual(112)
  expect(box!.height).toBeLessThanOrEqual(80)
  await thumbnail.hover()
  const hover = page.locator('[data-image-hover-preview]')
  await expect(hover).toBeVisible()
  await expect(hover).toHaveCSS('z-index', '110')
  await page.screenshot({ path: info.outputPath('batch-hover-layer.png') })
  await thumbnail.click()
  const viewer = page.getByRole('dialog', { name: '确认图片.svg', exact: true })
  await expect(viewer).toBeVisible()
  const close = viewer.getByRole('button', { name: '关闭图片预览', exact: true })
  expect(await close.evaluate(element => { const b = element.getBoundingClientRect(); return element.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)) })).toBe(true)
  await page.keyboard.press('Escape')
  await expect(viewer).toHaveCount(0)
  await expect(batch).toBeVisible()
  await batch.getByRole('region', { name: '生产单 ' + f.records[0].businessId }).getByRole('button', { name: '补充并提交', exact: true }).click()
  const form = page.getByRole('dialog', { name: '列表办理：确认供应商', exact: true })
  await form.getByRole('button', { name: '放大查看 确认图片.svg', exact: true }).click()
  await expect(viewer).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(viewer).toHaveCount(0)
  await expect(form).toBeVisible()
  await page.screenshot({ path: info.outputPath('batch-supplement-form.png') })
})

test('all incomplete records open the first form from the primary action and remain usable in a small window', async ({ page }, info) => {
  const f = await supplierFlow(page)
  await page.setViewportSize({ width: 420, height: 680 })
  await f.select([0])
  const batch = await f.open()
  const primary = batch.locator('footer').getByRole('button', { name: '补充并提交', exact: true })
  await expect(primary).toBeEnabled()
  const b = await batch.boundingBox()
  expect(b!.width).toBeLessThanOrEqual(420)
  await page.screenshot({ path: info.outputPath('batch-small-window.png') })
  await primary.click()
  const form = page.getByRole('dialog', { name: '列表办理：确认供应商', exact: true })
  await expect(form).toBeVisible()
  await form.getByRole('button', { name: '关闭办理弹窗' }).click()
  await expect(batch).toBeVisible()
  await expect(batch).toContainText('已勾选 1 条')
  expect(f.posts).toHaveLength(0)
})

test('an unconfirmed response cannot cause retry to advance the next stage', async ({ page }) => {
  const f = await setup(page)
  await f.select([0])
  const dialog = await f.open()
  await page.route('**/api/production-workspace/' + f.records[0].id + '/actions', async route => {
    f.posts.push({ id: f.records[0].id, body: route.request().postDataJSON() as Record<string, unknown> })
    Object.assign(f.records[0], { status: '待确认供应商', actions: ['confirm_supplier'] })
    return route.fulfill({ status: 503, json: { error: 'service_unavailable' } })
  })
  await dialog.getByRole('button', { name: '确认按当前环节提交生产单' }).click()
  await expect(dialog).toContainText('已成功 0 条')
  await dialog.getByRole('button', { name: '重试未成功项' }).click()
  await expect(dialog).toContainText('权限已变化')
  expect(f.posts).toHaveLength(1)
})

test('混选不同环节时，批量提交逐单显示指派跟单和确认供应商，取消不办理', async ({ page }) => {
  const batch = await setup(page)
  Object.assign(batch.records[1], { status: '待确认供应商', actions: ['confirm_supplier'], supplier: '测试供应商' })
  await batch.select()
  const dialog = await batch.open()
  await expect(dialog.getByRole('region', { name: '生产单 ' + batch.records[0].businessId })).toContainText('跟单员')
  await expect(dialog.getByRole('region', { name: '生产单 ' + batch.records[1].businessId })).toContainText('供应商：测试供应商')
  await dialog.getByRole('button', { name: '关闭', exact: true }).click()
  expect(batch.posts).toEqual([])
})

test('missing supplier data opens a form inside the batch flow and cancellation keeps the batch', async ({ page }) => {
  const f = await setup(page)
  Object.assign(f.records[0], { status: '待确认供应商', actions: ['confirm_supplier'], followerSku: '', followerRequirements: '' })
  await page.reload()
  await f.select()
  const dialog = await f.open()
  const row = dialog.getByRole('region', { name: '生产单 ' + f.records[0].businessId })
  await expect(row.getByRole('button', { name: '补充并提交', exact: true })).toBeVisible()
  await row.getByRole('button', { name: '补充并提交', exact: true }).click()
  const form = page.getByRole('dialog', { name: '列表办理：确认供应商', exact: true })
  await expect(form.getByRole('textbox', { name: '跟单 SKU', exact: true })).toBeVisible()
  await expect(dialog).toHaveCount(0)
  await form.getByRole('textbox', { name: '跟单 SKU', exact: true }).fill('待提交编码')
  await form.getByRole('button', { name: '关闭办理弹窗' }).click()
  await expect(dialog).toContainText('已勾选 2 条')
  expect(f.posts).toHaveLength(0)
})
