import { expect, test, type Page } from '@playwright/test'
import { calculateQuoteCost } from '../shared/quote-calculation'

async function mockDetail(page: Page, scope: 'quotes' | 'labor-fee-confirmations' = 'quotes', failure = 'product') {
  let customer = '原客户'
  let quantity = ''
  let failed = false
  const writes: string[] = []
  const calculation = calculateQuoteCost('S925', { 材质: 'S925', 款式: '石位链-项链' }, [])
  const quote = () => ({
    localId: 'error-record', feishuRecordId: 'error-record', item: '测试项链',
    material: 'S925', style: '石位链-项链', customer, description: '项链描述',
    status: '报价审核', canEdit: true, image: null, images: [], calculation,
    recognitionResult: JSON.stringify({ 规格: '链长16cm', 品质要求: '普通品质', 倒模重量: '3' }),
  })
  await page.route('**/api/**', async route => {
    const req = route.request()
    const path = new URL(req.url()).pathname
    if (path === '/api/auth/me') return route.fulfill({ json: { user: { unionId: 'error-user', name: '测试报价员', roles: [{ code: 'quoter', name: '报价员' }] } } })
    if (path.endsWith('/events')) return route.fulfill({ contentType: 'text/event-stream', body: '' })
    if (path === `/api/${scope}/error-record`) {
      if (failure === 'load') return route.fulfill({ status: 503, json: { error: scope === 'quotes' ? 'quote_detail_load_failed' : 'labor_detail_load_failed', requestId: 'load-request' } })
      if (req.method() === 'PATCH') {
        writes.push('product')
        if (!failed) {
          failed = true
          return route.fulfill({ status: 400, json: { error: 'quote_field_invalid', details: '客户名称不能超过200个字符。', requestId: 'product-request' } })
        }
        customer = req.postDataJSON().customer
      }
      return route.fulfill({ json: scope === 'quotes' ? quote() : {
        id: 'error-record', feishuRecordId: 'error-record', sku: '项链', material: 'S925', style: '石位链-项链',
        laborType: '原始工费', laborStatus: '审核通过', contractStatus: '未下发',
        productImages: [], packagingImages: [], logoImages: [], cadImages: [],
      } })
    }
    if (path.endsWith('/pricing-inputs')) {
      if (failure === 'pricing-load') return route.fulfill({ status: 503, json: { error: 'quote_pricing_load_failed', requestId: 'pricing-load-request' } })
      if (req.method() === 'PUT') {
        writes.push('pricing')
        if (failure === 'pricing') return route.fulfill({ status: 400, json: { error: 'quote_quantity_invalid', requestId: 'pricing-request' } })
        quantity = req.postDataJSON().quoteQuantity
      }
      return route.fulfill({ json: { calculation, canEdit: true, canEditLinks: true, links: [],
        showLinks: true, showSilverPrice: true, semiFinishedWeight: '', silverPrice: '13',
        silverPriceSource: 'auto', goldPrice: '', quoteQuantity: quantity, activeSilverPrice: { price: '13' },
      } })
    }
    if (path.endsWith('/detail-rows')) {
      if (failure === 'rows') return route.fulfill({ status: 400, json: { error: 'quote_detail_load_failed', requestId: 'rows-request' } })
      return route.fulfill({ json: { initialized: true, rows: [], calculation } })
    }
    if (path.endsWith('/sync-candidates')) return route.fulfill({ status: 400, json: { error: 'sync_candidates_load_failed', requestId: 'sync-request' } })
    if (failure === 'comments' && path.endsWith('/comments')) return route.fulfill({ status: 503, json: { error: 'comment_load_failed', requestId: 'comments-request' } })
    if (failure === 'records' && path.endsWith('/operation-records')) return route.fulfill({ status: 503, json: { error: 'operation_records_load_failed', requestId: 'records-request' } })
    return route.fulfill({ json: { records: [], comments: [], active: null, periods: [] } })
  })
  await page.goto(scope === 'quotes' ? '/quotes/error-record' : '/labor-fee/error-record')
  return writes
}

