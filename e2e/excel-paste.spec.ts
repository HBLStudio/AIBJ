import { expect, test, type Locator, type Page } from '@playwright/test'
import ExcelJS from 'exceljs'

async function pasteFile(area: Locator, bytes: Buffer, name = 'orders.xlsx') {
  await area.evaluate((element, payload) => {
    const data = new DataTransfer()
    data.items.add(new File([Uint8Array.from(atob(payload.base64), (char) => char.charCodeAt(0))], payload.name, { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }))
    element.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }))
  }, { base64: bytes.toString('base64'), name })
}

async function imageBase64(page: Page) {
  return page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 500
    canvas.getContext('2d')!.fillRect(0, 0, 500, 500)
    return canvas.toDataURL('image/png').split(',')[1]
  })
}

async function auth(page: Page, code: string) {
  await page.route('**/api/auth/me', (route) => route.fulfill({ json: { user: {
    unionId: 'paste-test', name: '粘贴测试', roles: [{ code, name: code }],
  } } }))
}

async function workbookWithImage(page: Page, headers: string[], values: string[], imageColumn: number) {
  const workbook = new ExcelJS.Workbook()
  const sheet = workbook.addWorksheet('Sheet1')
  sheet.addRow(headers)
  sheet.addRow(values)
  const imageId = workbook.addImage({ base64: await imageBase64(page), extension: 'png' })
  sheet.addImage(imageId, { tl: { col: imageColumn, row: 1 }, ext: { width: 100, height: 100 } })
  return Buffer.from(await workbook.xlsx.writeBuffer())
}

test('new quote menus show the current material and style table entries', async ({ page }) => {
  await auth(page, 'sales')
  await page.addInitScript(() => localStorage.setItem('aibj.operation-settings.v1', JSON.stringify({ useGridCreateForms: true })))
  await page.route('**/api/quotes/events', (route) => route.fulfill({ contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes?*', (route) => route.fulfill({ json: {
    quotes: [], total: 0, summary: { all: 0, businessConfirmation: 0, quoteReview: 0, approved: 0, returned: 0 },
  } }))
  await page.goto('/quotes')
  await page.getByRole('button', { name: '新建报价', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '新建报价', exact: true })
  const rowCount = dialog.getByRole('spinbutton', { name: '添加行数' })
  await rowCount.fill('1')
  await rowCount.press('Enter')
  const material = dialog.getByRole('combobox', { name: '材质' }).first()
  await material.click()
  await expect(page.getByRole('option', { name: '裸石/珍珠/其他', exact: true })).toBeVisible()
  await page.keyboard.press('Escape')

  const style = dialog.getByRole('combobox', { name: '款式' }).first()
  await style.click()
  for (const name of ['项圈', '发夹', '脚链（链条+吊坠）', '素链-脚链', '裸石/珍珠/其他']) {
    await expect(page.getByRole('option', { name, exact: true })).toBeVisible()
  }
})

test('quote import accepts pasted Excel files and rejects pasted cell text', async ({ page }) => {
  await auth(page, 'sales')
  await page.route('**/api/quotes/events', (route) => route.fulfill({ contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes?*', (route) => route.fulfill({ json: {
    quotes: [], total: 0, summary: { all: 0, businessConfirmation: 0, quoteReview: 0, approved: 0, returned: 0 },
  } }))
  await page.goto('/quotes')
  await page.getByRole('button', { name: '新建报价', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '新建报价', exact: true })
  await dialog.getByRole('tab', { name: 'Excel 导入', exact: true }).click()
  const area = dialog.getByRole('group', { name: 'Excel 文件上传' })
  await area.evaluate((element) => {
    const data = new DataTransfer()
    data.setData('text/plain', 'SKU\t补充描述\n001\t单元格内容')
    element.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }))
  })
  await expect(dialog.getByRole('alert')).toContainText('没有 Excel 文件')
  const bytes = await workbookWithImage(page,
    ['补充描述', '材质', '款式', '客户名称', '图片1', 'SKU'],
    ['文件图片测试', 'S925', '戒指', '客户A', '', 'FILE-QUOTE'], 4)
  await pasteFile(area, bytes, 'quote.xlsx')
  await expect(dialog.getByRole('textbox', { name: '补充描述', exact: true })).toHaveValue('文件图片测试')
  await expect(dialog.locator('[data-product-id] img')).toHaveCount(1)
  await expect(dialog.getByRole('alert')).toHaveCount(0)
})

for (const origin of ['design_dev', 'quoter'] as const) {
  test(`${origin} production import accepts pasted Excel files with embedded images`, async ({ page }) => {
    await auth(page, origin)
    await page.route('**/api/labor-fee-confirmations**', (route) => route.fulfill({ json: { records: [], summary: { total: 0, byStatus: {} } } }))
    await page.goto('/labor-fee')
    await page.getByRole('button', { name: '新建生产单', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '新建生产单', exact: true })
    const area = dialog.getByRole('group', { name: 'Excel 文件上传' })
    const bytes = origin === 'design_dev'
      ? await workbookWithImage(page, ['SKU', '图片', '生产要求'], [`FILE-${origin}`, '', '设计开发测试'], 1)
      : await workbookWithImage(page, ['SKU', 'CAD图纸', '下单数量'], [`FILE-${origin}`, '', '2'], 1)
    await pasteFile(area, bytes)
    await expect(dialog.getByText(`FILE-${origin}`, { exact: true })).toBeVisible()
    await expect(dialog.locator('img')).toHaveCount(1)
    await expect(dialog.getByRole('alert')).toHaveCount(0)
  })
}
