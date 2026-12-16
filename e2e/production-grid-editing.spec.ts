import { expect, test, type Page } from '@playwright/test'
import { dismissProductionIntro } from './production-first-visit'
import { MATERIAL_OPTIONS, STYLE_OPTIONS } from '../shared/quote-product-options'
import { makePng } from '../shared/test-image-bytes'

async function openGrid(page: Page, copyRecord?: Record<string, unknown>) {
  await page.route('**/api/auth/me', (route) => route.fulfill({ json: { user: {
    unionId: 'grid-sales', name: '测试业务员', grayEnabled: true, roles: [{ code: 'sales', name: '业务员' }],
  } } }))
  await page.route('**/api/production-orders/handlers', (route) => route.fulfill({ json: { users: [{ unionId: 'on-grid-follower', name: '测试跟单员' }] } }))
  await page.route('**/api/production-workspace**', (route) => route.fulfill({ json: {
    view: 'all', page: 1, pageSize: 10, total: copyRecord ? 1 : 0, records: copyRecord ? [copyRecord] : [],
    permissions: { createManual: true, editSalesFields: true, editFollowerFields: false, actions: [] },
    summary: { all: 0, done: 0, void: 0 },
  } }))
  await page.route('**/api/production-workspace/public-columns', (route) => route.fulfill({ json: { columns: null } }))
  await page.route('**/api/production-workspace/personal-views', (route) => route.fulfill({ json: { views: [], maxViews: 20 } }))
  await page.goto('/production-orders')
  await expect(page.getByRole('link', { name: '生产管理', exact: true })).toBeVisible()
  await dismissProductionIntro(page)
  if (!copyRecord) await page.getByRole('button', { name: '新建生产单', exact: true }).click()
}

function gridControl(page: Page, label: string) {
  return page.getByRole('combobox', { name: label, exact: true })
}

async function chooseGridOption(page: Page, label: string, value: string) {
  await gridControl(page, label).click()
  await page.getByRole('option', { name: value, exact: true }).click()
}

async function expectGridValue(page: Page, label: string, value: string) {
  await expect(gridControl(page, label)).toHaveAttribute('data-value', value)
}

async function pasteText(page: Page, label: string, text: string, html = '') {
  await page.getByLabel(label, { exact: true }).evaluate((target, data) => {
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', data.text)
    if (data.html) clipboardData.setData('text/html', data.html)
    target.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
  }, { text, html })
}

test('workflow choices visibly distinguish not selected, yes, and no', async ({ page }) => {
  await openGrid(page)
  for (const label of ['第1行需确认CAD图', '第1行需产品影像']) {
    const control = gridControl(page, label)
    await expect(control).toHaveText('请选择')
    await chooseGridOption(page, label, '否')
    await expect(control).toHaveText('否')
    await chooseGridOption(page, label, '是')
    await expect(control).toHaveText('是')
    await chooseGridOption(page, label, '请选择')
    await expect(control).toHaveAttribute('data-value', '')
  }
})

async function dragDown(page: Page, from: number, to: number, label: string) {
  const source = page.getByLabel(`第${from}行${label}`, { exact: true })
  await source.focus()
  const handle = page.getByRole('button', { name: `向下填充第${from}行${label}`, exact: true })
  await handle.scrollIntoViewIfNeeded()
  const origin = await handle.boundingBox()
  const target = await page.getByLabel(`第${to}行${label}`, { exact: true }).boundingBox()
  await page.mouse.move(origin!.x + origin!.width / 2, origin!.y + origin!.height / 2)
  await page.mouse.down()
  await page.mouse.move(target!.x + target!.width / 2, target!.y + target!.height / 2, { steps: 12 })
  await page.mouse.up()
}

