import { expect, test, type Locator, type Page } from '@playwright/test'
import { selectFieldValue } from './fieldSelect'

test.beforeEach(async ({ page }, testInfo) => {
  await page.setViewportSize({ width: testInfo.project.name === 'desktop' ? 1696 : 1280, height: 956 })
  await page.route('**/api/auth/me', (route) => route.fulfill({ json: { user: {
    unionId: 'e2e-sales-union', name: '测试业务员', enName: null, email: 'sales@example.com', avatarUrl: null,
    roles: [{ code: 'sales', name: '业务员' }],
  } } }))
  await page.route('**/api/quotes/events', (route) => route.fulfill({ contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes?*', (route) => route.fulfill({ json: {
    quotes: [], total: 0, summary: { all: 0, businessConfirmation: 0, quoteReview: 0, approved: 0, returned: 0 },
  } }))
})

async function openProducts(page: Page, count: number) {
  await page.goto('/quotes')
  await page.getByRole('button', { name: '新建报价', exact: true }).click()
  const modal = page.getByRole('dialog', { name: '新建报价' })
  const image = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 64
    canvas.height = 64
    const context = canvas.getContext('2d')!
    context.fillStyle = '#087f68'
    context.fillRect(0, 0, 64, 64)
    context.fillStyle = '#d9b75b'
    context.beginPath()
    context.arc(32, 32, 20, 0, Math.PI * 2)
    context.strokeStyle = '#d9b75b'
    context.lineWidth = 5
    context.stroke()
    return canvas.toDataURL('image/png').split(',')[1]
  })
  await modal.locator('input[type="file"]').first().setInputFiles(Array.from({ length: count }, (_, index) => ({
    name: `product-${index + 1}.png`, mimeType: 'image/png', buffer: Buffer.from(image, 'base64'),
  })))
  await expect(modal.locator('[data-product-id]')).toHaveCount(count)
  const ids = await modal.locator('[data-product-id]').evaluateAll((elements) => elements.map((element) => element.getAttribute('data-product-id')!))
  return { modal, ids, scroll: modal.locator('[data-new-quote-scroll]'), imageBuffer: Buffer.from(image, 'base64') }
}

function cardById(modal: Locator, id: string) {
  return modal.locator(`[data-product-id="${id}"]`)
}

async function order(modal: Locator) {
  return modal.locator('[data-product-id]').evaluateAll((elements) => elements.map((element) => element.getAttribute('data-product-id')))
}

async function alignList(scroll: Locator, firstCard: Locator) {
  const cardBox = await firstCard.boundingBox()
  const scrollBox = await scroll.boundingBox()
  await scroll.evaluate((element, distance) => { element.scrollTop += distance }, cardBox!.y - scrollBox!.y - 12)
}

async function beginDrag(page: Page, source: Locator) {
  const handle = source.locator('[data-product-sort-handle]')
  const box = await handle.boundingBox()
  await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2)
  await page.mouse.down()
  await page.mouse.move(box!.x + box!.width / 2 + 9, box!.y + box!.height / 2 + 9)
  await expect(page.locator('[data-product-drag-preview]')).toBeVisible()
}

async function fillProduct(card: Locator, number: number) {
  await card.getByRole('textbox', { name: '补充描述' }).fill(`产品描述 ${number}`)
  await selectFieldValue(card.getByRole('combobox', { name: '材质' }), 'S925')
  await selectFieldValue(card.getByRole('combobox', { name: '款式' }), '戒指')
  await card.getByRole('textbox', { name: '客户名称' }).fill(`客户 ${number}`)
  await card.getByRole('textbox', { name: 'SKU', exact: true }).fill(`SKU-${number}`)
}

