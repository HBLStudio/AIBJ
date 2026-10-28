import { expect, test, type Download, type Page } from '@playwright/test'
import { productionFields } from '../web/src/productionWorkspaceTypes'

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jryIAAAAASUVORK5CYII=', 'base64')
const dxf = Buffer.from('0\nSECTION\n2\nENTITIES\n0\nENDSEC\n0\nEOF\n')
const pdf = Buffer.from('%PDF-1.7\nexample')

function fileUrl(name: string) {
  const [contentType, bytes] = name.endsWith('.dxf') ? ['application/dxf', dxf] as const
    : name.endsWith('.pdf') ? ['application/pdf', pdf] as const : ['image/png', png] as const
  return `data:${contentType};base64,${bytes.toString('base64')}`
}
const attachments = [
  { field: 'customerLogos', names: ['客户 Logo.png'] },
  { field: 'packagingImages', names: ['包装.png'] },
  { field: 'cadImages', names: ['CAD 正面.png', 'CAD 背面.png'] },
  { field: 'dxfFiles', names: ['镭射文件.dxf', '其他资料.pdf'] },
]

async function fixture(page: Page, role = 'super_admin') {
  const writes: string[] = []
  const files = Object.fromEntries(attachments.map(({ field, names }) => [field, names.map((name) => ({ name, url: fileUrl(name), fileToken: name }))]))
  await page.addInitScript((fields) => localStorage.setItem('aibj.production-table-columns.v2', JSON.stringify({
    order: fields, hidden: fields.filter((field) => !['sku', 'image', 'customerLogos', 'packagingImages', 'cadImages', 'dxfFiles'].includes(field)),
  })), productionFields.map(({ id }) => id))
  await page.route('**/api/**', (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (request.method() !== 'GET') writes.push(request.method() + ' ' + path)
    if (path === '/api/auth/me') return route.fulfill({ json: { user: { unionId: 'download-user', name: '下载验证用户', roles: [{ code: role, name: role === 'production_reader' ? '生产数据只读' : '超级管理员' }] } } })
    if (path === '/api/quotes/events') return route.fulfill({ status: 204 })
    if (path === '/api/production-workspace') return route.fulfill({ json: {
      view: 'all', page: 1, pageSize: 10, total: 2,
      permissions: { createManual: false, editSalesFields: false, editFollowerFields: false, canSeeSupplier: true, actions: [] },
      summary: { all: 2, cad_submit: 0, cad: 0, supplier: 2, sample: 0, follow: 0, done: 0, void: 0 },
      records: [true, false].map((hasFiles, index) => ({
        id: 'download-order-' + index, businessId: 'SC-DOWNLOAD-' + index, feishuRecordId: null, sku: 'SKU-' + index,
        image: hasFiles ? fileUrl('product.png') : null,
        productionRequirements: '', createMethod: 'manual', createMethodLabel: '人工创建', orderType: '大货',
        status: '待确认供应商', cadResult: null, sampleResult: null, shipped: null, voided: false, complete: false,
        handler: null, salesperson: null, createdAt: '2026-10-28T00:00:00Z', ...(hasFiles ? files : {}),
      })),
    } })
    return route.fulfill({ json: {} })
  })
  // Use actual media bytes: Chromium native downloads can bypass route mocks.
  // The product display name has no extension; the browser infers it from MIME.
  await page.goto('/production-orders')
  await expect(page.locator('tbody tr')).toHaveCount(2, { timeout: 20000 })
  await expect(page.getByText('查看来源', { exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /^查看 / })).toHaveCount(0)
  return writes
}

function cell(page: Page, field: string, row = 0) {
  return page.locator('tbody tr').nth(row).locator('[data-production-field="' + field + '"]')
}

async function downloadedBytes(download: Download) {
  const chunks: Buffer[] = []
  for await (const chunk of (await download.createReadStream())!) chunks.push(Buffer.from(chunk))
  return Buffer.concat(chunks)
}

test('each image and file has a visible download action that saves original bytes without selecting or opening the row', async ({ page }, testInfo) => {
  const writes = await fixture(page)
  const cases = [
    { field: 'image', names: ['SKU-0 产品图'] },
    ...attachments,
  ]
  for (const { field, names } of cases) {
    for (const name of names) {
      const link = cell(page, field).getByRole('link', { name: '下载 ' + name, exact: true })
      await link.scrollIntoViewIfNeeded()
      await expect(link).toBeVisible()
      await expect(link).toContainText('下载')
      const downloading = page.waitForEvent('download')
      await link.click()
      const download = await downloading
      expect(download.suggestedFilename()).toBe(field === 'image' ? name + '.png' : name)
      expect(await downloadedBytes(download)).toEqual(name.endsWith('.dxf') ? dxf : name.endsWith('.pdf') ? pdf : png)
      await expect(page).toHaveURL(/\/production-orders$/)
      await expect(page.getByRole('dialog', { name: '图片预览', exact: true })).toHaveCount(0)
      await expect(page.locator('tbody tr').first().getByRole('checkbox')).not.toBeChecked()
    }
    await expect(cell(page, field, 1).getByRole('link')).toHaveCount(0)
  }
  expect(writes).toEqual([])
  await cell(page, 'image').scrollIntoViewIfNeeded()
  await page.mouse.move(0, 0)
  await page.screenshot({ path: `logs/production-download-preview-20261028-${testInfo.project.name}.png` })
})

test('product and attachment image previews remain available alongside download actions', async ({ page }) => {
  await fixture(page)
  for (const name of ['SKU-0 产品图', '客户 Logo.png', 'CAD 正面.png']) {
    await page.getByRole('button', { name: '放大查看 ' + name, exact: true }).click()
    await expect(page.getByRole('dialog', { name: '图片预览', exact: true })).toBeVisible()
    await expect(page).toHaveURL(/\/production-orders$/)
    await page.keyboard.press('Escape')
  }
})

test('read-only production users can download with the keyboard without selecting a row', async ({ page }) => {
  const writes = await fixture(page, 'production_reader')
  const link = cell(page, 'cadImages').getByRole('link', { name: '下载 CAD 背面.png', exact: true })
  await link.focus()
  const downloading = page.waitForEvent('download')
  await link.press('Enter')
  expect((await downloading).suggestedFilename()).toBe('CAD 背面.png')
  await expect(page).toHaveURL(/\/production-orders$/)
  await expect(page.locator('tbody tr').first().getByRole('checkbox')).not.toBeChecked()
  expect(writes).toEqual([])
})
