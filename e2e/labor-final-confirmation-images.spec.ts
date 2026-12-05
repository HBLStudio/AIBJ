import { expect, test, type Page } from '@playwright/test'
import { mapLaborDetail } from '../api/src/labor-workspace-map'
import type { LaborQueryRow } from '../api/src/labor-workspace-access'

const finalImages = [
  { asset_id: 'final-front', name: '确认正面.svg' },
  { asset_id: 'final-side', name: '确认侧面.svg' },
]

async function fixture(page: Page, onlyFinal = false, contract = false) {
  let images: unknown = finalImages
  const writes: string[] = []
  const row = (): LaborQueryRow => ({
    id: 'labor-final', production_quote_id: 'pq-final', feishu_record_id: 'recFinal',
    production_record_id: 'production-final', labor_status: '报价处理', labor_type: '原始工费',
    supplier_name: '测试供应商', quoter_union_id: 'quoter-final', quoter_name: '测试报价员',
    purchaser_union_id: null, purchaser_name: null, contract_status: '未下发',
    final_amount: 0, sync_status: 'synced', created_at: '2026-11-07', updated_at: '2026-11-07',
    production_final_confirmation_images: images,
    fields: {
      SKU: 'FINAL-TEST-S925', 材质: 'S925', 款式: '吊坠',
      产品图: onlyFinal ? [] : [{ asset_id: 'product', name: '产品图.svg' }],
      CAD图: onlyFinal ? [] : [{ asset_id: 'cad', name: 'CAD图.svg' }],
    },
  })
  await page.route('**/api/**', async (route) => {
    const request = route.request()
    const pathname = new URL(request.url()).pathname
    if (request.method() !== 'GET') writes.push(pathname)
    if (pathname === '/api/auth/me') return route.fulfill({ json: { user: { unionId: 'quoter-final', name: '测试人员', roles: [{ code: contract ? 'purchaser' : 'quoter', name: contract ? '采购员' : '报价员' }] } } })
    if (pathname.endsWith('/events')) return route.fulfill({ contentType: 'text/event-stream', body: '' })
    if (pathname === '/api/labor-fee-confirmations/recFinal') return route.fulfill({ json: mapLaborDetail(row()) })
    if (pathname === '/api/supplier-contracts/recFinal') return route.fulfill({ json: mapLaborDetail(row(), null, '/api/supplier-contracts') })
    if (pathname.includes('/images/')) {
      const side = pathname.endsWith('final-side')
      const color = side ? '#dc9d41' : '#269c87'
      return route.fulfill({
        contentType: 'image/svg+xml',
        body: `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="480" viewBox="0 0 600 480"><rect width="600" height="480" fill="#edf6f3"/><circle cx="300" cy="220" r="120" fill="${color}"/><circle cx="300" cy="220" r="86" fill="none" stroke="#ffffff" stroke-width="4"/><text x="300" y="410" text-anchor="middle" font-size="24" fill="#29423c">${side ? 'SIDE' : 'FRONT'}</text></svg>`,
      })
    }
    if (pathname.endsWith('/detail-rows')) return route.fulfill({ json: { initialized: true, rows: [] } })
    return route.fulfill({ json: { records: [], comments: [], periods: [], active: null, recordId: null } })
  })
  await page.goto(contract ? '/supplier-contracts/recFinal' : '/labor-fee/recFinal')
  await expect(page.getByRole('heading', { name: '产品信息' })).toBeVisible()
  return { clear: () => { images = [] }, missing: () => { images = undefined }, writes }
}

test('final confirmation pictures follow CAD and support switching, enlargement and clearing', async ({ page }, testInfo) => {
  const f = await fixture(page)
  const tabs = page.getByRole('tablist', { name: '工费图片分类' })
  await expect(tabs.getByRole('tab')).toHaveText(['产品图', '包装图（无）', 'LOGO图（无）', 'CAD图', '最终确认图片 2'])
  const finalTab = tabs.getByRole('tab', { name: '最终确认图片 2', exact: true })
  await expect(tabs.getByRole('tab', { name: '产品图', exact: true })).toHaveAttribute('aria-selected', 'true')
  await finalTab.click()
  await expect(finalTab).toHaveAttribute('aria-selected', 'true')
  const gallery = page.getByRole('region', { name: '最终确认图片预览', exact: true })
  await expect(gallery.getByRole('img', { name: '确认正面.svg' })).toBeVisible()
  await expect(gallery.getByRole('img')).toHaveJSProperty('naturalWidth', 600)
  await gallery.getByRole('button', { name: '下一张最终确认图片', exact: true }).click()
  await expect(gallery.getByRole('img', { name: '确认侧面.svg' })).toBeVisible()
  await gallery.getByRole('button', { name: '放大查看确认侧面.svg', exact: true }).click()
  const viewer = page.getByRole('dialog', { name: '图片预览' })
  await expect(viewer.getByRole('img', { name: '确认侧面.svg' })).toBeVisible()
  await viewer.getByRole('button', { name: '关闭图片预览' }).click()
  await tabs.getByRole('tab', { name: 'CAD图', exact: true }).click()
  const cadGallery = page.getByRole('region', { name: 'CAD图预览', exact: true })
  await expect(cadGallery.getByRole('img', { name: 'CAD图.svg', exact: true })).toBeVisible()
  const cadBounds = (await cadGallery.boundingBox())!
  const tabBounds = (await tabs.boundingBox())!
  expect(tabBounds.y).toBeGreaterThanOrEqual(cadBounds.y + cadBounds.height)
  expect(tabBounds.x).toBeCloseTo(cadBounds.x, 0)
  expect(tabBounds.width).toBeCloseTo(cadBounds.width, 0)
  await finalTab.click()
  await expect(gallery.getByRole('img', { name: '确认正面.svg' })).toBeVisible()
  await page.mouse.move(0, 0)
  const bounds = await tabs.boundingBox()
  expect(bounds).not.toBeNull()
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(page.viewportSize()!.width)
  await page.locator('[data-detail-scroll], [data-detail-page]').evaluateAll((elements) => {
    for (const element of elements) element.scrollTop = 0
  })
  await page.screenshot({ path: testInfo.outputPath('final-confirmation-pictures.png'), fullPage: true })
  f.clear()
  await page.reload()
  await expect(tabs.getByRole('tab', { name: '最终确认图片（无）', exact: true })).toBeDisabled()
  await expect(page.locator('#labor-product-info img[src*="final-front"]')).toHaveCount(0)
  f.missing()
  await page.reload()
  await expect(tabs.getByRole('tab', { name: '最终确认图片（无）', exact: true })).toBeDisabled()
  expect(f.writes).toEqual([])
})

test('final confirmation pictures are initially selected when other categories are empty', async ({ page }) => {
  const f = await fixture(page, true)
  await expect(page.getByRole('tab', { name: '最终确认图片 2', exact: true })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('img', { name: '确认正面.svg', exact: true })).toBeVisible()
  await expect(page.getByRole('tab', { name: 'CAD图（无）', exact: true })).toBeDisabled()
  expect(f.writes).toEqual([])
})

test('contract detail keeps its existing image categories', async ({ page }) => {
  await fixture(page, false, true)
  await expect(page.getByRole('tablist', { name: '工费图片分类' }).getByRole('tab')).toHaveText(['产品图', '包装图（无）', 'LOGO图（无）', 'CAD图'])
  await expect(page.getByRole('tab', { name: /最终确认图片/ })).toHaveCount(0)
})