test('partial save reports the field and request once in notifications and retries the retained draft', async ({ page }) => {
  const writes = await mockDetail(page)
  await page.getByLabel('客户名称', { exact: true }).fill('新客户')
  await page.getByLabel('报价数量', { exact: true }).fill('20')
  await page.getByRole('button', { name: '保存', exact: true }).click()
  const toast = page.locator('[data-operation-toast]').getByRole('alert')
  await expect(toast).toHaveCount(1)
  await expect(toast).toContainText('部分内容保存失败')
  await expect(toast).toContainText('客户名称不能超过200个字符')
  await expect(toast).toContainText('product-request')
  await expect(page.locator('section[data-detail-page]')).not.toContainText('product-request')
  await expect(page.locator('section[data-detail-page]')).not.toContainText('报价字段格式不正确')
  await expect(page.getByLabel('客户名称', { exact: true })).toHaveValue('新客户')
  await expect(page.getByLabel('报价数量', { exact: true })).toHaveValue('20')
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.locator('[data-operation-toast]')).toContainText('报价保存成功')
  expect(writes).toEqual(['pricing', 'product', 'product'])
})

test('pricing save preserves the original failure and request ID without inline errors', async ({ page }) => {
  await mockDetail(page, 'quotes', 'pricing')
  await page.getByLabel('报价数量', { exact: true }).fill('20')
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.locator('[data-operation-toast]').getByRole('alert')).toContainText('pricing-request')
  await expect(page.locator('section[data-detail-page]')).not.toContainText('报价数量必须')
  await expect(page.getByLabel('报价数量', { exact: true })).toHaveValue('20')
})

for (const scope of ['quotes', 'labor-fee-confirmations'] as const) {
  test(scope + ' detail load exposes a retry and keeps the request ID in notifications', async ({ page }) => {
    await mockDetail(page, scope, 'load')
    await expect(page.locator('[data-operation-toast]').getByRole('alert')).toContainText('load-request')
    await expect(page.locator('section[data-detail-page]')).not.toContainText('load-request')
    const retry = page.locator('section[data-detail-page]').getByRole('alert')
    await expect(retry).toContainText('详情暂时无法读取，请稍后重试。')
    await expect(retry.getByRole('button', { name: '重新加载详情' })).toBeVisible()
  })
  test(scope + ' fee load errors use notifications and retain retry', async ({ page }) => {
    await mockDetail(page, scope, 'rows')
    await expect(page.locator('[data-operation-toast]').getByRole('alert')).toContainText('rows-request')
    await expect(page.locator('section[data-detail-page]')).not.toContainText('rows-request')
    await expect(page.getByRole('button', { name: '重试加载', exact: true })).toBeVisible()
  })
  for (const [failure, retryName] of [['comments', '重试加载'], ['records', '重新加载操作记录']] as const) {
    test(`${scope} ${failure} errors use notifications and retain retry`, async ({ page }) => {
      await mockDetail(page, scope, failure)
      await expect(page.locator('[data-operation-toast]').getByRole('alert')).toContainText(`${failure}-request`)
      await expect(page.locator('section[data-detail-page]')).not.toContainText(`${failure}-request`)
      await expect(page.getByRole('button', { name: retryName, exact: true })).toBeVisible()
    })
  }
}

test('pricing load failure has a notification and retry without inline text', async ({ page }) => {
  await mockDetail(page, 'quotes', 'pricing-load')
  await expect(page.locator('[data-operation-toast]').getByRole('alert')).toContainText('pricing-load-request')
  await expect(page.locator('section[data-detail-page]')).not.toContainText('pricing-load-request')
  await expect(page.getByRole('button', { name: '重试加载报价输入', exact: true })).toBeVisible()
})

test('sync modal errors stay in notifications above the modal', async ({ page }) => {
  await mockDetail(page)
  await page.getByRole('button', { name: '复用其他报价明细' }).click()
  const dialog = page.getByRole('dialog', { name: '从其他报价同步' })
  await expect(dialog).toBeVisible()
  const toast = page.locator('[data-operation-toast]').getByRole('alert')
  await expect(toast).toContainText('sync-request')
  await expect(dialog).not.toContainText('sync-request')
  await expect(dialog.getByRole('button', { name: '重试加载可同步报价' })).toBeVisible()
  const box = await toast.boundingBox()
  expect(box).not.toBeNull()
  expect(await toast.evaluate((el, point) => el.contains(document.elementFromPoint(point.x, point.y)), { x: box!.x + 20, y: box!.y + 20 })).toBe(true)
})
