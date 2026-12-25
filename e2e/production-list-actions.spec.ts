import { expect, test, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { collapseComments, edit, fixture } from './production-table-fixture'

async function actionFixture(page: Page, action = 'confirm_supplier', status = '待确认供应商') {
  const f = await fixture(page, 'order_follower', true)
  const record = f.records[5]
  Object.assign(record, { actions: [action], status, followerSku: '', followerRequirements: '' })
  let denied = false
  let fail = false
  let saveFails = false
  let readFails = false
  let heldRead: Promise<void> | undefined
  let releaseRead: (() => void) | undefined
  const payload: Record<string, unknown> = { followerSku: '', followerRequirements: '' }
  const detail: Record<string, unknown> = { cadImages: [], sampleImages: [], moldImages: [], finalConfirmationImages: [{ fileToken: 'final-saved', name: '确认.png', contentType: 'image/png', url: '/test-final.png' }] }
  const writes: Array<{ method: string; body: string }> = []
  await page.route(new RegExp('/api/production-workspace/' + record.id + '(/actions)?$'), async (route) => {
    const req = route.request()
    if (req.method() === 'GET') {
      if (heldRead) await heldRead
      return readFails ? route.fulfill({ status: 503, json: { error: 'service_unavailable' } }) : route.fulfill({ json: { ...record, actions: denied ? [] : [action], canEditFollowerFields: true, payload, ...detail } })
    }
    writes.push({ method: req.method(), body: req.postData() || '' })
    if (req.method() === 'PATCH') {
      if (saveFails) { saveFails = false; return route.fulfill({ status: 503, json: { error: 'service_unavailable' } }) }
      // Multipart payload is saved before the workflow action.
      const match = req.postData()?.match(/name="payload"\r\n\r\n([^\r]+)/)
      if (match) Object.assign(payload, JSON.parse(match[1]))
      const file = req.postData()?.match(/name="cadImages"; filename="([^"]+)"/)
      if (file) detail.cadImages = [{ name: file[1], contentType: 'application/pdf', url: '/test.pdf' }]
      if (req.postData()?.includes('name="finalConfirmationImages"')) detail.finalConfirmationImages = [{ fileToken: 'final-new', name: '最终确认.png', contentType: 'image/png', url: '/test-final.png' }]
      return route.fulfill({ json: { saved: true } })
    }
    if (fail) { fail = false; return route.fulfill({ status: 503, json: { error: 'service_unavailable' } }) }
    Object.assign(record, { actions: [], status: action === 'confirm_mold' ? '待提交样品图' : '工费确认中', laborFlow: '是' })
    return route.fulfill({ json: { ok: true } })
  })
  await page.reload()
  await collapseComments(page)
  return { ...f, record, writes, payload, detail, deny: () => { denied = true }, failRead: (value: boolean) => { readFails = value }, failAction: () => { fail = true }, failSave: () => { saveFails = true }, holdRead: () => { heldRead = new Promise<void>((resolve) => { releaseRead = resolve }) }, releaseRead: () => { releaseRead?.(); heldRead = undefined } }
}

const confirmationPhoto = { name: '最终确认.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jryIAAAAASUVORK5CYII=', 'base64') }