test('business SKU is optional while material and style remain required', async ({ page }, testInfo) => {
  await openGrid(page)
  const dialog = page.getByRole('dialog', { name: '新建生产单' })
  const material = gridControl(page, '第1行材质')
  const style = gridControl(page, '第1行款式')
  await expect(dialog.getByRole('columnheader', { name: '跟单员', exact: true })).toBeVisible()
  await gridControl(page, '第1行跟单员').click()
  await page.getByRole('option').filter({ hasText: '测试跟单员' }).click()
  await expectGridValue(page, '第1行跟单员', 'on-grid-follower')
  await expect(dialog.getByRole('columnheader', { name: '业务SKU', exact: true })).toBeVisible()
  await expectGridValue(page, '第1行材质', '')
  await expectGridValue(page, '第1行款式', '')
  await expect(dialog.getByRole('columnheader', { name: '款式 *', exact: true })).toHaveCSS('color', 'rgb(169, 74, 54)')
  await expect(dialog.getByRole('columnheader', { name: '材质 *', exact: true })).toHaveCSS('color', 'rgb(169, 74, 54)')
  let posts = 0
  await page.route('**/api/production-workspace', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    posts++
    return route.fulfill({ status: 201, json: { orderId: 'unexpected', status: 'created', syncStatus: 'synced' } })
  })
  await page.getByRole('button', { name: '提交生产单', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('请选择款式。')
  await expect(dialog.getByRole('alert')).toContainText('请选择材质。')
  expect(posts).toBe(0)
  await chooseGridOption(page, '第1行材质', 'S925')
  await chooseGridOption(page, '第1行款式', '戒指')
  await expect(material.locator('..')).toContainText('S925')
  await expect(style.locator('..')).toContainText('戒指')
  await expectGridValue(page, '第1行材质', 'S925')
  await expectGridValue(page, '第1行款式', '戒指')
  await material.click()
  await expect(page.getByRole('listbox', { name: '第1行材质', exact: true }).getByRole('option').filter({ hasNotText: /^请选择$/ })).toHaveCount(MATERIAL_OPTIONS.length)
  await expect.poll(async () => (await page.getByRole('listbox', { name: '第1行材质', exact: true }).boundingBox())?.width ?? 0).toBeGreaterThanOrEqual(200)
  await page.keyboard.press('Escape')
  await style.click()
  await expect(page.getByRole('listbox', { name: '第1行款式', exact: true }).getByRole('option').filter({ hasNotText: /^请选择$/ })).toHaveCount(STYLE_OPTIONS.length)
  await page.keyboard.press('Escape')
  await chooseGridOption(page, '第1行订单类型', '大货')
  await chooseGridOption(page, '第1行需确认CAD图', '是')
  await chooseGridOption(page, '第1行需要确认版种', '是')
  await chooseGridOption(page, '第1行紧急程度', '正常交期')
  await page.getByLabel('第1行下单数量', { exact: true }).fill('2')
  await page.getByLabel('第1行业务生产要求', { exact: true }).fill('按图制作')
  const imageBase64 = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 20
    canvas.getContext('2d')!.fillRect(0, 0, 20, 20)
    return canvas.toDataURL('image/png').split(',')[1]
  })
  await page.getByLabel('第1行添加产品图', { exact: true }).setInputFiles({ name: 'product.png', mimeType: 'image/png', buffer: Buffer.from(imageBase64, 'base64') })
  await page.getByLabel('生产单编辑表格', { exact: true }).evaluate((element) => { element.scrollLeft = 0 })
  await expectGridValue(page, '第1行材质', 'S925')
  await expectGridValue(page, '第1行款式', '戒指')
  await page.screenshot({ path: testInfo.outputPath('production-material-style.png'), fullPage: true })
  await gridControl(page, '第1行跟单员').scrollIntoViewIfNeeded()
  await page.screenshot({ path: testInfo.outputPath('production-grid-handler.png'), fullPage: true })
  let submitted: Record<string, unknown> | undefined
  await page.unroute('**/api/production-workspace')
  await page.route('**/api/production-workspace', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    const body = route.request().postDataBuffer()!.toString('utf8')
    const json = body.match(/name="payload"\r\n\r\n([^\r\n]+)/)?.[1]
    submitted = json ? JSON.parse(json) : undefined
    await route.fulfill({ status: 201, json: { orderId: 'po-material-style', status: 'created', syncStatus: 'synced' } })
  })
  await page.getByRole('button', { name: '提交生产单', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('请选择是否需要提供产品影像')
  expect(submitted).toBeUndefined()
  const productImages = gridControl(page, '第1行需产品影像')
  await expect(productImages).toBeFocused()
  await expect(productImages).toBeInViewport({ ratio: 1 })
  await expect(productImages).toHaveAttribute('aria-invalid', 'true')
  await productImages.press('Enter')
  await productImages.press('End')
  await productImages.press('Enter')
  await expect(productImages).toHaveAttribute('data-value', '否')
  await expect(productImages).not.toHaveAttribute('aria-invalid', 'true')
  await page.getByRole('button', { name: '提交生产单', exact: true }).click()
  await expect.poll(() => submitted?.material).toBe('S925')
  expect(submitted?.sku).toBe('')
  expect(submitted?.style).toBe('戒指')
  expect(submitted?.needsMold).toBe(true)
  expect(submitted?.needsProductImages).toBe(false)
  expect(submitted?.handlerId).toBe('on-grid-follower')
})