test('drags only from the handle, numbers the new order and submits matching fields and images', async ({ page }, testInfo) => {
  const { modal, ids, scroll } = await openProducts(page, 3)
  for (const [index, id] of ids.entries()) await fillProduct(cardById(modal, id), index + 1)
  await alignList(scroll, cardById(modal, ids[0]))
  await beginDrag(page, cardById(modal, ids[0]))
  const target = await cardById(modal, ids[1]).boundingBox()
  await page.mouse.move(target!.x + 150, target!.y + target!.height * 0.75, { steps: 8 })
  await expect(modal.locator('[data-product-drop-indicator]')).toBeVisible()
  expect(await order(modal)).toEqual(ids)
  await page.screenshot({ path: `outputs/new-quote-sort-${testInfo.project.name}-drag.png` })
  await page.mouse.up()
  await expect.poll(() => order(modal)).toEqual([ids[1], ids[0], ids[2]])
  await expect(modal.locator('[data-product-number]')).toHaveText(['1', '2', '3'])
  const thirdHandle = cardById(modal, ids[2]).locator('[data-product-sort-handle]')
  await thirdHandle.focus()
  await thirdHandle.press('ArrowUp')
  await expect.poll(() => order(modal)).toEqual([ids[1], ids[2], ids[0]])
  await expect(thirdHandle).toBeFocused()
  await expect(modal.getByRole('status')).toContainText('已移至第 2 位')

  const submitted: Array<{ sku: string; description: string; customer: string; imageFields: string[] }> = []
  const filenames: string[] = []
  await page.route('**/api/quotes', async (route) => {
    const body = route.request().postDataBuffer()!
    const form = await new Request('http://127.0.0.1/api/quotes', {
      method: 'POST', headers: route.request().headers(), body: new Uint8Array(body),
    }).formData()
    const products = JSON.parse(String(form.get('products'))) as typeof submitted
    expect(products).toHaveLength(1)
    submitted.push(...products)
    filenames.push(...products.map((product) => (form.get(product.imageFields[0]) as File).name))
    await route.fulfill({ json: { records: [{ localId: `local-${products[0].sku}`, recordId: null }] } })
  })
  await page.screenshot({ path: `outputs/new-quote-sort-${testInfo.project.name}-sorted.png` })
  await modal.getByRole('button', { name: '提交报价' }).click()
  await expect.poll(() => submitted?.map((product) => product.sku)).toEqual(['SKU-2', 'SKU-3', 'SKU-1'])
  expect(submitted?.map((product) => product.description)).toEqual(['产品描述 2', '产品描述 3', '产品描述 1'])
  expect(submitted?.map((product) => product.customer)).toEqual(['客户 2', '客户 3', '客户 1'])
  expect(filenames).toEqual(['product-2.png', 'product-3.png', 'product-1.png'])
  await expect(modal).toBeHidden()
})

test('cancels with Escape or an outside release without closing or reordering the dialog', async ({ page }) => {
  const { modal, ids, scroll } = await openProducts(page, 2)
  await alignList(scroll, cardById(modal, ids[0]))
  await beginDrag(page, cardById(modal, ids[0]))
  const target = await cardById(modal, ids[1]).boundingBox()
  await page.mouse.move(target!.x + 120, target!.y + target!.height * 0.7)
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await expect(modal).toBeVisible()
  await expect(page.locator('[data-product-drag-preview]')).toHaveCount(0)
  expect(await order(modal)).toEqual(ids)
  await beginDrag(page, cardById(modal, ids[0]))
  await page.mouse.move(5, 5)
  await page.mouse.up()
  expect(await order(modal)).toEqual(ids)
  await expect(page.locator('[data-product-drag-preview]')).toHaveCount(0)
  await expect(modal).toBeVisible()
})

test('auto-scrolls the modal while dragging across multiple screens', async ({ page }) => {
  const { modal, ids, scroll } = await openProducts(page, 7)
  await alignList(scroll, cardById(modal, ids[0]))
  const start = await scroll.evaluate((element) => element.scrollTop)
  const bodyStart = await page.evaluate(() => window.scrollY)
  await beginDrag(page, cardById(modal, ids[0]))
  const box = await scroll.boundingBox()
  await page.mouse.move(box!.x + 100, box!.y + box!.height - 8, { steps: 8 })
  await expect.poll(() => scroll.evaluate((element) => element.scrollTop)).toBeGreaterThan(start + 300)
  await page.mouse.up()
  await expect.poll(async () => (await order(modal)).indexOf(ids[0])).toBeGreaterThan(1)
  expect(await page.evaluate(() => window.scrollY)).toBe(bodyStart)
  await expect(modal.locator('[data-product-number]')).toHaveText(['1', '2', '3', '4', '5', '6', '7'])
})

