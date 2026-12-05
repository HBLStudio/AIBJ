import { expect, type Locator } from '@playwright/test'
import { test } from './wps-helper-fixture'

async function expectAlignedFields(form: Locator) {
  const layout = await form.locator('.grid').first().evaluate((grid) => {
    const fields = Array.from(grid.children).slice(0, 3)
    return fields.map((field, index) => {
      const control = index === 0
        ? field.querySelector('[role="combobox"]')!.parentElement!
        : index === 1 ? field.querySelector(':scope > div')! : field.querySelector('button')!
      const fieldBox = field.getBoundingClientRect()
      const controlBox = control.getBoundingClientRect()
      return {
        gap: controlBox.top - fieldBox.top,
        height: controlBox.height,
        fits: controlBox.left >= fieldBox.left && controlBox.right <= fieldBox.right
          && control.scrollWidth <= control.clientWidth,
      }
    })
  })
  expect(layout).toHaveLength(3)
  for (const [index, field] of layout.entries()) {
    expect(field.gap, `field ${index}: label-to-control spacing`).toBe(28)
    expect(field.height, `field ${index}: control height`).toBe(44)
    expect(field.fits, `field ${index}: fits within its column`).toBe(true)
  }
}

test('supplier confirmation aligns all field controls before and after selection', async ({ page }, testInfo) => {
  const id = 'po-supplier-alignment'
  const supplier = '供应商名称较长时也保持三列对齐的测试供应商'
  const purchaser = '采购员名称较长时仍然保持字段宽度'
  const quoter = '报价员名称较长时仍然保持字段宽度'
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/auth/me') return route.fulfill({ json: { user: {
      unionId: 'alignment-follower', name: '布局测试跟单员',
      roles: [{ code: 'order_follower', name: '跟单员' }],
    } } })
    if (path === '/api/production-workspace/suppliers') return route.fulfill({ json: { suppliers: [{
      name: supplier, purchaserUnionId: 'alignment-purchaser', purchaserName: purchaser, purchaserAvatarUrl: null,
    }] } })
    if (path === '/api/production-workspace/quoters') return route.fulfill({ json: { users: [{
      unionId: 'alignment-quoter', name: quoter, avatarUrl: null,
    }] } })
    if (path === `/api/production-workspace/${id}`) return route.fulfill({ json: {
      id, feishuRecordId: null, sku: 'ALIGN-1', image: null,
      createMethod: 'manual', createMethodLabel: '人工创建', orderType: '大货',
      status: '待确认供应商', cadResult: null, sampleResult: null, remakeResult: null,
      shipped: null, voidStatus: null, voided: false, complete: false,
      handler: { unionId: 'alignment-follower', name: '布局测试跟单员' },
      salesperson: { unionId: 'alignment-sales', name: '测试业务员' },
      urgency: '加急', remark: null, productionRequirements: '按图制作', quoteDetails: null,
      createdAt: '2026-10-26T07:00:00Z', syncStatus: 'synced',
      actions: ['confirm_supplier'], canSeeSupplier: true, canEditSalesFields: false, canEditFollowerFields: true,
      payload: { followerSku: 'ALIGN-1', followerRequirements: '按图制作' },
      productImages: [], cadImages: [], sampleImages: [], moldImages: [], workflowEvents: [],
    } })
    return route.fulfill({ json: { users: [], records: [], comments: [], fields: [], policies: [],
      total: 0, summary: { all: 0, done: 0, void: 0 }, permissions: {},
    } })
  })
  const widths = testInfo.project.name === 'desktop' ? [1697, 1280] : [900]
  for (const width of widths) {
    await page.setViewportSize({ width, height: 956 })
    await page.goto(`/production-orders/${id}`)
    const details = page.getByRole('region', { name: '生产资料对比' })
    const businessRequirement = details.getByRole('group', { name: '业务填写：生产要求', exact: true })
    const followerRequirement = details.getByRole('group', { name: '跟单填写：生产要求', exact: true })
    const businessSku = details.getByRole('group', { name: '业务填写：SKU', exact: true })
    const followerSku = details.getByRole('group', { name: '跟单填写：SKU', exact: true })
    for (const card of [businessRequirement, followerRequirement, businessSku, followerSku]) await expect(card).toBeVisible()
    await expect(businessRequirement).toContainText('业务资料')
    await expect(followerRequirement).toContainText('跟单录入')
    const businessRequirementColor = await businessRequirement.evaluate((card) => getComputedStyle(card).backgroundColor)
    const followerRequirementColor = await followerRequirement.evaluate((card) => getComputedStyle(card).backgroundColor)
    const businessSkuColor = await businessSku.evaluate((card) => getComputedStyle(card).backgroundColor)
    const followerSkuColor = await followerSku.evaluate((card) => getComputedStyle(card).backgroundColor)
    expect(businessRequirementColor).not.toBe(followerRequirementColor)
    expect(businessSkuColor).not.toBe(followerSkuColor)
    await expect(followerSku.getByRole('textbox', { name: '跟单 SKU' })).toBeEnabled()
    const form = page.getByRole('region', { name: '确认供应商', exact: true })
    await expect(form).toBeVisible()
    await expectAlignedFields(form)
    await form.getByRole('combobox', { name: '供应商' }).fill('测试供应商')
    await form.getByRole('option', { name: supplier, exact: true }).click()
    await expect(form.getByText(purchaser, { exact: true })).toBeVisible()
    await form.getByRole('button', { name: '报价员', exact: true }).click()
    await page.getByRole('option', { name: quoter }).click()
    await expectAlignedFields(form)
    await page.screenshot({ path: testInfo.outputPath(`supplier-alignment-${width}.png`), fullPage: true })
  }
})