test('partial creation keeps unfinished data, links to the exact cell, and never resends the created row', async ({ page }, testInfo) => {
  await openGrid(page)
  const dialog = page.getByRole('dialog', { name: '新建生产单' })
  const posts: Array<{ payload: Record<string, unknown>; key: string }> = []
  await page.route('**/api/production-workspace', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    const body = route.request().postDataBuffer()!.toString('utf8')
    posts.push({ payload: JSON.parse(body.match(/name="payload"\r\n\r\n([^\r\n]+)/)![1]), key: route.request().headers()['idempotency-key'] })
    return route.fulfill(posts.length === 2
      ? { status: 400, json: { error: 'production_order_needs_product_images_required', field: 'needsProductImages', requestId: 'grid-validation-test' } }
      : { status: 201, json: { orderId: `grid-created-${posts.length}` } })
  })
  await pasteText(page, '第1行 业务SKU', '业务SKU\t订单类型\t需要确认CAD图\t是否需要提供产品影像\t需要确认版种\t紧急程度\t下单数量\t款式\t材质\t生产要求\nGRID-1\t样品\t否\t否\t\t正常交期\t0\t戒指\tS925\t一行已填\nGRID-2\t大货\t否\t\t否\t正常交期\t2\t戒指\t\t二行保留')
  const file = { name: 'product.png', mimeType: 'image/png', buffer: makePng(32, 32) }
  await dialog.getByLabel('第1行添加产品图', { exact: true }).setInputFiles(file)
  const submit = dialog.getByRole('button', { name: '提交生产单', exact: true })
  await submit.click()
  const report = dialog.getByRole('alert')
  const imageChoice = gridControl(page, '第2行需产品影像')
  await expect(report).toContainText('已创建 1 行，不会重复提交。')
  await expect(report).toContainText('第 2 行（未提交）')
  await expect(report).toContainText('请选择材质。')
  await expect(report).toContainText('请选择是否需要提供产品影像。')
  expect(posts.map(({ payload }) => payload.sku)).toEqual(['GRID-1'])
  expect(posts[0].payload.orderQuantity).toBe('0')
  await report.getByRole('button', { name: '请选择是否需要提供产品影像。', exact: true }).click()
  await expect(imageChoice).toBeFocused()
  await expect(imageChoice).toBeInViewport({ ratio: 1 })
  await page.screenshot({ path: testInfo.outputPath('production-grid-validation.png') })
  await chooseGridOption(page, '第2行需产品影像', '是')
  await chooseGridOption(page, '第2行材质', 'S925')
  await report.getByRole('button', { name: '请在「产品图」上传图片。' }).click()
  const upload = dialog.getByRole('button', { name: '第2行上传产品图' })
  await expect(upload).toBeFocused()
  const chooser = page.waitForEvent('filechooser')
  await upload.press('Enter')
  await (await chooser).setFiles(file)
  await expect(report).toHaveCount(0)
  await submit.click()
  await expect(report).toContainText('请求 ID：grid-validation-test')
  await expect(imageChoice).toBeFocused()
  await expect(imageChoice).toHaveAttribute('aria-invalid', 'true')
  await expect(dialog.getByLabel('第2行业务生产要求', { exact: true })).toHaveValue('二行保留')
  await chooseGridOption(page, '第2行需产品影像', '否')
  await submit.click()
  await expect(dialog).toHaveCount(0)
  expect(posts.map(({ payload }) => payload.sku)).toEqual(['GRID-1', 'GRID-2', 'GRID-2'])
  expect(posts[2].payload.needsProductImages).toBe(false)
  expect(posts[2].key).toBe(posts[1].key)
})

test('numeric grid fields accept non-negative numbers only', async ({ page }) => {
  await openGrid(page)
  const quantity = page.getByLabel('第1行下单数量', { exact: true })
  const expected = page.getByLabel('第1行预计大货数量', { exact: true })
  const salePrice = page.getByLabel('第1行售价', { exact: true })
  for (const input of [quantity, expected, salePrice]) {
    await expect(input).toHaveAttribute('type', 'number')
    await expect(input).toHaveAttribute('min', '0')
    await expect(input).toHaveAttribute('step', 'any')
  }
  await quantity.fill('2.5')
  await expect(quantity).toHaveValue('2.5')
  await quantity.fill('-1')
  await expect(quantity).toHaveValue('2.5')
})

test('Enter moves down and Tab moves right through grid cells', async ({ page }) => {
  await openGrid(page)
  await page.getByRole('button', { name: '添加', exact: true }).click()
  const firstSku = page.getByLabel('第1行 业务SKU', { exact: true })
  const secondSku = page.getByLabel('第2行 业务SKU', { exact: true })
  await firstSku.fill('ROW-1')
  await firstSku.press('Enter')
  await expect(secondSku).toBeFocused()
  await secondSku.press('Tab')
  await expect(page.getByLabel('第2行业务生产要求', { exact: true })).toBeFocused()
})

test('adds a specified number of rows and validates limits without changing existing drafts', async ({ page }, testInfo) => {
  await openGrid(page)
  const count = page.getByRole('spinbutton', { name: '添加行数', exact: true })
  const add = page.getByRole('button', { name: '添加', exact: true })
  const tableRows = page.getByLabel('生产单编辑表格').locator('tbody tr')
  await expect(count).toHaveValue('1')
  await page.getByLabel('第1行 业务SKU', { exact: true }).fill('KEEP-DRAFT')
  await count.fill('3')
  await add.click()
  await expect(tableRows).toHaveCount(4)
  await expect(page.getByLabel('第1行 业务SKU', { exact: true })).toHaveValue('KEEP-DRAFT')
  await page.getByLabel('第4行 业务SKU', { exact: true }).fill('NEW-ROW')
  await expect(page.getByLabel('第2行 业务SKU', { exact: true })).toHaveValue('')
  await page.screenshot({ path: testInfo.outputPath('production-grid-row-count.png'), fullPage: true })
  for (const invalid of ['', '0', '-1', '1.5']) {
    await count.fill(invalid)
    await add.click()
    await expect(page.getByRole('alert')).toContainText('请输入大于 0 的整数行数')
    await expect(tableRows).toHaveCount(4)
  }
  await expect(count).toHaveAttribute('max', '96')
  await count.fill('97')
  await expect(count).toHaveValue('96')
  await count.press('Enter')
  await expect(tableRows).toHaveCount(100)
  await expect(count).toBeDisabled()
  await expect(add).toBeDisabled()
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(page.getByLabel('第1行 业务SKU', { exact: true })).toHaveValue('KEEP-DRAFT')
  await expect(page.getByLabel('第4行 业务SKU', { exact: true })).toHaveValue('NEW-ROW')
  await page.getByRole('button', { name: '删除第1行', exact: true }).click()
  await expect(tableRows).toHaveCount(99)
  await expect(count).toBeEnabled()
  await expect(add).toBeEnabled()
  await count.fill('1')
  await add.click()
  await expect(tableRows).toHaveCount(100)
})