test('keeps validation errors and typed inputs attached to product IDs through keyboard moves', async ({ page }) => {
  await page.route('**/api/quotes', (route) => route.fulfill({ status: 400, json: { error: 'product_image_invalid' } }))
  const { modal, ids } = await openProducts(page, 2)
  const first = cardById(modal, ids[0])
  const second = cardById(modal, ids[1])
  await fillProduct(first, 1)
  await fillProduct(second, 2)
  await first.getByRole('textbox', { name: '客户名称' }).fill('')
  await modal.getByRole('button', { name: '提交报价' }).click()
  await expect(first.getByText('请输入客户名称。')).toBeVisible()
  await expect(modal.getByRole('button', { name: '提交报价', exact: true })).toBeEnabled()
  await first.locator('[data-product-sort-handle]').focus()
  await first.locator('[data-product-sort-handle]').press('ArrowDown')
  await expect.poll(() => order(modal)).toEqual([ids[1], ids[0]])
  await expect(first.getByText('请输入客户名称。')).toBeVisible()
  await expect(second.getByText('请输入客户名称。')).toHaveCount(0)
  await expect(first.getByRole('textbox', { name: 'SKU', exact: true })).toHaveValue('SKU-1')
  await expect(second.getByRole('textbox', { name: 'SKU', exact: true })).toHaveValue('SKU-2')
  await first.getByRole('textbox', { name: '补充描述' }).press('ArrowUp')
  expect(await order(modal)).toEqual([ids[1], ids[0]])
  await second.locator('[data-product-sort-handle]').press('ArrowUp')
  expect(await order(modal)).toEqual([ids[1], ids[0]])
})

test('allows sorting during AI recognition and applies the result to the same product', async ({ page }) => {
  const { modal, ids } = await openProducts(page, 2)
  const first = cardById(modal, ids[0])
  const jobId = '33333333-3333-4333-8333-333333333333'
  let complete = false
  const snapshot = () => ({ jobId, clientProductId: ids[0], status: complete ? 'completed' : 'pending', outputResult: complete ? '原产品的识别结果' : null, lastError: null })
  await page.route('**/api/quotes/pre-recognition', (route) => route.fulfill({ json: snapshot() }))
  await page.route(`**/api/quotes/pre-recognition/${jobId}`, (route) => route.fulfill({ json: snapshot() }))
  await first.getByRole('button', { name: 'AI识别', exact: true }).click()
  await expect(first.getByRole('button', { name: '识别中' })).toBeDisabled()
  await first.locator('[data-product-sort-handle]').press('ArrowDown')
  await expect.poll(() => order(modal)).toEqual([ids[1], ids[0]])
  await expect(first.getByRole('button', { name: '删除产品 2' })).toBeDisabled()
  complete = true
  await expect(first.getByRole('textbox', { name: '补充描述' })).toHaveValue('原产品的识别结果', { timeout: 10_000 })
  await expect(cardById(modal, ids[1]).getByRole('textbox', { name: '补充描述' })).toHaveValue('')
})

test('hides sorting for one product and leaves controls usable after a short handle click', async ({ page }) => {
  const { modal, ids, imageBuffer } = await openProducts(page, 1)
  await expect(modal.locator('[data-product-sort-handle]')).toHaveCount(0)
  await modal.locator('input[type="file"]').first().setInputFiles({
    name: 'extra.png', mimeType: 'image/png', buffer: imageBuffer,
  })
  await expect(modal.locator('[data-product-id]')).toHaveCount(2)
  await cardById(modal, ids[0]).locator('[data-product-sort-handle]').click()
  await expect(page.locator('[data-product-drag-preview]')).toHaveCount(0)
  await cardById(modal, ids[0]).getByRole('textbox', { name: '补充描述' }).fill('正常输入')
  await modal.getByRole('button', { name: '关闭弹窗' }).click()
  await expect(modal).toBeHidden()
  await expect(page.getByRole('button', { name: '新建报价', exact: true })).toBeFocused()
})
