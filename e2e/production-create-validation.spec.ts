import { expect, test } from '@playwright/test'
import { dismissProductionIntro } from './production-first-visit'

test('manual create accepts an empty business SKU, explains missing required fields, and preserves the draft after an upload failure', async ({ page }, testInfo) => {
  await page.route('**/api/auth/me', (route) => route.fulfill({ json: { user: {
    unionId: 'sales-test', name: '测试业务员', roles: [{ code: 'sales', name: '业务员' }],
  } } }))
  let posts = 0
  await page.route('**/api/production-workspace**', (route) => {
    if (route.request().method() === 'POST') {
      posts++
      return route.fulfill({ status: 400, json: { error: 'production_order_upload_invalid', requestId: 'manual-upload-1' } })
    }
    return route.fulfill({ json: {
      view: 'all', page: 1, pageSize: 10, total: 0, records: [],
      permissions: { createManual: true, editSalesFields: true, editFollowerFields: false, actions: [] },
      summary: { all: 0, done: 0, void: 0 },
    } })
  })
  await page.goto('/production-orders')
  await dismissProductionIntro(page)
  await page.getByRole('button', { name: '新建生产单', exact: true }).click()
  const form = page.getByRole('dialog', { name: '新建生产单', exact: true })
  const submit = form.getByRole('button', { name: '创建生产单', exact: true })
  await submit.click()
  const alert = form.getByRole('alert')
  await expect(alert).not.toContainText('业务 SKU')
  await expect(alert).toContainText('请选择订单类型')
  await expect(alert).toContainText('请选择紧急程度')
  await expect(alert).toContainText('请填写下单数量。')
  await expect(alert).toBeInViewport()
  expect(posts).toBe(0)

  await form.getByLabel('业务 SKU', { exact: true }).fill('TEST-VALIDATION')
  await form.getByLabel('生产要求（业务填写）').fill('保留生产要求')
  await form.getByRole('radio', { name: '样品', exact: true }).click()
  await submit.click()
  await expect(alert).not.toContainText('业务 SKU')
  await expect(alert).toContainText('请选择紧急程度')
  await expect(alert).toContainText('请填写下单数量。')
  expect(posts).toBe(0)
  await page.screenshot({ path: testInfo.outputPath('manual-create-missing-fields.png'), fullPage: true })

  await form.getByLabel('紧急程度').selectOption('正常交期')
  await form.getByLabel('下单数量', { exact: true }).fill('2')
  await submit.click()
  await expect(alert).toHaveText('请上传产品图片。')
  expect(posts).toBe(0)
  const base64 = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 500
    canvas.getContext('2d')!.fillRect(0, 0, 500, 500)
    return canvas.toDataURL('image/png').split(',')[1]
  })
  await form.locator('input[type="file"]').first().setInputFiles({ name: 'product.png', mimeType: 'image/png', buffer: Buffer.from(base64, 'base64') })
  await submit.click()
  await expect(alert).toHaveText('生产单附件上传未完成或文件无法读取，请重新选择附件后提交。 请求 ID：manual-upload-1')
  await expect(alert).toBeInViewport()
  await expect(form.getByLabel('业务 SKU', { exact: true })).toHaveValue('TEST-VALIDATION')
  await expect(form.getByLabel('生产要求（业务填写）')).toHaveValue('保留生产要求')
  await expect(form.getByLabel('紧急程度')).toHaveValue('正常交期')
  await expect(form.getByLabel('下单数量', { exact: true })).toHaveValue('2')
  await expect(form.getByText('product.png', { exact: true })).toBeVisible()
  expect(posts).toBe(1)
  await page.screenshot({ path: testInfo.outputPath('manual-create-specific-error.png'), fullPage: true })
})