test('switches all row heights from the toolbar and retains drafts and attachments', async ({ page }, testInfo) => {
  if (testInfo.project.name === 'desktop') await page.setViewportSize({ width: 1697, height: 956 })
  await openGrid(page)
  const controls = page.getByRole('group', { name: '行高', exact: true })
  await expect(controls).toBeInViewport()
  const low = controls.getByRole('button', { name: '低', exact: true })
  const medium = controls.getByRole('button', { name: '中', exact: true })
  const high = controls.getByRole('button', { name: '高', exact: true })
  await expect(low).toHaveAttribute('aria-pressed', 'true')
  await pasteText(page, '第1行 业务SKU', 'HEIGHT-1\nHEIGHT-2')
  const grid = page.getByLabel('生产单编辑表格', { exact: true })
  const heights = () => grid.locator('tbody tr').evaluateAll((rows) => rows.map((row) => row.getBoundingClientRect().height))
  const requirements = page.getByLabel('第1行业务生产要求', { exact: true })
  const text = '第一行生产要求\n第二行客户 LOGO\n第三行按图制作\n第四行完成后核对'
  await requirements.fill(text)
  await page.getByLabel('第1行添加DXF', { exact: true }).setInputFiles({ name: '客户LOGO.dxf', mimeType: 'application/dxf', buffer: Buffer.from('0\nEOF') })
  await medium.click()
  await expect(medium).toHaveAttribute('aria-pressed', 'true')
  await expect(low).toHaveAttribute('aria-pressed', 'false')
  await expect.poll(heights).toEqual([81, 81])
  await requirements.focus()
  await expect.poll(heights).toEqual([81, 81])
  await high.click()
  await expect(high).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(heights).toEqual([121, 121])
  await expect.poll(() => requirements.evaluate((element) => element.getBoundingClientRect().height)).toBe(120)
  expect(await requirements.evaluate((element) => element.scrollHeight <= element.clientHeight)).toBe(true)
  await page.getByRole('button', { name: '添加', exact: true }).click()
  await expect.poll(heights).toEqual([121, 121, 121])
  await page.getByLabel('自定义行高', { exact: true }).fill('160')
  await expect.poll(heights).toEqual([160, 160, 160])
  await expect(page.getByRole('button', { name: '调整第1行行高', exact: true })).toHaveCount(0)
  await high.click()
  await expect.poll(heights).toEqual([121, 121, 121])
  await requirements.focus()
  await high.focus()
  await expect.poll(heights).toEqual([121, 121, 121])
  await page.screenshot({ path: testInfo.outputPath('production-grid-row-height-presets.png'), fullPage: true })
  await low.click()
  await expect.poll(heights).toEqual([41, 41, 41])
  await expect(requirements).toHaveValue(text)
  await expect(page.getByLabel('第1行 业务SKU', { exact: true })).toHaveValue('HEIGHT-1')
  await expect(page.getByLabel('第2行 业务SKU', { exact: true })).toHaveValue('HEIGHT-2')
  await expect(page.getByLabel('第1行DXF图纸附件单元格', { exact: true })).toContainText('客户LOGO.dxf')
})

