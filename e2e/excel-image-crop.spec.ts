import { test, expect } from '@playwright/test'
import ExcelJS from 'exceljs'
import JSZip from 'jszip'
import { readFile } from 'node:fs/promises'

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
  const colors = await page.evaluate(async (data) => {
    const binary = Uint8Array.from(atob(data), (character) => character.charCodeAt(0))
    const module = await import('/src/quoteImportCore.ts')
    const result = await module.parseExcelProductsBuffer('test.xlsx', binary.buffer)
    return Promise.all(result.products.map(async (product: { images: { url: string }[] }) => {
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
  }, bytes)
  expect(colors).toEqual([
    { width: 50, height: 50, pixel: [255, 0, 0, 255] },
    { width: 50, height: 50, pixel: [0, 0, 255, 255] },
  ])
})

test('inspects supplied workbook crops', async ({ page }, testInfo) => {
  test.skip(!process.env.AIBJ_EXCEL_CROP_SAMPLE, 'Optional private workbook')
  const bytes = (await readFile(process.env.AIBJ_EXCEL_CROP_SAMPLE!)).toString('base64')
  await page.goto('/')
  const result = await page.evaluate(async (data) => {
    const binary = Uint8Array.from(atob(data), (character) => character.charCodeAt(0))
    const module = await import('/src/quoteImportCore.ts')
    const parsed = await module.parseExcelProductsBuffer('sample.xlsx', binary.buffer)
    return Promise.all(parsed.products.slice(16, 19).map(async (product: { productionRequirement: string; images: { url: string }[] }) => {
      const image = new Image()
      image.src = product.images[0]!.url
      await image.decode()
      return { description: product.productionRequirement, width: image.width, height: image.height, url: product.images[0]!.url }
    }))
  }, bytes)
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
})
