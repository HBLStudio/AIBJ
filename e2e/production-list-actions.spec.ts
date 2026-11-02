import { expect, test, type Page } from '@playwright/test'
import { collapseComments, edit, fixture } from './production-table-fixture'

async function actionFixture(page: Page, action = 'confirm_supplier', status = '待确认供应商') {
  const f = await fixture(page, 'order_follower', true)
  const record = f.records[5]
  Object.assign(record, { actions: [action], status, followerSku: '', followerRequirements: '' })
  let denied = false
  let fail = false
  let readFails = false
  const payload: Record<string, unknown> = { followerSku: '', followerRequirements: '' }
  const detail: Record<string, unknown> = { cadImages: [], sampleImages: [], moldImages: [] }
  const writes: Array<{ method: string; body: string }> = []
  await page.route(new RegExp('/api/production-workspace/' + record.id + '(/actions)?$'), async (route) => {
    const req = route.request()
    if (req.method() === 'GET') return readFails ? route.fulfill({ status: 503, json: { error: 'service_unavailable' } }) : route.fulfill({ json: { ...record, actions: denied ? [] : [action], canEditFollowerFields: true, payload, ...detail } })
    writes.push({ method: req.method(), body: req.postData() || '' })
    if (req.method() === 'PATCH') {
      // Multipart payload is saved before the workflow action.
      const match = req.postData()?.match(/name="payload"\r\n\r\n([^\r]+)/)
      if (match) Object.assign(payload, JSON.parse(match[1]))
      const file = req.postData()?.match(/name="cadImages"; filename="([^"]+)"/)
      if (file) detail.cadImages = [{ name: file[1], contentType: 'application/pdf', url: '/test.pdf' }]
      return route.fulfill({ json: { saved: true } })
    }
    if (fail) { fail = false; return route.fulfill({ status: 503, json: { error: 'service_unavailable' } }) }
    Object.assign(record, { actions: [], status: '工费确认中', laborFlow: '是' })
    return route.fulfill({ json: { ok: true } })
  })
  await page.reload()
  await collapseComments(page)
  return { ...f, record, writes, payload, detail, deny: () => { denied = true }, failRead: (value: boolean) => { readFails = value }, failAction: () => { fail = true } }
}

async function openSupplier(page: Page, f: Awaited<ReturnType<typeof actionFixture>>) {
  await page.getByRole('button', { name: '提交 ' + f.record.businessId, exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '列表办理：跟单确认供应商', exact: true })
  await dialog.getByRole('combobox', { name: '供应商', exact: true }).click()
  await page.getByRole('option', { name: '测试供应商', exact: true }).click()
  await dialog.getByRole('button', { name: '报价员', exact: true }).click()
  await page.getByRole('option', { name: '新报价员' }).click()
  return dialog
}