test('custom row height applies to every row and presets remain available', async ({ page }, testInfo) => {
  await openGrid(page)
  await expect(page.getByLabel('自定义行高')).toHaveAttribute('max', '200')
  await pasteText(page, '第1行 业务SKU', 'HEIGHT-1\nHEIGHT-2')
  const grid = page.getByLabel('生产单编辑表格', { exact: true })
  const first = grid.locator('tbody tr').nth(0)
  const second = grid.locator('tbody tr').nth(1)
  const height = (row: typeof first) => row.evaluate((element) => element.getBoundingClientRect().height)
  const requirements = page.getByLabel('第1行业务生产要求', { exact: true })
  const text = '第一行生产要求\n第二行客户 LOGO\n第三行按图制作\n第四行完成后核对'
  await requirements.fill(text)
  await expect.poll(() => height(first)).toBe(41)
  const customRowHeight = page.getByLabel('自定义行高', { exact: true })
  await customRowHeight.click()
  await page.keyboard.press('Control+A')
  await page.keyboard.type('180')
  await expect(customRowHeight).toHaveValue('180')
  await expect.poll(() => height(first)).toBe(180)
  await expect.poll(() => height(second)).toBe(180)
  await expect(page.getByRole('button', { name: '调整第1行行高', exact: true })).toHaveCount(0)
  await expect(requirements).toHaveValue(text)
  await expect.poll(() => requirements.evaluate((element) => element.getBoundingClientRect().height)).toBe(179)
  await expect.poll(() => page.getByLabel('第1行 业务SKU', { exact: true }).evaluate((element) => element.getBoundingClientRect().height)).toBe(179)
  await page.screenshot({ path: testInfo.outputPath('production-grid-custom-row-height.png'), fullPage: true })
  await page.getByRole('button', { name: '低', exact: true }).click()
  await expect.poll(() => height(first)).toBe(41)
  await expect.poll(() => height(second)).toBe(41)
})
test('urgency tags use red for urgent and green for normal delivery', async ({ page }, testInfo) => {
  await openGrid(page)
  await page.getByRole('button', { name: '添加', exact: true }).click()
  await chooseGridOption(page, '第1行紧急程度', '紧急')
  await chooseGridOption(page, '第2行紧急程度', '正常交期')
  const grid = page.getByLabel('生产单编辑表格', { exact: true })
  const urgent = grid.locator('[data-select-option="紧急"]')
  const normal = grid.locator('[data-select-option="正常交期"]')
  await expect(urgent).toHaveCSS('background-color', 'rgb(253, 226, 226)')
  await expect(urgent).toHaveCSS('color', 'rgb(192, 42, 38)')
  await expect(normal).toHaveCSS('background-color', 'rgb(217, 245, 214)')
  await expect(normal).toHaveCSS('color', 'rgb(35, 123, 24)')
  await chooseGridOption(page, '第1行紧急程度', '正常交期')
  await expect(grid.locator('[data-grid-row="0"] [data-select-option="正常交期"]')).toHaveCSS('background-color', 'rgb(217, 245, 214)')
  await chooseGridOption(page, '第1行紧急程度', '紧急')
  await page.screenshot({ path: testInfo.outputPath('production-urgency-colors.png'), fullPage: true })
})

test('order type retains the full selected value', async ({ page }) => {
  await openGrid(page)
  const choice = gridControl(page, '第1行订单类型')
  await chooseGridOption(page, '第1行订单类型', '样品')
  await expect(choice).toHaveAttribute('data-value', '样品')
  await chooseGridOption(page, '第1行订单类型', '大货')
  await expect(choice).toHaveAttribute('data-value', '大货')
})

test('starts with the default field order before custom ordering', async ({ page }) => {
  await openGrid(page)
  await expect(page.getByRole('button', { name: '字段顺序', exact: true })).toBeVisible()
  const grid = page.getByLabel('生产单编辑表格', { exact: true })
  await expect(grid.getByRole('columnheader').nth(2)).toContainText('业务生产要求')
  await expect(grid.getByRole('columnheader').nth(3)).toContainText('马帮订单')
  await expect(grid.getByRole('columnheader').nth(4)).toContainText('报价明细')
  await expect(grid.getByRole('columnheader').nth(5)).toContainText('产品图')
  await pasteText(page, '第1行订单类型', '样品\t紧急\t\t否')
  await expectGridValue(page, '第1行紧急程度', '紧急')
  await expectGridValue(page, '第1行订单类型', '样品')
})

test('pastes quantities from rich clipboard cells even when Excel includes an image', async ({ page }, testInfo) => {
  await openGrid(page)
  await page.getByLabel('第1行 业务SKU', { exact: true }).fill('KEEP-SKU')
  const pasteMixed = async (label: string, text: string, html = '') => {
    await page.getByLabel(label, { exact: true }).evaluate((target, data) => {
      const clipboardData = new DataTransfer()
      clipboardData.setData('text/plain', data.text)
      if (data.html) clipboardData.setData('text/html', data.html)
      clipboardData.items.add(new File(['clipboard-image'], 'image.png', { type: 'image/png' }))
      target.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
    }, { text, html })
  }
  await pasteMixed('第1行下单数量', '2\n3\n4', '<table><tr><td>2</td></tr><tr><td>3</td></tr><tr><td>4</td></tr></table>')
  for (const [index, quantity] of ['2', '3', '4'].entries()) {
    await expect(page.getByLabel(`第${index + 1}行下单数量`, { exact: true })).toHaveValue(quantity)
  }
  await page.getByLabel('第1行下单数量', { exact: true }).focus()
  await page.screenshot({ path: testInfo.outputPath('production-grid-quantities-pasted.png'), fullPage: true })
  await pasteMixed('第2行下单数量', '5\n6')
  await expect(page.getByLabel('第1行下单数量', { exact: true })).toHaveValue('2')
  await expect(page.getByLabel('第2行下单数量', { exact: true })).toHaveValue('5')
  await expect(page.getByLabel('第3行下单数量', { exact: true })).toHaveValue('6')
  await expect(page.getByLabel('第1行 业务SKU', { exact: true })).toHaveValue('KEEP-SKU')
  await expect(page.getByRole('alert')).toHaveCount(0)
  await pasteMixed('第1行产品图附件单元格', 'image.png')
  await expect(page.getByLabel('第1行产品图附件单元格', { exact: true }).locator('img[alt="image.png"]')).toBeVisible()
  for (const [name, type, message] of [
    ['photo.png', 'image/png', '请先选中产品图、LOGO图或 DXF 附件单元格'],
    ['orders.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', '请使用上方「导入 Excel」'],
  ]) {
    await page.getByLabel('第1行下单数量', { exact: true }).evaluate((target, file) => {
      const clipboardData = new DataTransfer()
      clipboardData.items.add(new File(['file-only'], file.name, { type: file.type }))
      target.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
    }, { name, type })
    await expect(page.getByRole('alert')).toContainText(message)
    await expect(page.getByLabel('第1行下单数量', { exact: true })).toHaveValue('2')
    await expect(page.getByLabel('第1行 业务SKU', { exact: true })).toHaveValue('KEEP-SKU')
  }
})

