import { expect, test } from '@playwright/test'
import JSZip from 'jszip'
import { makePng } from '../shared/test-image-bytes'

async function workbook() {
  const zip = new JSZip()
  zip.file('xl/workbook.xml', '<workbook><sheets><sheet name="表甲" r:id="a"/><sheet name="表乙" r:id="b"/></sheets></workbook>')
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="a" Target="worksheets/sheet1.xml"/><Relationship Id="b" Target="worksheets/sheet2.xml"/></Relationships>')
  zip.file('xl/worksheets/sheet1.xml', '<worksheet><sheetData/></worksheet>')
  zip.file('xl/worksheets/sheet2.xml', '<worksheet><sheetData><row><c r="B2"><f>DISPIMG("PICTURE",1)</f></c></row></sheetData></worksheet>')
  zip.file('xl/cellimages.xml', '<cellImages><cellImage><pic><cNvPr name="PICTURE"/><blip r:embed="pic"/></pic></cellImage></cellImages>')
  zip.file('xl/_rels/cellimages.xml.rels', '<Relationships><Relationship Id="pic" Target="media/image.png"/></Relationships>')
  zip.file('xl/media/image.png', makePng(40, 40))
  return { name: '原文件.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: await zip.generateAsync({ type: 'nodebuffer' }) }
}

test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await page.evaluate(async () => {
    const reactModule = await import('/node_modules/.vite/deps/react.js')
    const React = reactModule.default ?? reactModule
    const client = await import('/node_modules/.vite/deps/react-dom_client.js')
    const createRoot = client.createRoot ?? client.default.createRoot
    const modulePath = '/src/ProductionImageExcelFallback.tsx'
    const module = await import(modulePath).catch(() => null)
    if (!module) return
    const element = document.createElement('div')
    document.body.replaceChildren(element)
    const captured: unknown[] = []
    Object.assign(window, { excelResults: captured })
    createRoot(element).render(React.createElement(module.ProductionImageExcelFallback, {
      onResolve: (data: { cells: string[][]; imageMode?: string; images?: { row: number; column: number; files: File[] }[] }) => {
        captured.push({ cells: data.cells, imageMode: data.imageMode, images: data.images?.map(({ row, column, files }) => ({ row, column, count: files.length, type: files[0]?.type })) })
      },
    }))
  })
})

test('accessible file and exact region dialog returns replace-mode data only after explicit confirmation', async ({ page }) => {
  const writes: string[] = []
  page.on('request', (request) => { if (request.method() !== 'GET' && request.url().includes('/api/')) writes.push(request.url()) })
  await expect(page.getByRole('button', { name: '从原Excel读取图片' })).toBeVisible()
  const chooserPromise = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: '从原Excel读取图片' }).click()
  await (await chooserPromise).setFiles(await workbook())
  const dialog = page.getByRole('dialog', { name: '从原Excel读取图片' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByLabel('工作表', { exact: true })).toBeEnabled()
  await expect(dialog.getByLabel('工作表', { exact: true })).toHaveValue('')
  await expect(dialog.getByLabel('Excel区域', { exact: true })).toHaveValue('')
  await expect(dialog.getByRole('button', { name: '读取并预览对应关系' })).toBeDisabled()
  await dialog.getByLabel('工作表', { exact: true }).selectOption('表乙')
  await dialog.getByLabel('Excel区域', { exact: true }).fill('B2:C3')
  await dialog.getByRole('button', { name: '读取并预览对应关系' }).click()
  await expect(dialog).not.toBeVisible()
  expect(await page.evaluate(() => (window as unknown as { excelResults: unknown[] }).excelResults)).toEqual([{
    cells: [['', ''], ['', '']], imageMode: 'replace', images: [{ row: 0, column: 0, count: 1, type: 'image/png' }],
  }])
  expect(writes).toEqual([])
})

test('invalid regions show a readable error and retain selection for retry; Escape cancels without callback', async ({ page }) => {
  await expect(page.getByRole('button', { name: '从原Excel读取图片' })).toBeVisible()
  await page.locator('input[type=file]').setInputFiles(await workbook())
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByLabel('工作表', { exact: true })).toBeEnabled()
  await dialog.getByLabel('工作表', { exact: true }).selectOption('表乙')
  await dialog.getByLabel('Excel区域', { exact: true }).fill('B2:B202')
  await dialog.getByRole('button', { name: '读取并预览对应关系' }).click()
  await expect(dialog.getByRole('alert')).toContainText('200')
  await expect(dialog.getByLabel('Excel区域', { exact: true })).toHaveValue('B2:B202')
  await dialog.getByLabel('Excel区域', { exact: true }).fill('B2')
  await page.keyboard.press('Escape')
  await expect(dialog).not.toBeVisible()
  expect(await page.evaluate(() => (window as unknown as { excelResults: unknown[] }).excelResults)).toEqual([])
})