test('supplier requires an explicit labor choice and follower data; cancel never writes and final confirmation saves', async ({ page }) => {
  const f = await actionFixture(page)
  const dialog = await openSupplier(page, f)
  const proceed = dialog.getByRole('button', { name: '确认并继续', exact: true })
  await proceed.click()
  await expect(dialog.getByRole('alert')).toContainText('是否需要工费审核')
  await dialog.getByRole('radio', { name: '否', exact: true }).check()
  await dialog.getByRole('textbox', { name: '跟单 SKU', exact: true }).fill('FOLLOW-NEW')
  await proceed.click()
  await expect(dialog.getByRole('alert')).toContainText('跟单生产要求')
  await dialog.getByRole('textbox', { name: '跟单生产要求', exact: true }).fill('按确认的材质和尺寸制作')
  await proceed.click()
  await expect(dialog.getByRole('alert')).toContainText('仅易发配件或 K 金订单')
  await dialog.getByRole('radio', { name: '是', exact: true }).check()
  await page.screenshot({ path: test.info().outputPath('supplier-form.png') })
  await proceed.click()
  const confirm = page.getByRole('dialog', { name: '确认提交当前环节', exact: true })
  await expect(confirm).toContainText('测试供应商；是否需要工费审核：是')
  expect(f.writes).toHaveLength(0)
  await confirm.getByRole('button', { name: '取消', exact: true }).click()
  await expect(dialog.getByRole('textbox', { name: '跟单 SKU', exact: true })).toHaveValue('FOLLOW-NEW')
  expect(f.writes).toHaveLength(0)
  await proceed.click()
  await confirm.getByRole('button', { name: '确认提交', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  expect(f.writes.map((write) => write.method)).toEqual(['PATCH', 'POST'])
  expect(JSON.parse(f.writes[1].body)).toMatchObject({ action: 'confirm_supplier', supplier: '测试供应商', quoterUnionId: 'quoter-new', needLaborConfirmation: true })
  await expect(page.locator('tbody tr').nth(5).locator('[data-production-field="laborFlow"]')).toContainText('是')
  await expect(page).toHaveURL(/\/production-orders$/)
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
  await page.getByRole('button', { name: '确认提交', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('资料已保存')
  await expect(dialog.getByRole('combobox', { name: '供应商', exact: true })).toHaveValue('测试供应商')
  await expect(dialog.getByRole('radio', { name: '是', exact: true })).toBeChecked()
  await proceed.click()
  await page.getByRole('button', { name: '确认提交', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  expect(f.writes.map((write) => write.method)).toEqual(['PATCH', 'POST', 'POST'])
})

test('CAD uploads are validated, confirmed, saved once and retained after an action failure', async ({ page }) => {
  const f = await actionFixture(page, 'submit_cad', '待提交CAD')
  await page.getByRole('button', { name: '提交 ' + f.record.businessId, exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '列表办理：跟单提交CAD', exact: true })
  const proceed = dialog.getByRole('button', { name: '校验并继续', exact: true })
  await proceed.click()
  await expect(dialog.getByRole('alert')).toContainText('上传 CAD')
  await dialog.locator('input[type="file"]').setInputFiles({ name: 'cad.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.7 test') })
  await proceed.click()
  expect(f.writes).toHaveLength(0)
  f.failAction()
  await page.getByRole('button', { name: '确认提交', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('资料已保存')
  await expect(dialog.getByRole('link', { name: 'cad.pdf', exact: true })).toBeVisible()
  await proceed.click()
  await page.getByRole('button', { name: '确认提交', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  expect(f.writes.map((write) => write.method)).toEqual(['PATCH', 'POST', 'POST'])
})

test('permissions are rechecked after final confirmation and block all writes', async ({ page }) => {
  const f = await actionFixture(page, 'confirm_void', '待确认作废')
  await page.getByRole('button', { name: '作废 ' + f.record.businessId, exact: true }).click()
  await page.getByRole('button', { name: '校验并继续', exact: true }).click()
  await expect(page.getByRole('dialog', { name: '确认作废', exact: true })).toContainText('作废并结束流程')
  f.deny()
  await page.getByRole('button', { name: '确认作废', exact: true }).click()
  await expect(page.getByRole('alert').filter({ hasText: '环节或权限已变化' })).toBeVisible()
  expect(f.writes).toHaveLength(0)
})

test('read failure preserves entered fields and forbids submission until latest data can be read', async ({ page }) => {
  const f = await actionFixture(page, 'confirm_cad', '待确认CAD')
  await page.getByRole('button', { name: '提交 ' + f.record.businessId, exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '列表办理：业务确认CAD', exact: true })
  await dialog.getByRole('combobox', { name: '处理结果', exact: true }).selectOption('重画')
  await dialog.getByRole('textbox', { name: '原因', exact: true }).fill('请修正尺寸')
  f.failRead(true)
  await dialog.getByRole('button', { name: '校验并继续', exact: true }).click()
  await expect(dialog.getByRole('alert')).toBeVisible()
  await expect(dialog.getByRole('textbox', { name: '原因', exact: true })).toHaveValue('请修正尺寸')
  expect(f.writes).toHaveLength(0)
  f.failRead(false)
  await dialog.getByRole('button', { name: '校验并继续', exact: true }).click()
  await expect(page.getByRole('dialog', { name: '确认提交当前环节', exact: true })).toContainText('请修正尺寸')
})

test('supplier action opens a list form, validates required data and confirms before writing', async ({ page }, testInfo) => {
  const f = await actionFixture(page)
  await page.getByRole('button', { name: '提交 ' + f.record.businessId, exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '列表办理：跟单确认供应商', exact: true })
  await expect(dialog).toBeVisible()
  const laborReview = dialog.getByRole('radiogroup', { name: '需要工费审核', exact: true })
  await expect(laborReview.getByRole('radio')).toHaveCount(2)
  await expect(laborReview.getByRole('radio', { name: '是', exact: true })).not.toBeChecked()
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
    const cad = dialog.getByRole('radiogroup', { name: '需要确认 CAD', exact: true })
    const mold = dialog.getByRole('radiogroup', { name: '需要确认模具', exact: true })
    const quantity = dialog.getByRole('spinbutton', { name: '下单数量', exact: true })
    const handler = dialog.getByRole('button', { name: '跟单员', exact: true })
    await expect(cad).toBeVisible()
    await expect(quantity).toBeVisible()
    await expect(handler).toBeVisible()
    const cadBox = (await cad.boundingBox())!
    const quantityBox = (await quantity.boundingBox())!
    const handlerBox = (await handler.boundingBox())!
    expect(cadBox.y + cadBox.height).toBeLessThan(quantityBox.y)
    expect(Math.abs(quantityBox.y - handlerBox.y)).toBeLessThan(4)
    if (orderType === '大货') {
      await expect(mold).toBeVisible()
      const moldBox = (await mold.boundingBox())!
      expect(Math.abs(cadBox.y - moldBox.y)).toBeLessThan(4)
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
  await dialog.getByRole('radiogroup', { name: '需要确认 CAD', exact: true }).getByRole('radio', { name: '不需要', exact: true }).click()
  await proceed.click()
  await expect(dialog.getByRole('alert')).toContainText('模具')
  await dialog.getByRole('radiogroup', { name: '需要确认模具', exact: true }).getByRole('radio', { name: '需要', exact: true }).click()
  await dialog.getByRole('button', { name: '跟单员', exact: true }).click()
  await page.getByRole('option', { name: '新跟单员' }).click()
  await proceed.click()
  expect(f.writes).toHaveLength(0)
  await page.getByRole('button', { name: '确认提交', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  expect(JSON.parse(f.writes[0].body)).toMatchObject({ action: 'confirm_order', handlerId: 'follower-new', needsCadConfirmation: false, needsMold: true })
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
  await quantity.fill('0')
  await dialog.getByRole('button', { name: '校验并继续', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('大于 0')
  await quantity.fill('30')
  await dialog.getByRole('button', { name: '校验并继续', exact: true }).click()
  await expect(page.getByRole('dialog', { name: '确认提交当前环节', exact: true })).toContainText('大货数量：30')
  expect(f.writes).toHaveLength(0)
  await page.getByRole('button', { name: '确认提交', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  expect(JSON.parse(f.writes[0].body)).toMatchObject({ action: 'confirm_sample', sampleResult: '确认做大货', orderQuantity: 30 })
})

test('remake return requires a reason and confirms the irreversible outcome', async ({ page }) => {
  const f = await actionFixture(page, 'confirm_remake', '待重新做判断')
  await page.getByRole('button', { name: '提交 ' + f.record.businessId, exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '列表办理：跟单确认是否重做', exact: true })
  await dialog.getByRole('combobox', { name: '处理结果', exact: true }).selectOption('确认退货')
  await dialog.getByRole('button', { name: '校验并继续', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('原因')
  await dialog.getByRole('textbox', { name: '原因', exact: true }).fill('供应商无法重做')
  await dialog.getByRole('button', { name: '校验并继续', exact: true }).click()
  await expect(page.getByRole('dialog', { name: '确认提交当前环节', exact: true })).toContainText('作废并结束流程')
  await page.getByRole('button', { name: '确认提交', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  expect(JSON.parse(f.writes[0].body)).toMatchObject({ action: 'confirm_remake', remakeResult: '确认退货', reason: '供应商无法重做' })
})

for (const [action, status, label] of [['submit_sample_photos', '待提交样品图', '跟单提交产品影像'], ['submit_mold_photos', '待提交模具影像', '业务提交模具影像']]) {
  test(label + ' retains the mobile submission requirement', async ({ page }) => {
    const f = await actionFixture(page, action, status)
    await page.getByRole('button', { name: '提交 ' + f.record.businessId, exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '列表办理：' + label, exact: true })
    await dialog.getByRole('button', { name: '校验并继续', exact: true }).click()
    await expect(dialog.getByRole('alert')).toContainText('手机')
    expect(f.writes).toHaveLength(0)
  })
}

test('unsaved table edits block list actions without losing the draft or writing', async ({ page }) => {
  const f = await actionFixture(page)
  f.record.followerSku = 'FOLLOW-6'
  await page.reload()
  await collapseComments(page)
  const input = await edit(page, 'sku', 5)
  await input.fill('UNSAVED-FOLLOWER')
  await input.press('Enter')
  await expect(page.getByRole('button', { name: '提交 ' + f.record.businessId, exact: true })).toBeDisabled()
  await expect(page.getByRole('button', { name: '提交 ' + f.record.businessId, exact: true })).toHaveAttribute('title', /先保存或取消/)
  await expect(page.getByRole('dialog', { name: '列表办理：跟单确认供应商', exact: true })).toHaveCount(0)
  expect(f.writes).toHaveLength(0)
  await expect(page.getByRole('button', { name: /^保存（1）$/ })).toBeEnabled()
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