test('keeps compact row identity visible while scrolling to individual attachment columns', async ({ page }, testInfo) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  if (testInfo.project.name === 'desktop') await page.setViewportSize({ width: 1697, height: 956 })
  await openGrid(page)
  const dialog = page.getByRole('dialog', { name: '新建生产单' })
  await expect(dialog.locator('footer')).toHaveText('取消提交生产单')
  await expect(dialog.getByRole('columnheader', { name: '业务SKU', exact: true })).not.toHaveCSS('color', 'rgb(169, 74, 54)')
  for (const label of ['订单类型', '需要确认CAD', '需要确认版种', '紧急程度', '下单数量', '款式', '材质', '业务生产要求', '产品图']) {
    await expect(dialog.getByRole('columnheader', { name: `${label} *`, exact: true })).toHaveCSS('color', 'rgb(169, 74, 54)')
  }
  for (const label of ['预计大货数量', 'LOGO图', 'DXF']) {
    await expect(dialog.getByRole('columnheader', { name: label, exact: true })).not.toHaveCSS('color', 'rgb(169, 74, 54)')
  }
  await pasteText(page, '第1行 业务SKU', 'SKU\t订单类型\t需要确认CAD\t需要确认版种\t紧急程度\t下单数量\t预计大货数量\t生产要求\nSJ-20261022-01\t样品\t否\t\t正常交期\t2\t300\t按确认图制作，背面镭射客户 LOGO\nSJ-20261022-02\t大货\t是\t是\t紧急\t300\t300\t吊坠正面抛光\nSJ-20261022-03\t样品\t否\t\t正常交期\t3\t500\t电镀浅金，配链 40cm\nSJ-20261022-04\t样品\t是\t\t紧急\t4\t200\t客户 Logo 按附件\nSJ-20261022-05\t大货\t否\t否\t正常交期\t200\t200\t镭射图案按 DXF 文件')
  await expect(page.getByLabel('第1行需要确认版种', { exact: true })).toHaveAttribute('aria-disabled', 'true')
  await expectGridValue(page, '第2行需要确认版种', '是')
  await page.getByLabel('第1行添加产品图', { exact: true }).setInputFiles({ name: '产品图.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><path d="M12 24L22 12H42L52 24L32 54Z M12 24H52 M22 12L32 54L42 12" fill="none" stroke="#00816b" stroke-width="3"/></svg>') })
  const preview = page.getByLabel('第1行产品图附件单元格', { exact: true }).locator('img')
  await expect.poll(() => preview.evaluate((img) => img.naturalWidth)).toBeGreaterThan(0)
  await page.getByLabel('第1行添加DXF', { exact: true }).setInputFiles({ name: '客户镭射LOGO-确认版本-20261022.dxf', mimeType: 'application/dxf', buffer: Buffer.from('0\nSECTION\n2\nENTITIES\n0\nENDSEC\n0\nEOF') })
  const firstRow = page.getByLabel('生产单编辑表格').locator('tbody tr').first()
  await expect.poll(() => firstRow.evaluate((row) => row.getBoundingClientRect().height)).toBeLessThanOrEqual(44)
  await expect.poll(() => page.getByLabel('第1行 业务SKU', { exact: true }).evaluate((input) => getComputedStyle(input).borderWidth)).toBe('0px')
  const sku = page.getByLabel('第1行 业务SKU', { exact: true })
  const initial = await sku.boundingBox()
  const columnPositions = () => page.getByLabel('生产单编辑表格').evaluate((element) =>
    ['thead tr', 'tbody tr'].map((selector) => Array.from(element.querySelector(selector)!.children).slice(0, 4).map((cell) => cell.getBoundingClientRect().x)))
  const initialColumns = await columnPositions()
  await page.screenshot({ path: testInfo.outputPath('production-grid-compact-table.png'), fullPage: true })
  await page.getByLabel('生产单编辑表格', { exact: true }).evaluate((element) => { element.scrollLeft = element.scrollWidth })
  const scrolled = await sku.boundingBox()
  expect(Math.abs(scrolled!.x - initial!.x)).toBeLessThan(2)
  const scrolledColumns = await columnPositions()
  for (let section = 0; section < 2; section++) {
    for (let column = 0; column < 4; column++) {
      const movement = initialColumns[section][column] - scrolledColumns[section][column]
      if (column <= 1) expect(Math.abs(movement)).toBeLessThan(2)
      else expect(movement).toBeGreaterThan(50)
    }
  }
  await expect(page.getByRole('columnheader', { name: '产品图 *', exact: true })).toBeVisible()
  for (const label of ['产品图', 'LOGO图', 'DXF']) {
    const cell = page.getByLabel(`第1行${label}附件单元格`, { exact: true })
    await cell.evaluate((element) => element.scrollIntoView({ block: 'nearest', inline: 'center' }))
    await expect(cell).toBeInViewport()
    const bounds = await cell.boundingBox()
    const pinned = await sku.locator('..').boundingBox()
    expect(bounds!.x).toBeGreaterThanOrEqual(pinned!.x + pinned!.width - 1)
  }
  await page.screenshot({ path: testInfo.outputPath('production-grid-compact-attachments.png'), fullPage: true })
  await page.getByLabel('第5行业务生产要求', { exact: true }).fill('第一行\n第二行\n第三行')
  await expect(page.getByLabel('第5行业务生产要求', { exact: true })).toBeInViewport()
  await page.getByRole('button', { name: '添加', exact: true }).focus()
  await expect.poll(() => page.getByLabel('第5行业务生产要求', { exact: true }).locator('..').evaluate((cell) => cell.getBoundingClientRect().height)).toBeLessThanOrEqual(44)
})