for (const synced of [false, true]) test(`design CAD supplier confirmation uses saved original images without upload, synchronized text ${synced}`, async ({ page }, info) => {
  const f = await actionFixture(page)
  await page.route('**/cad-original.png', route => route.fulfill({ contentType: 'image/png', body: confirmationPhoto.buffer }))
  Object.assign(f.detail, { finalConfirmationFromCad: true, designSourceSync: synced,
    cadImages: [{ fileToken: 'cad-original', name: 'CAD原图.png', contentType: 'image/png', url: '/cad-original.png' }],
    finalConfirmationImages: [{ fileToken: 'cad-original', name: 'CAD原图.png', contentType: 'image/png', url: '/cad-original.png' }] })
  Object.assign(f.payload, { followerSku: 'MOB15-14K', followerRequirements: '按业务生产要求制作' })
  const dialog = await openSupplier(page, f)
  const images = dialog.getByRole('region', { name: '合同确认图', exact: true })
  await expect(images).toContainText('自动同步CAD图，只读')
  await expect(images.locator('input[type=file]')).toHaveCount(0)
  await expect(images.locator('img')).toHaveAttribute('src', '/cad-original.png')
  const thumbnail = images.getByRole('button', { name: '放大查看 CAD原图.png' })
  const bounds = (await thumbnail.boundingBox())!
  expect(bounds.height).toBeGreaterThanOrEqual(96)
  expect(bounds.width).toBeLessThanOrEqual(160)
  await thumbnail.hover()
  await expect(page.locator('[data-image-hover-preview]')).toHaveCount(0)
  await expect(images.getByRole('link', { name: '下载 CAD原图.png' })).toHaveAttribute('href', '/cad-original.png')
  await thumbnail.click()
  const viewer = page.locator('[data-image-viewer-dialog][role="dialog"]')
  await expect(viewer.getByRole('img')).toHaveAttribute('src', '/cad-original.png')
  await viewer.getByRole('button', { name: '关闭图片预览' }).click()
  if (synced) await expect(dialog.getByRole('textbox', { name: '跟单 SKU', exact: true })).toHaveAttribute('readonly', '')
  else await expect(dialog.getByRole('textbox', { name: '跟单 SKU', exact: true })).not.toHaveAttribute('readonly')
  f.failAction()
  await dialog.getByRole('button', { name: '确认并继续', exact: true }).click()
  await expect(dialog.getByRole('alert')).toBeVisible()
  expect(f.writes.map(w => w.method)).toEqual(['POST'])
  await images.screenshot({ path: info.outputPath(`design-cad-final-${synced}.png`) })
  await dialog.getByRole('button', { name: '确认并继续', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  expect(f.writes.map(w => w.method)).toEqual(['POST', 'POST'])
})

test('design CAD cleared after opening blocks confirmation and explains the actual source', async ({ page }) => {
  const f = await actionFixture(page)
  Object.assign(f.detail, { finalConfirmationFromCad: true })
  Object.assign(f.payload, { followerSku: 'MOB15-14K', followerRequirements: '业务要求' })
  const dialog = await openSupplier(page, f)
  f.detail.finalConfirmationImages = []
  await dialog.getByRole('button', { name: '确认并继续', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('请先在「CAD图」中保存图片')
  await expect(dialog.getByRole('region', { name: '合同确认图', exact: true })).toContainText('暂无合同确认图')
  expect(f.writes).toHaveLength(0)
})

test('several final confirmation images wrap as individual thumbnails and can switch original images', async ({ page }) => {
  const f = await actionFixture(page)
  f.detail.finalConfirmationImages = Array.from({ length: 6 }, (_, index) => ({ fileToken: `final-${index}`, name: `确认图${index}.png`, contentType: 'image/png', url: `/final-${index}.png` }))
  await page.route(/\/final-\d\.png$/, route => route.fulfill({ contentType: 'image/png', body: confirmationPhoto.buffer }))
  const dialog = await openSupplier(page, f)
  const images = dialog.getByRole('region', { name: '合同确认图', exact: true })
  const thumbnails = images.getByRole('button', { name: /^放大查看 确认图/ })
  await expect(thumbnails).toHaveCount(6)
  expect(await thumbnails.first().evaluate((item) => item.getBoundingClientRect().top)).toBeLessThan(await thumbnails.last().evaluate((item) => item.getBoundingClientRect().top))
  await thumbnails.first().click()
  const viewer = page.locator('[data-image-viewer-dialog][role="dialog"]')
  await viewer.getByRole('button', { name: '下一张图片' }).click()
  await expect(viewer.getByRole('img')).toHaveAttribute('src', '/final-1.png')
})

test('missing final image blocks supplier confirmation and upload failures retain files before a safe retry', async ({ page }, info) => {
  const f = await actionFixture(page)
  f.detail.finalConfirmationImages = []
  const dialog = await openSupplier(page, f)
  await dialog.getByRole('textbox', { name: '跟单 SKU', exact: true }).fill('FINAL-SKU')
  await dialog.getByRole('textbox', { name: '跟单生产要求', exact: true }).fill('按最终确认图片制作')
  const proceed = dialog.getByRole('button', { name: '确认并继续', exact: true })
  await proceed.click()
  await expect(dialog.getByRole('alert')).toContainText('请上传最终确认图片')
  expect(f.writes).toHaveLength(0)
  await dialog.getByLabel('上传合同确认图', { exact: true }).setInputFiles(confirmationPhoto)
  f.failSave()
  await proceed.click()
  await expect(dialog.getByRole('alert')).toBeVisible()
  await expect(dialog.getByRole('button', { name: '查看待上传 最终确认.png', exact: true })).toBeVisible()
  expect(f.writes.map((write) => write.method)).toEqual(['PATCH'])
  f.failAction()
  await proceed.click()
  await expect(dialog.getByRole('alert')).toContainText('资料已保存')
  await expect(dialog.getByRole('button', { name: '查看待上传 最终确认.png', exact: true })).toHaveCount(0)
  await page.screenshot({ path: info.outputPath('final-image-required-retry.png') })
  await proceed.click()
  await expect(dialog).toHaveCount(0)
  expect(f.writes.map((write) => write.method)).toEqual(['PATCH', 'PATCH', 'POST', 'POST'])
  expect(f.writes[1].body).toContain('name="finalConfirmationImages"')
})

test('supplier detail requires final images and saves the selected image before advancing', async ({ page }, info) => {
  const f = await actionFixture(page)
  await page.addInitScript(() => Object.defineProperty(navigator, 'userAgent', { configurable: true, value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile' }))
  if (info.project.name === 'narrow-desktop') await page.setViewportSize({ width: 390, height: 844 })
  f.detail.finalConfirmationImages = []
  Object.assign(f.payload, { followerSku: 'FINAL-DETAIL', followerRequirements: '按确认图制作' })
  Object.assign(f.record, { businessId: null, followerSku: 'FINAL-DETAIL', followerRequirements: '按确认图制作' })
  await page.goto('/production-orders/' + f.record.id)
  const form = page.getByRole('region', { name: '确认供应商', exact: true })
  await form.getByRole('combobox', { name: '供应商', exact: true }).fill('测试')
  await page.getByRole('option', { name: '测试供应商', exact: true }).click()
  await form.getByRole('button', { name: '报价员', exact: true }).click()
  await page.getByRole('option', { name: '新报价员' }).click()
  const proceed = page.getByRole('button', { name: '确认并继续', exact: true })
  await proceed.click()
  await expect(form.getByRole('alert')).toContainText('请上传最终确认图片')
  expect(f.writes).toHaveLength(0)
  await form.getByLabel('上传合同确认图', { exact: true }).setInputFiles(confirmationPhoto)
  expect(await form.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
  f.failSave()
  await proceed.click()
  await expect(form.getByRole('button', { name: '查看待上传 最终确认.png', exact: true })).toBeVisible()
  expect(f.writes.map((write) => write.method)).toEqual(['PATCH'])
  const imageFields = form.getByRole('region', { name: '合同确认图', exact: true })
  for (const dismiss of await page.getByRole('button', { name: '关闭提示', exact: true }).all()) await dismiss.click()
  await imageFields.screenshot({ path: info.outputPath('final-image-fields.png') })
  f.holdRead()
  await proceed.click()
  await expect(proceed).toBeDisabled()
  await expect(form.getByLabel('上传合同确认图', { exact: true })).toBeDisabled()
  await expect(page.getByRole('button', { name: '保存资料', exact: true })).toBeDisabled()
  f.releaseRead()
  await expect(proceed).toHaveCount(0)
  expect(f.writes.map((write) => write.method)).toEqual(['PATCH', 'PATCH', 'POST'])
  expect(f.writes[0].body).toContain('name="finalConfirmationImages"')
})

async function openSupplier(page: Page, f: Awaited<ReturnType<typeof actionFixture>>) {
  await page.getByRole('button', { name: '提交 ' + f.record.businessId, exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '列表办理：跟单确认供应商', exact: true })
  const supplierSearch = dialog.getByRole('combobox', { name: '供应商', exact: true })
  await supplierSearch.fill('测试')
  await expect(dialog.getByRole('option', { name: '其他供应商', exact: true })).toHaveCount(0)
  await expect(dialog.getByRole('option', { name: '测试供应商', exact: true })).toBeVisible()
  await supplierSearch.fill('不存在的供应商')
  await expect(dialog.getByRole('status')).toHaveText('未找到供应商')
  await supplierSearch.fill('测试')
  await page.getByRole('option', { name: '测试供应商', exact: true }).click()
  await dialog.getByRole('button', { name: '报价员', exact: true }).click()
  await page.getByRole('option', { name: '新报价员' }).click()
  return dialog
}

test('supplier validates choices and submits directly', async ({ page }) => {
  const f = await actionFixture(page)
  const dialog = await openSupplier(page, f)
  await expect(dialog.getByRole('radio', { name: '是', exact: true })).toBeChecked()
  await expect(dialog.getByRole('radio', { name: '否', exact: true })).not.toBeChecked()
  const proceed = dialog.getByRole('button', { name: '确认并继续', exact: true })
  await proceed.click()
  await expect(dialog.getByRole('alert')).toContainText('跟单 SKU')
  await dialog.getByRole('textbox', { name: '跟单 SKU', exact: true }).fill('FOLLOW-NEW')
  await proceed.click()
  await expect(dialog.getByRole('alert')).toContainText('跟单生产要求')
  await dialog.getByRole('textbox', { name: '跟单生产要求', exact: true }).fill('按确认的材质和尺寸制作')
  await proceed.click()
  await expect(dialog).toHaveCount(0)
  expect(f.writes.map((write) => write.method)).toEqual(['PATCH', 'POST'])
  expect(JSON.parse(f.writes[1].body)).toMatchObject({ action: 'confirm_supplier', supplier: '测试供应商', quoterUnionId: 'quoter-new', needLaborConfirmation: true })
  await expect(page.locator('tbody tr').nth(5).locator('[data-production-field="laborFlow"]')).toContainText('是')
  await expect(page).toHaveURL(/\/production-orders$/)
})

test('missing saved product-image choice is saved by an authorized list operator before supplier confirmation', async ({ page }) => {
  const f = await actionFixture(page)
  f.record.orderType = '样品'
  Object.assign(f.record, { salesperson: f.record.handler, canEditSalesFields: true })
  Object.assign(f.payload, { workflowChoicesDeferred: true, orderQuantity: 1 })
  const drafts: Array<Record<string, unknown>> = []
  await page.route(`**/api/production-workspace/${f.record.id}/assignment-draft`, async (route) => {
    const input = route.request().postDataJSON() as Record<string, unknown>
    drafts.push(input)
    Object.assign(f.record, { orderType: input.orderType })
    Object.assign(f.payload, { orderQuantity: input.orderQuantity, needsProductImages: input.needsProductImages })
    f.failRead(true)
    return route.fulfill({ json: { saved: true } })
  })
  const dialog = await openSupplier(page, f)
  const next = dialog.getByRole('button', { name: '确认并继续', exact: true })
  await expect(next).toBeDisabled()
  const supplement = dialog.getByRole('region', { name: '补齐订单资料', exact: true })
  await expect(supplement).toContainText('是否需要提供产品影像')
  await supplement.getByRole('radiogroup', { name: '是否需要提供产品影像' }).getByRole('radio', { name: '不需要', exact: true }).click()
  await supplement.getByRole('button', { name: '保存订单资料', exact: true }).click()
  const retry = supplement.getByRole('button', { name: '重试刷新订单资料', exact: true })
  await expect(retry).toBeVisible()
  await expect(next).toBeDisabled()
  f.failRead(false)
  await retry.click()
  await expect(dialog.getByRole('region', { name: '补齐订单资料', exact: true })).toHaveCount(0)
  await expect(dialog.getByRole('region', { name: '订单资料', exact: true })).toContainText('是否需要提供产品影像不需要')
  await expect(next).toBeEnabled()
  expect(drafts).toEqual([{ inline: true, orderType: '样品', orderQuantity: 1, needsProductImages: false }])
})

test('legacy public and personal layouts reveal the missing image choice next to quantity before supplier confirmation', async ({ page }, info) => {
  const f = await actionFixture(page)
  const columns = { order: ['sku', 'orderType', 'orderQuantity', 'remark', 'needsProductImages'], visible: ['sku', 'orderType', 'orderQuantity'], frozen: ['sku'], widths: {} }
  const state = { ...columns, query: 'SC98', status: 'supplier', category: '', filters: [], sort: null, pageSize: 10 }
  await page.route('**/api/production-workspace/public-columns', route => route.fulfill({ json: { columns } }))
  await page.route('**/api/production-workspace/personal-views', route => route.fulfill({ json: { views: [{ id: 'old', name: '旧跟单视图', state }] } }))
  f.record.orderType = '样品'
  Object.assign(f.record, { salesperson: f.record.handler, orderQuantity: '0', supplierMissingDetails: ['是否需要提供产品影像'] })
  Object.assign(f.payload, { workflowChoicesDeferred: true, orderQuantity: 0 })
  await page.reload()
  const table = page.locator('.production-workspace-table')
  const choice = table.getByRole('columnheader', { name: /需产品影像/ })
  const quantity = table.getByRole('columnheader', { name: /下单数量/ })
  await expect(choice).toBeVisible()
  await expect(quantity.locator('xpath=following-sibling::*[1]')).toContainText('需产品影像')
  await expect(table.getByRole('columnheader', { name: /业务备注/ })).toHaveCount(0)
  const missing = table.locator('tbody tr').nth(5).locator('[data-production-field="needsProductImages"]')
  await expect(missing).toContainText('未选择')
  await expect(missing.getByRole('checkbox')).toHaveCount(0)
  await expect(table.locator('tbody tr').nth(5).locator('[data-production-field="orderQuantity"]')).toContainText('0')
  await page.getByRole('button', { name: '旧跟单视图', exact: true }).click()
  await expect(choice).toBeVisible()
  await expect(page.getByRole('textbox', { name: '搜索', exact: true })).toHaveValue('SC98')
  await expect(missing).toContainText('未选择')
  await page.getByRole('button', { name: '提交 ' + f.record.businessId, exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '列表办理：跟单确认供应商', exact: true })
  const details = dialog.getByRole('region', { name: '订单资料', exact: true })
  await expect(details).toContainText('是否需要提供产品影像未选择')
  await expect(details).toContainText('下单数量0')
  await expect(dialog.getByRole('button', { name: '确认并继续', exact: true })).toBeDisabled()
  await details.screenshot({ path: info.outputPath('supplier-required-fields.png') })
})

test('failed workflow submission keeps supplier selections and retries without repeating saved fields', async ({ page }) => {
  const f = await actionFixture(page)
  f.failAction()
  const dialog = await openSupplier(page, f)
  await dialog.getByRole('textbox', { name: '跟单 SKU', exact: true }).fill('RETRY-SKU')
  await dialog.getByRole('textbox', { name: '跟单生产要求', exact: true }).fill('重试保留要求')
  await dialog.getByRole('radio', { name: '是', exact: true }).check()
  const proceed = dialog.getByRole('button', { name: '确认并继续', exact: true })
  await proceed.click()
  await expect(dialog.getByRole('alert')).toContainText('资料已保存')
  await expect(dialog.getByRole('combobox', { name: '供应商', exact: true })).toHaveValue('测试供应商')
  await expect(dialog.getByRole('radio', { name: '是', exact: true })).toBeChecked()
  await proceed.click()
  await expect(dialog).toHaveCount(0)
  expect(f.writes.map((write) => write.method)).toEqual(['PATCH', 'POST', 'POST'])
})

test('CAD uploads are validated, confirmed, saved once and retained after an action failure', async ({ page }) => {
  const f = await actionFixture(page, 'submit_cad', '待提交CAD')
  await page.getByRole('button', { name: '提交 ' + f.record.businessId, exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '列表办理：跟单提交CAD图', exact: true })
  const proceed = dialog.getByRole('button', { name: '提交CAD图', exact: true })
  await proceed.click()
  await expect(dialog.getByRole('alert')).toContainText('上传CAD图')
  await dialog.locator('input[type="file"]').setInputFiles({ name: 'cad.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.7 test') })
  f.failAction()
  await proceed.click()
  await expect.poll(() => f.writes.length).toBe(2)
  expect(f.writes.map((write) => write.method)).toEqual(['PATCH', 'POST'])
  await expect(dialog.getByRole('alert')).toContainText('资料已保存')
  // The focused action dialog no longer repeats the saved attachment gallery.
  // Verify the saved file and retry only the workflow action, without another upload.
  expect(f.detail.cadImages).toEqual([{ name: 'cad.pdf', contentType: 'application/pdf', url: '/test.pdf' }])
  await expect(dialog.locator('input[type="file"]')).toHaveValue('')
  await proceed.click()
  await expect(dialog).toHaveCount(0)
  expect(f.writes.map((write) => write.method)).toEqual(['PATCH', 'POST', 'POST'])
})

test('CAD already on the production order is shown and can be submitted without uploading it again', async ({ page }) => {
  const f = await actionFixture(page, 'submit_cad', '待提交CAD')
  f.detail.cadImages = [{ name: 'existing-cad.png', contentType: 'image/png', url: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j7mQAAAAASUVORK5CYII=' }]
  await page.getByRole('button', { name: '提交 ' + f.record.businessId, exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '列表办理：跟单提交CAD图', exact: true })
  await expect(dialog.getByRole('region', { name: '当前CAD图', exact: true }).getByRole('button', { name: '放大查看 existing-cad.png', exact: true })).toBeVisible()
  await expect(dialog.getByText('可直接提交当前CAD图；上传新文件后会替换当前版本。', { exact: true })).toBeVisible()
  await dialog.getByRole('button', { name: '提交CAD图', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  expect(f.writes).toHaveLength(1)
  expect(f.writes[0]?.method).toBe('POST')
  expect(JSON.parse(f.writes[0]!.body)).toMatchObject({ action: 'submit_cad' })
})

test('permissions are rechecked immediately before submission and block all writes', async ({ page }) => {
  const f = await actionFixture(page, 'confirm_void', '待确认作废')
  await page.getByRole('button', { name: '作废 ' + f.record.businessId, exact: true }).click()
  const confirmButton = page.getByRole('button', { name: '确认作废生产单', exact: true })
  await expect(confirmButton).toBeVisible()
  await expect(confirmButton).toBeDisabled()
  await page.getByRole('dialog').locator('input[type="file"][accept="image/*"]').setInputFiles({
    name: 'supplier-confirm.png',
    mimeType: 'image/png',
    buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j7mQAAAAASUVORK5CYII=', 'base64'),
  })
  await expect(confirmButton).toBeEnabled()
  f.deny()
  await confirmButton.click()
  await expect(page.getByRole('alert').filter({ hasText: '环节或权限已变化' })).toBeVisible()
  expect(f.writes).toHaveLength(0)
})

test('read failure preserves entered fields and forbids submission until latest data can be read', async ({ page }, testInfo) => {
  const f = await actionFixture(page, 'confirm_cad', '待确认CAD')
  await page.getByRole('button', { name: '提交 ' + f.record.businessId, exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '列表办理：业务确认CAD图', exact: true })
  const outcomes = dialog.getByRole('group', { name: '处理结果', exact: true })
  await expect(dialog.getByRole('region', { name: '当前办理依据' })).toHaveCount(0)
  await expect(outcomes).toBeInViewport()
  await expect(outcomes.getByRole('button')).toHaveCount(2)
  await outcomes.getByRole('button', { name: '重画', exact: true }).click()
  await expect(outcomes.getByRole('button', { name: '重画', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await dialog.getByRole('textbox', { name: '原因', exact: true }).fill('请修正尺寸')
  await page.screenshot({ path: testInfo.outputPath('cad-reference-decision.png') })
  f.failRead(true)
  await dialog.getByRole('button', { name: '提交：重画', exact: true }).click()
  await expect(dialog.getByRole('alert')).toBeVisible()
  await expect(dialog.getByRole('textbox', { name: '原因', exact: true })).toHaveValue('请修正尺寸')
  expect(f.writes).toHaveLength(0)
  f.failRead(false)
  await dialog.getByRole('button', { name: '提交：重画', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  expect(JSON.parse(f.writes[0].body)).toMatchObject({ action: 'confirm_cad', cadResult: '重画', reason: '请修正尺寸' })
})

test('supplier action opens a list form, validates required data and confirms before writing', async ({ page }, testInfo) => {
  const f = await actionFixture(page)
  await page.getByRole('button', { name: '提交 ' + f.record.businessId, exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '列表办理：跟单确认供应商', exact: true })
  await expect(dialog).toBeVisible()
  const laborReview = dialog.getByRole('radiogroup', { name: '需要工费审核', exact: true })
  await expect(laborReview.getByRole('radio')).toHaveCount(2)
  await expect(laborReview.getByRole('radio', { name: '是', exact: true })).toBeChecked()
  await expect(laborReview.getByRole('radio', { name: '否', exact: true })).not.toBeChecked()
  await laborReview.getByRole('radio', { name: '否', exact: true }).click()
  await expect(laborReview.getByRole('radio', { name: '否', exact: true })).toBeChecked()
  await page.screenshot({ path: testInfo.outputPath('labor-review-yes-no.png') })
  await expect(page).toHaveURL(/\/production-orders$/)
  expect(f.writes).toHaveLength(0)
  await dialog.getByRole('button', { name: '确认并继续', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('供应商')
  expect(f.writes).toHaveLength(0)
})

test('a stale or unauthorized current stage never offers submission', async ({ page }) => {
  const f = await actionFixture(page)
  f.deny()
  await page.getByRole('button', { name: '提交 ' + f.record.businessId, exact: true }).click()
  await expect(page.getByRole('alert').filter({ hasText: '环节或权限已变化' })).toBeVisible()
  await expect(page.getByRole('button', { name: '确认并继续', exact: true })).toHaveCount(0)
  expect(f.writes).toHaveLength(0)
})

for (const orderType of ['大货', '样品']) {
  test(`assignment places confirmation choices above quantity and follower for ${orderType}`, async ({ page }, testInfo) => {
    const f = await actionFixture(page, 'confirm_order', '待指派跟单员')
    f.record.orderType = orderType
    await page.reload()
    await collapseComments(page)
    await page.getByRole('button', { name: '提交 ' + f.record.businessId, exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '列表办理：业务指派跟单', exact: true })
    const cad = dialog.getByRole('radiogroup', { name: '需要确认CAD图', exact: true })
    const images = dialog.getByRole('radiogroup', { name: '是否需要提供产品影像', exact: true })
    const mold = dialog.getByRole('radiogroup', { name: '需要确认版种', exact: true })
    const quantity = dialog.getByRole('spinbutton', { name: '下单数量', exact: true })
    const handler = dialog.getByRole('button', { name: '跟单员', exact: true })
    await expect(cad).toBeVisible()
    await expect(images).toBeVisible()
    await expect(quantity).toBeVisible()
    await expect(handler).toBeVisible()
    const cadBox = (await cad.boundingBox())!
    const imagesBox = (await images.boundingBox())!
    const quantityBox = (await quantity.boundingBox())!
    const handlerBox = (await handler.boundingBox())!
    expect(cadBox.y + cadBox.height).toBeLessThan(quantityBox.y)
    expect(Math.abs(cadBox.y - imagesBox.y)).toBeLessThan(4)
    expect(cadBox.x + cadBox.width).toBeLessThanOrEqual(imagesBox.x)
    expect(imagesBox.y + imagesBox.height).toBeLessThan(handlerBox.y)
    expect(Math.abs(quantityBox.y - handlerBox.y)).toBeLessThan(4)
    if (orderType === '大货') {
      await expect(mold).toBeVisible()
      const moldBox = (await mold.boundingBox())!
      expect(cadBox.y + cadBox.height).toBeLessThan(moldBox.y)
      expect(moldBox.y + moldBox.height).toBeLessThan(handlerBox.y)
    } else {
      await expect(mold).toHaveCount(0)
    }
    await page.screenshot({ path: testInfo.outputPath('assignment-row-order.png') })
    expect(f.writes).toHaveLength(0)
  })
}

test('assignment validates deferred CAD and mold choices and submits the selected follower', async ({ page }) => {
  const f = await actionFixture(page, 'confirm_order', '待指派跟单员')
  Object.assign(f.payload, { workflowChoicesDeferred: true })
  await page.getByRole('button', { name: '提交 ' + f.record.businessId, exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '列表办理：业务指派跟单', exact: true })
  const proceed = dialog.getByRole('button', { name: '确认', exact: true })
  await proceed.click()
  await expect(dialog.getByRole('alert')).toContainText('CAD')
  await dialog.getByRole('radiogroup', { name: '需要确认CAD图', exact: true }).getByRole('radio', { name: '不需要', exact: true }).click()
  await proceed.click()
  await expect(dialog.getByRole('alert')).toContainText('是否需要提供产品影像')
  expect(f.writes).toHaveLength(0)
  await dialog.getByRole('radiogroup', { name: '是否需要提供产品影像', exact: true }).getByRole('radio', { name: '不需要', exact: true }).click()
  await proceed.click()
  await expect(dialog.getByRole('alert')).toContainText('版种')
  await dialog.getByRole('radiogroup', { name: '需要确认版种', exact: true }).getByRole('radio', { name: '需要', exact: true }).click()
  await dialog.getByRole('button', { name: '跟单员', exact: true }).click()
  await page.getByRole('option', { name: '新跟单员' }).click()
  await proceed.click()
  await expect(dialog).toHaveCount(0)
  expect(JSON.parse(f.writes[0].body)).toMatchObject({ action: 'confirm_order', handlerId: 'follower-new', needsCadConfirmation: false, needsProductImages: false, needsMold: true })
})

test('sample confirmation requires a valid bulk quantity before creating bulk', async ({ page }) => {
  const f = await actionFixture(page, 'confirm_sample', '待确认样品')
  f.record.orderType = '样品'
  await page.reload()
  await collapseComments(page)
  await page.getByRole('button', { name: '提交 ' + f.record.businessId, exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '列表办理：业务确认样品', exact: true })
  await dialog.getByRole('combobox', { name: '处理结果', exact: true }).selectOption('确认做大货')
  const quantity = dialog.getByRole('spinbutton', { name: '大货数量', exact: true })
  const submit = dialog.getByRole('button', { name: '提交：转做大货', exact: true })
  await quantity.fill('0')
  await submit.click()
  await expect(dialog.getByRole('alert')).toContainText('大于 0')
  expect(f.writes).toHaveLength(0)
  await quantity.fill('30')
  await dialog.getByRole('radiogroup', { name: '需要确认版种', exact: true }).getByRole('radio', { name: '不需要', exact: true }).click()
  await submit.click()
  await expect(dialog.getByRole('alert')).toContainText('产品影像')
  expect(f.writes).toHaveLength(0)
  await dialog.getByRole('radiogroup', { name: '是否需要提供产品影像', exact: true }).getByRole('radio', { name: '需要', exact: true }).click()
  await submit.click()
  await expect(dialog).toHaveCount(0)
  expect(JSON.parse(f.writes[0].body)).toMatchObject({ action: 'confirm_sample', sampleResult: '确认做大货', orderQuantity: 30, needsMold: false, needsProductImages: true })
})

test('bulk confirmation returns wrong media to the follower and requires a reason', async ({ page }) => {
  const f = await actionFixture(page, 'confirm_sample', '待确认样品')
  Object.assign(f.record, { orderType: '大货', needsProductImages: true })
  Object.assign(f.payload, { needsProductImages: true })
  await page.reload()
  await collapseComments(page)
  await page.getByRole('button', { name: '提交 ' + f.record.businessId, exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '列表办理：业务确认大货', exact: true })
  const outcomes = dialog.getByRole('group', { name: '处理结果', exact: true })
  await expect(outcomes.getByRole('button')).toHaveCount(2)
  await outcomes.getByRole('button', { name: '退回重交影像', exact: true }).click()
  await dialog.getByRole('button', { name: '提交：退回重交影像', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('原因')
  expect(f.writes).toHaveLength(0)
  await dialog.getByRole('textbox', { name: '退回原因', exact: true }).fill('影像不是本单产品')
  await dialog.getByRole('button', { name: '提交：退回重交影像', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  expect(JSON.parse(f.writes[0]!.body)).toMatchObject({ action: 'confirm_sample', sampleResult: '退回重交影像', reason: '影像不是本单产品' })
})

test('remake return distinguishes rework from ending the flow and requires a return reason', async ({ page }) => {
  const f = await actionFixture(page, 'confirm_remake', '待重新做判断')
  await page.getByRole('button', { name: '提交 ' + f.record.businessId, exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '列表办理：跟单确认是否重做', exact: true })
  const outcomes = dialog.getByRole('group', { name: '处理结果', exact: true })
  await expect(dialog.getByRole('region', { name: '当前办理依据' })).toHaveCount(0)
  await expect(outcomes.getByRole('button')).toHaveCount(2)
  await outcomes.getByRole('button', { name: '退回返工', exact: true }).click()
  await expect(dialog.getByText('原单进入「跟单提交产品影像」', { exact: false })).toBeVisible()
  expect(f.writes).toHaveLength(0)
  await outcomes.getByRole('button', { name: '退货并终止', exact: true }).click()
  await dialog.getByRole('button', { name: '提交：退货并终止', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('原因')
  await dialog.getByRole('textbox', { name: '原因', exact: true }).fill('供应商无法重做')
  await dialog.getByRole('button', { name: '提交：退货并终止', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  expect(JSON.parse(f.writes[0].body)).toMatchObject({ action: 'confirm_remake', remakeResult: '确认退货', reason: '供应商无法重做' })
})

for (const [action, status, label] of [['submit_sample_photos', '待提交样品图', '跟单提交产品影像'], ['submit_mold_photos', '待提交模具影像', '跟单提交版种影像']]) {
  test(label + ' retains the mobile submission requirement', async ({ page }) => {
    const f = await actionFixture(page, action, status)
    await page.getByRole('button', { name: '提交 ' + f.record.businessId, exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '列表办理：' + label, exact: true })
    await dialog.getByRole('button', { name: '提交影像', exact: true }).click()
    await expect(dialog.getByRole('alert')).toContainText('手机')
    expect(f.writes).toHaveLength(0)
  })
}

test('unsaved table edits offer saving before list actions and preserve the draft on return', async ({ page }) => {
  const f = await actionFixture(page)
  f.record.followerSku = 'FOLLOW-6'
  await page.reload()
  await collapseComments(page)
  const input = await edit(page, 'followerSku', 5)
  await input.fill('UNSAVED-FOLLOWER')
  await input.press('Enter')
  const action = page.getByRole('button', { name: '提交 ' + f.record.businessId, exact: true })
  await expect(action).toBeEnabled()
  await action.click()
  const guard = page.getByRole('dialog', { name: '办理前保存业务数据', exact: true })
  await expect(guard.getByRole('button', { name: '保存后继续办理', exact: true })).toBeVisible()
  await guard.getByRole('button', { name: '返回编辑', exact: true }).click()
  await expect(page.getByRole('region', { name: '业务数据保存' })).toContainText('已修改 1 张生产单、1 个字段')
  expect(f.writes).toHaveLength(0)
})

test('reopening an action starts with freshly read fields rather than the previous dialog cache', async ({ page }) => {
  const f = await actionFixture(page)
  const button = page.getByRole('button', { name: '提交 ' + f.record.businessId, exact: true })
  await button.click()
  const dialog = page.getByRole('dialog', { name: '列表办理：跟单确认供应商', exact: true })
  await expect(dialog.getByRole('textbox', { name: '跟单 SKU', exact: true })).toHaveValue('')
  await dialog.getByRole('button', { name: '关闭办理弹窗', exact: true }).click()
  f.payload.followerSku = 'UPDATED-SKU'
  await button.click()
  await expect(dialog.getByRole('textbox', { name: '跟单 SKU', exact: true })).toHaveValue('UPDATED-SKU')
  expect(f.writes).toHaveLength(0)
})


test('void confirmation reads its reason in the dialog and offers retry on a failed read', async ({ page }) => {
  const f = await actionFixture(page, 'confirm_void', '待确认作废')
  let failed = true
  await page.route('**/api/production-workspace/' + f.record.id + '/comments', (route) => failed
    ? route.fulfill({ status: 503, json: { error: 'service_unavailable' } })
    : route.fulfill({ json: { comments: [{ id: 'void-request', body: '尺寸偏差，申请整单作废', approvalAction: 'void', withdrawnAt: null }] } }))
  await page.getByRole('button', { name: '作废 ' + f.record.businessId, exact: true }).click()
  const context = page.getByRole('region', { name: '申请原因' })
  await expect(context).toContainText('读取失败')
  failed = false
  await context.getByRole('button', { name: '重试', exact: true }).click()
  await expect(context).toContainText('尺寸偏差，申请整单作废')
  expect(f.writes).toHaveLength(0)
})


test('mold confirmation shows submitted media, retries failures and only continues to follower product media', async ({ page }, testInfo) => {
  const f = await actionFixture(page, 'confirm_mold', '待确认模具影像')
  const video = await readFile(new URL('./fixtures/mold-preview.webm', import.meta.url))
  await page.route('**/mock-mold.webm', (route) => route.fulfill({ contentType: 'video/webm', body: video }))
  await page.route('**/mock-mold.png', (route) => route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="96"><rect width="120" height="96" fill="#edf6f3"/><circle cx="60" cy="48" r="29" fill="none" stroke="#b69c50" stroke-width="9"/></svg>' }))
  f.detail.moldImages = [
    { fileToken: 'mold-photo', name: 'mold.png', contentType: 'image/png', url: '/mock-mold.png' },
    { fileToken: 'mold-video', name: 'mold.webm', contentType: 'video/webm', url: '/mock-mold.webm' },
  ]
  await page.getByRole('button', { name: '提交 ' + f.record.businessId, exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '列表办理：业务确认版种影像', exact: true })
  const reference = dialog.getByRole('region', { name: '版种影像确认', exact: true })
  await expect(reference.getByRole('button', { name: '查看版种影像 mold.png', exact: true })).toBeVisible()
  await expect.poll(() => reference.getByRole('img', { name: 'mold.png', exact: true }).evaluate((element: HTMLImageElement) => element.naturalWidth)).toBeGreaterThan(0)
  await page.screenshot({ path: testInfo.outputPath('mold-confirmation-reference.png') })
  await reference.getByRole('button', { name: '查看版种影像 mold.webm', exact: true }).click()
  const preview = page.getByRole('dialog', { name: '版种影像', exact: true })
  await expect(preview.locator('video')).toBeVisible()
  await expect.poll(() => preview.locator('video').evaluate((element: HTMLVideoElement) => element.readyState)).toBeGreaterThanOrEqual(2)
  await preview.getByRole('button', { name: '关闭版种影像预览' }).click()
  await expect(dialog.getByRole('group', { name: '处理结果' })).toHaveCount(0)
  await expect(dialog.getByRole('button', { name: /退回|退货|重画/ })).toHaveCount(0)
  await expect(dialog.getByText(/跟单提交产品影像.*跟单员/)).toBeVisible()
  expect(f.writes).toHaveLength(0)
  f.failAction()
  await dialog.getByRole('button', { name: '确认版种影像', exact: true }).click()
  await expect(dialog.getByRole('alert')).toBeVisible()
  await expect(reference).toBeVisible()
  await dialog.getByRole('button', { name: '确认版种影像', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  expect(f.writes.map((write) => write.method)).toEqual(['POST', 'POST'])
  for (const write of f.writes) expect(JSON.parse(write.body)).toEqual({ action: 'confirm_mold' })
  await expect(page.locator('tbody tr').nth(5).locator('[data-production-field="status"]')).toContainText('跟单提交产品影像')
})

test('mold confirmation rechecks authorization and blocks stale submissions', async ({ page }) => {
  const f = await actionFixture(page, 'confirm_mold', '待确认模具影像')
  await page.getByRole('button', { name: '提交 ' + f.record.businessId, exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '列表办理：业务确认版种影像', exact: true })
  await expect(dialog.getByRole('button', { name: '确认版种影像', exact: true })).toBeVisible()
  f.deny()
  await dialog.getByRole('button', { name: '确认版种影像', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('环节或权限已变化')
  expect(f.writes).toHaveLength(0)
})

test('no-media product step prompts direct inbound on desktop list dialog and detail confirmation', async ({ page }) => {
  const f = await actionFixture(page, 'submit_sample_photos', '待提交样品图')
  Object.assign(f.record, { orderType: '样品', needsProductImages: false })
  Object.assign(f.payload, { needsProductImages: false })
  await page.reload()
  await collapseComments(page)

  await page.getByRole('button', { name: '提交 ' + f.record.businessId, exact: true }).click()
  const listDialog = page.getByRole('dialog', { name: '列表办理：跟单直接入库', exact: true })
  await expect(listDialog).toContainText('无需提交产品影像，将直接入库')
  await listDialog.getByRole('button', { name: '确认直接入库', exact: true }).click()
  await expect(listDialog).toHaveCount(0)
  expect(f.writes.map((write) => JSON.parse(write.body))).toEqual([{ action: 'submit_sample_photos' }])

  // Now verify detail actions (used in mobile detail, relationship modal and field panel) require explicit confirmation dialog before submitting.
  f.writes.length = 0
  Object.assign(f.record, { actions: ['submit_sample_photos'], status: '待提交样品图', orderType: '样品', needsProductImages: false })
  await page.addInitScript(() => Object.defineProperty(navigator, 'userAgent', { configurable: true, value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile' }))
  await page.route(new RegExp('/api/production-workspace/' + f.record.businessId + '(/actions|/comments)?$'), async (route) => {
    const req = route.request()
    if (req.url().endsWith('/comments')) return route.fulfill({ json: { comments: [] } })
    if (req.method() === 'GET') return route.fulfill({ json: { ...f.record, actions: ['submit_sample_photos'], canEditFollowerFields: true, payload: f.payload, ...f.detail } })
    f.writes.push({ method: req.method(), body: req.postData() || '' })
    Object.assign(f.record, { actions: [], status: '已完成', sampleResult: '入库发货', shipped: '已发货' })
    return route.fulfill({ json: { ok: true } })
  })
  await page.goto('/production-orders/' + encodeURIComponent(f.record.businessId))
  const directBtn = page.getByRole('button', { name: '直接入库', exact: true })
  await expect(directBtn).toBeVisible()
  await directBtn.click()
  expect(f.writes).toHaveLength(0)
  const confirmDialog = page.getByRole('dialog', { name: '确认直接入库', exact: true })
  await expect(confirmDialog).toContainText('无需提交产品影像，将直接入库')
  await confirmDialog.getByRole('button', { name: '取消', exact: true }).click()
  await expect(confirmDialog).toHaveCount(0)
  expect(f.writes).toHaveLength(0)

  await directBtn.click()
  await page.getByRole('dialog', { name: '确认直接入库', exact: true }).getByRole('button', { name: '确认直接入库', exact: true }).click()
  await expect(page.getByRole('dialog', { name: '确认直接入库', exact: true })).toHaveCount(0)
  expect(f.writes.map((write) => JSON.parse(write.body))).toEqual([{ action: 'submit_sample_photos' }])
})
