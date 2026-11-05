import { test, expect } from '@playwright/test'
import ExcelJS from 'exceljs'
import JSZip from 'jszip'
import { readFile } from 'node:fs/promises'

async function parseWithQuoteWorker(page: import('@playwright/test').Page, data: string) {
  return page.evaluate((base64) => new Promise<{ ok: boolean; result?: { products: { productionRequirement: string; images: { url: string }[] }[] }; error?: string }>((resolve) => {
    const binary = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0))
    const worker = new Worker('/src/quoteImport.worker.ts', { type: 'module' })
    worker.onmessage = (event) => {
      worker.terminate()
      resolve(event.data)
    }
    worker.postMessage({ fileName: 'test.xlsx', buffer: binary.buffer }, [binary.buffer])
  }), data)
}

test('Excel image crops produce different product images', async ({ page }) => {
  await page.goto('/')
  const base64 = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 100
    canvas.height = 50
    const context = canvas.getContext('2d')!
    context.fillStyle = 'red'
    context.fillRect(0, 0, 50, 50)
    context.fillStyle = 'blue'
    context.fillRect(50, 0, 50, 50)
    return canvas.toDataURL('image/png')
  })
  const workbook = new ExcelJS.Workbook()
  const sheet = workbook.addWorksheet('Sheet1')
  sheet.addRow(['补充描述', '材质', '款式', '客户名称', '图片1'])
  sheet.addRow(['one', 'S925', '戒指', 'customer'])
  sheet.addRow(['two', 'S925', '戒指', 'customer'])
  const image = workbook.addImage({ base64, extension: 'png' })
  sheet.addImage(image, { tl: { col: 4, row: 1 }, ext: { width: 50, height: 50 } })
  sheet.addImage(image, { tl: { col: 4, row: 2 }, ext: { width: 50, height: 50 } })
  const zip = await JSZip.loadAsync(await workbook.xlsx.writeBuffer())
  let drawing = await zip.file('xl/drawings/drawing1.xml')!.async('string')
  let count = 0
  drawing = drawing.replace(/<a:stretch>/g, () => `<a:srcRect ${count++ === 0 ? 'r' : 'l'}="50000"/><a:stretch>`)
  expect(count).toBe(2)
  zip.file('xl/drawings/drawing1.xml', drawing)
  const bytes = await zip.generateAsync({ type: 'base64' })
  const workerResult = await parseWithQuoteWorker(page, bytes)
  expect(workerResult.ok, workerResult.error).toBe(true)
  const colors = await page.evaluate(async (result) => {
    return Promise.all(result!.products.map(async (product) => {
      const image = new Image()
      image.src = product.images[0]!.url
      await image.decode()
      const canvas = document.createElement('canvas')
      canvas.width = image.width
      canvas.height = image.height
      const context = canvas.getContext('2d')!
      context.drawImage(image, 0, 0)
      return { width: image.width, height: image.height, pixel: Array.from(context.getImageData(25, 25, 1, 1).data) }
    }))
  }, workerResult.result)
  expect(colors).toEqual([
    { width: 50, height: 50, pixel: [255, 0, 0, 255] },
    { width: 50, height: 50, pixel: [0, 0, 255, 255] },
  ])
})

test('inspects supplied workbook crops', async ({ page }, testInfo) => {
  test.skip(!process.env.AIBJ_EXCEL_CROP_SAMPLE, 'Optional private workbook')
  const bytes = (await readFile(process.env.AIBJ_EXCEL_CROP_SAMPLE!)).toString('base64')
  await page.goto('/')
  const workerResult = await parseWithQuoteWorker(page, bytes)
  expect(workerResult.ok, workerResult.error).toBe(true)
  const result = await page.evaluate(async (parsed) => {
    return Promise.all(parsed!.products.slice(16, 19).map(async (product) => {
      const image = new Image()
      image.src = product.images[0]!.url
      await image.decode()
      return { description: product.productionRequirement, width: image.width, height: image.height, url: product.images[0]!.url }
    }))
  }, workerResult.result)
  expect(new Set(result.map((item) => item.url)).size).toBe(3)
  console.log(result.map(({ description, width, height }) => ({ description, width, height })))
  await page.setContent('<main style="display:flex;gap:20px"></main>')
  await page.evaluate((items) => {
    const main = document.querySelector('main')!
    for (const item of items) {
      const figure = document.createElement('figure')
      const image = document.createElement('img')
      image.src = item.url
      const caption = document.createElement('figcaption')
      caption.textContent = item.description
      figure.append(image, caption)
      main.append(figure)
    }
  }, result)
  await page.screenshot({ path: testInfo.outputPath('sample-crops.png') })

  await page.route('**/api/auth/me', (route) => route.fulfill({ json: { user: { unionId: 'excel-crop-test', name: 'Excel 测试', roles: [{ code: 'sales', name: '业务员' }] } } }))
  await page.route('**/api/quotes/events', (route) => route.fulfill({ contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes?*', (route) => route.fulfill({ json: { quotes: [], total: 0, summary: { all: 0, businessConfirmation: 0, quoteReview: 0, approved: 0, returned: 0 } } }))
  await page.goto('/quotes')
  await page.getByRole('button', { name: '新建报价', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '新建报价', exact: true })
  await dialog.getByRole('tab', { name: 'Excel 导入', exact: true }).click()
  await dialog.getByLabel('选择 Excel 文件').setInputFiles(process.env.AIBJ_EXCEL_CROP_SAMPLE!)
  await expect(dialog.locator('[data-product-id]')).toHaveCount(100)
  await expect(dialog.getByRole('alert')).toHaveCount(0)
  await expect(dialog.locator('[data-product-id]').nth(16).locator('img')).toHaveCount(1)
  await expect(dialog.locator('[data-product-id]').nth(17).locator('img')).toHaveCount(1)
  await expect(dialog.locator('[data-product-id]').nth(18).locator('img')).toHaveCount(1)
})