test('pastes Excel cell ranges, fills down by dragging, and rejects overflow without losing the draft', async ({ page }, testInfo) => {
  await openGrid(page)
  await pasteText(page, '第1行 业务SKU', 'GRID-1\t按图制作\tMB-1\t报价说明\t\t\t\t\t戒指\tS925\t样品\t正常交期\t\t是\t2\nGRID-2\t量产\tMB-2\t报价说明\t\t\t\t\t戒指\tS925\t大货\t紧急\t是\t否\t3\nGRID-3\t量产\tMB-3\t报价说明\t\t\t\t\t戒指\tS925\t大货\t紧急\t否\t是\t4\n')
  await expect(page.getByText('共 3 行 / 最多 100 行', { exact: true })).toBeVisible()
  await expect(page.getByLabel('第2行 业务SKU', { exact: true })).toHaveValue('GRID-2')
  await expectGridValue(page, '第1行订单类型', '样品')
  await dragDown(page, 1, 3, '订单类型')
  for (const row of [1, 2, 3]) await expectGridValue(page, `第${row}行订单类型`, '样品')
  await dragDown(page, 1, 3, '下单数量')
  await expect(page.getByLabel('第3行下单数量', { exact: true })).toHaveValue('2')
  await expect(page.getByLabel('第3行 业务SKU', { exact: true })).toHaveValue('GRID-3')
  await pasteText(page, '第2行下单数量', '业务 SKU\t生产要求\t售价（RMB）\nHEADER-2\t"第一行\n第二行"\t12.50')
  await expect(page.getByLabel('第2行 业务SKU', { exact: true })).toHaveValue('HEADER-2')
  await expect(page.getByLabel('第2行业务生产要求', { exact: true })).toHaveValue('第一行\n第二行')
  await pasteText(page, '第3行 业务SKU', Array.from({ length: 101 }, () => 'TOO-MANY').join('\n'))
  await expect(page.getByRole('alert')).toContainText('超过 100 行')
  await expect(page.getByLabel('第3行 业务SKU', { exact: true })).toHaveValue('GRID-3')
  await page.getByLabel('第1行订单类型', { exact: true }).focus()
  await page.screenshot({ path: testInfo.outputPath('production-grid-paste-fill.png'), fullPage: true })
})

