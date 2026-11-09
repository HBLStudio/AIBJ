import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import JSZip from 'jszip'

test('downloaded quote template includes optional supplier notes and imports multiline text', async ({ page }, testInfo) => {
  await page.route('**/api/auth/me', (route) => route.fulfill({ json: { user: { unionId: 'template-sales', name: '测试业务员', roles: [{ code: 'sales', name: '业务员' }] } } }))
  await page.route('**/api/quotes/events', (route) => route.fulfill({ contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/notifications**', (route) => route.fulfill({ json: { notifications: [], unreadCount: 0 } }))
  await page.route('**/api/quotes?*', (route) => route.fulfill({ json: { quotes: [], total: 0, summary: { all: 0 } } }))
  await page.goto('/quotes')
  await page.getByRole('button', { name: '新建报价', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '新建报价', exact: true })
  await dialog.getByRole('tab', { name: 'Excel 导入' }).click()
  const downloading = page.waitForEvent('download')
  await dialog.getByRole('button', { name: '下载模板' }).click()
  const download = await downloading
  expect(download.suggestedFilename()).toBe('业务导入模板20260818.xlsx')
  const zip = await JSZip.loadAsync(await readFile((await download.path())!))
  const sheet = await zip.file('xl/worksheets/sheet1.xml')!.async('string')
  expect(sheet).toContain('供应商备注')
  zip.file('xl/worksheets/sheet1.xml', sheet.replace(/<x:c r="I2"[^>]*(?:\/>|>[\s\S]*?<\/x:c>)/,
    '<x:c r="I2" s="17" t="str"><x:v>保留银胚\n供应商确认后再生产</x:v></x:c>'))
  await dialog.locator('input[type=file][accept=".xlsx"]').setInputFiles({
    name: '供应商备注测试.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: await zip.generateAsync({ type: 'nodebuffer' }),
  })
  await expect(dialog.getByRole('textbox', { name: '供应商备注', exact: true })).toHaveValue('保留银胚\n供应商确认后再生产')
  await dialog.locator('[data-product-id]').first().screenshot({ path: testInfo.outputPath('imported-note.png') })
})