test('uses HTML clipboard tables and pastes file attachments into the selected row and slot', async ({ page }, testInfo) => {
  await openGrid(page)
  await pasteText(page, '第1行 业务SKU', 'plain fallback', '<table><tr><td>SKU</td><td>订单类型</td><td>需要确认CAD</td><td>是否需要提供产品影像</td><td>需要确认版种</td><td>紧急程度</td><td>下单数量</td><td>款式</td><td>材质</td><td>生产要求</td></tr><tr><td>HTML-1</td><td>样品</td><td>否</td><td>是</td><td></td><td>正常交期</td><td>1</td><td>戒指</td><td>S925</td><td>镭射客户 LOGO</td></tr><tr><td>HTML-2</td><td>大货</td><td>是</td><td>否</td><td>是</td><td>紧急</td><td>2</td><td>戒指</td><td>S925</td><td>量产</td></tr></table>')
  await expect(page.getByLabel('第2行 业务SKU', { exact: true })).toHaveValue('HTML-2')
  for (const [label, name, type, content] of [
    ['产品图', 'product.png', 'image/png', 'product-binary'],
    ['LOGO图', 'logo.png', 'image/png', 'logo-binary'],
    ['DXF', 'laser.pdf', 'application/pdf', 'arbitrary PDF content'],
  ]) {
    const cell = page.getByLabel(`第1行${label}附件单元格`, { exact: true })
    await cell.scrollIntoViewIfNeeded()
    await cell.focus()
    await cell.evaluate((target, file) => {
      const clipboardData = new DataTransfer()
      clipboardData.items.add(new File([file.content], file.name, { type: file.type }))
      target.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
    }, { name, type, content })
    if (label === 'DXF') await expect(cell.getByText(name, { exact: true })).toBeVisible()
    else await expect(cell.locator(`img[alt="${name}"]`)).toBeVisible()
    const handle = page.getByRole('button', { name: `向下填充第1行${label}`, exact: true })
    await handle.dblclick()
    if (label === 'DXF') await expect(page.getByLabel(`第2行${label}附件单元格`, { exact: true }).getByText(name, { exact: true })).toBeVisible()
    else await expect(page.getByLabel(`第2行${label}附件单元格`, { exact: true }).locator(`img[alt="${name}"]`)).toBeVisible()
  }
  const attempts: string[] = []
  await page.route('**/api/production-workspace', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    attempts.push(route.request().postData() ?? '')
    return route.fulfill({ status: 400, json: { error: 'production_order_upload_invalid' } })
  })
  await page.getByRole('button', { name: '提交生产单', exact: true }).click()
  await expect.poll(() => attempts.length).toBe(2)
  expect(attempts[0]).toContain('"orderType":"样品"')
  expect(attempts[1]).toContain('"orderType":"大货"')
  for (const body of attempts) {
    expect(body).toContain('name="customerLogos"; filename="logo.png"')
    expect(body).toContain('name="dxfFiles"; filename="laser.pdf"')
    expect(body).toContain('arbitrary PDF content')
  }
  await expect(page.getByLabel('第2行 业务SKU', { exact: true })).toHaveValue('HTML-2')
  await page.screenshot({ path: testInfo.outputPath('production-grid-attachments.png'), fullPage: true })
})


test('text grid cells insert a newline on Enter and Tab moves to the next cell', async ({ page }) => {
  await openGrid(page)
  const field = page.getByRole('textbox', { name: '第1行 业务SKU', exact: true })
  await field.fill('first')
  await field.press('End')
  await field.press('Enter')
  await field.press('a')
  await expect(field).toHaveValue('first\na')
  await expect(field).toBeFocused()
  await field.press('Tab')
  await expect(field).not.toBeFocused()
})


test('sales copy opens an independent prefilled production draft', async ({ page }) => {
  const record = { id: 'copy-source', businessId: 'SC-COPY', sku: 'COPY-SKU', businessSku: 'COPY-SKU', status: '待提交CAD', payload: { mabangOrder: 'MB-COPY' }, salesperson: { unionId: 'grid-sales', name: '测试业务员' }, handler: null, orderType: '大货', productionRequirements: '第一行\n第二行', productImages: [], createMethod: 'manual', createMethodLabel: '人工创建', createdAt: '2026-11-05T00:00:00Z', voided: false, complete: false, needsCadConfirmation: false, needsMold: false, actions: [] }
  await openGrid(page, record)
  await page.route('**/api/production-workspace/copy-source', (route) => route.fulfill({ json: record }))
  await page.getByRole('button', { name: '复制 SC-COPY', exact: true }).click()
  await expect(page.getByRole('textbox', { name: '第1行 业务SKU', exact: true })).toHaveValue('COPY-SKU')
  await expect(page.getByRole('textbox', { name: '第1行业务生产要求', exact: true })).toHaveValue('第一行\n第二行')
  await expect(page.getByRole('textbox', { name: '第1行马帮单号', exact: true })).toHaveValue('MB-COPY')
  await page.getByRole('textbox', { name: '第1行 业务SKU', exact: true }).fill('NEW-SKU')
  await page.getByRole('button', { name: '取消', exact: true }).click()
  await expect(page.getByRole('button', { name: '复制 SC-COPY', exact: true })).toBeVisible()
})


test('unavailable production copy remains visible and gray', async ({ page }) => {
  const record = { id: 'disabled-copy', businessId: 'SC-DISABLED', sku: 'SKU', status: '待提交CAD', salesperson: { unionId: 'other-sales', name: '业务员' }, handler: null, orderType: '大货', productionRequirements: '', productImages: [], createMethod: 'manual', createMethodLabel: '人工创建', createdAt: '2026-11-05T00:00:00Z', voided: false, complete: false, actions: [] }
  await openGrid(page, record)
  const copy = page.getByRole('button', { name: '复制 SC-DISABLED', exact: true })
  await expect(copy).toBeVisible()
  await expect(copy).toBeDisabled()
  await expect(copy).toHaveCSS('color', 'rgb(156, 167, 173)')
})
