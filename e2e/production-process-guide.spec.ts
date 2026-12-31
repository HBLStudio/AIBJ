import { expect, test } from '@playwright/test'
import { writeFile } from 'node:fs/promises'
import { collapseComments, fixture } from './production-table-fixture'

test('process guide groups actual steps by role and distinguishes conditional required fields', async ({ page }, testInfo) => {
  const f = await fixture(page)
  await page.getByRole('button', { name: '流程说明', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '生产流程说明' })
  await expect(dialog).toBeVisible()
  await expect(dialog.locator('[data-guide-step]')).toHaveCount(10)
  await expect(dialog.locator('[data-guide-step="mold-submit"]')).toHaveCount(0)
  await expect(dialog.locator('[data-guide-step="create"] [data-guide-required]')).toHaveText([
    '产品图*', '业务生产要求*', '款式*', '材质*', '订单类型*', '下单数量*', '紧急程度*', '需要确认CAD图*', '是否需要提供产品影像*', '需要确认版种*（大货时）',
  ])
  await expect(dialog.locator('[data-guide-step="supplier"] [data-guide-required]')).toHaveText([
    '跟单 SKU*', '跟单生产要求*', '最终确认图片*', '供应商*', '报价员*', '需要工费审核*',
  ])
  await expect(dialog.locator('[data-guide-step="cad-review"] [data-guide-required]')).toHaveText(['处理结果*', '原因*（选择重画时）'])
  await expect(dialog.locator('[data-guide-step="product-review"] [data-guide-required]')).toHaveText([
    '处理结果*', '大货数量*（样品选择确认做大货时）', '需要确认版种*（样品选择确认做大货时）', '是否需要提供产品影像*（样品选择确认做大货时）',
  ])
  await expect(dialog.locator('[data-guide-step="product-review"]')).toContainText('重新选择是否需要确认版种')
  await expect(dialog.locator('[data-guide-step="product-review"]')).toContainText('直接确认入库发货，无需再经业务确认')
  await expect(dialog.locator('[data-guide-step="product-submit"]')).toContainText('需要提供产品影像时用手机提交照片')
  const sampleReview = dialog.locator('[data-guide-step="product-review"]')
  await sampleReview.scrollIntoViewIfNeeded()
  await sampleReview.screenshot({ path: testInfo.outputPath('sample-review-required.png') })
  await writeFile(testInfo.outputPath('sample-guide-business-copy.txt'), await dialog.innerText(), 'utf8')
  await expect(dialog.locator('[data-guide-step="review-labor"] [data-guide-required]')).toHaveCount(0)
  await page.getByRole('group', { name: '订单类型', exact: true }).getByRole('button', { name: '大货', exact: true }).click()
  await expect(dialog.locator('[data-guide-step]')).toHaveCount(12)
  await expect(dialog.locator('[data-guide-step="mold-submit"] [data-guide-required]')).toHaveText(['版种照片*'])
  await expect(dialog.locator('[data-guide-step="product-submit"] [data-guide-required]')).toHaveText(['产品照片*（需要提供产品影像时）'])
  await expect(dialog.locator('[data-guide-step="mold-submit"]')).toContainText('版种视频（可选）')
  await expect(dialog.locator('[data-guide-step="product-submit"]')).toContainText('产品视频（可选）')
  await expect(dialog.locator('[data-guide-step="product-review"] h3')).toHaveText('业务确认大货')
  await expect(dialog.locator('[data-guide-step="product-review"] [data-guide-required]')).toHaveText(['处理结果*'])
  await dialog.locator('summary').filter({ hasText: '设计开发' }).click()
  await dialog.locator('summary').filter({ hasText: '重做、退回' }).click()
  await expect(dialog.getByText('免产品影像的样品由跟单办理「跟单直接入库」', { exact: false })).toBeVisible()
  await expect(dialog.locator('[data-guide-step="product-review"]')).not.toContainText('退回重新制作')
  await writeFile(`.tmp/process-guide-copy-${testInfo.project.name}.txt`, await dialog.innerText(), 'utf8')
  const requiredColor = await dialog.locator('[data-guide-required] [aria-label="必填"]').first().evaluate((element) => getComputedStyle(element).color)
  expect(requiredColor).toMatch(/rgb\((?:1[5-9]\d|2\d\d), (?:\d|[1-9]\d), (?:\d|[1-9]\d)\)/)
  await dialog.getByRole('group', { name: '按角色查看' }).getByRole('button', { name: '跟单员', exact: true }).click()
  await expect(dialog.locator('[data-guide-step]')).toHaveCount(4)
  await expect(dialog.locator('[data-guide-step] h3')).toHaveText(['跟单提交CAD图', '跟单确认供应商', '跟单提交版种影像', '跟单提交产品影像'])
  await expect(dialog.locator('[data-guide-step="supplier"]')).toContainText('下一步：报价处理工费')
  const supplier = dialog.locator('[data-guide-step="supplier"]')
  await supplier.scrollIntoViewIfNeeded()
  await page.screenshot({ path: `.tmp/process-guide-${testInfo.project.name}.png` })
  for (const [role, titles] of [
    ['报价员', ['报价处理工费']], ['老板', ['老板审核工费']], ['采购员', ['合同下单']],
    ['业务员', ['新建生产单', '业务指派跟单', '业务确认CAD图', '业务确认版种影像', '业务确认大货']],
  ] as const) {
    await dialog.getByRole('group', { name: '按角色查看' }).getByRole('button', { name: role, exact: true }).click()
    await expect(dialog.locator('[data-guide-step] h3')).toHaveText([...titles])
  }
  await dialog.getByRole('navigation', { name: '流程总览' }).getByRole('button', { name: /08 · 采购员/ }).click()
  await expect(dialog.getByRole('group', { name: '按角色查看' }).getByRole('button', { name: '全流程' })).toHaveAttribute('aria-pressed', 'true')
  await expect(dialog.locator('[data-guide-step="contract"]')).toBeInViewport()
  expect(f.writes).toEqual([])
})

test('guide fits normal font sizes, scrolls inside the dialog and restores keyboard focus', async ({ page }, testInfo) => {
  await fixture(page)
  await page.route('**/api/auth/me', route => route.fulfill({ json: { user: {
    unionId: 'sales', name: '流程说明阅读测试', grayEnabled: true,
    roles: [{ code: 'workspace_reader', name: '仅阅读' }],
    workspaceScopes: { read: ['production'], edit: [] },
  } } }))
  await page.reload()
  await expect(page.locator('tbody tr')).toHaveCount(6)
  const trigger = page.getByRole('button', { name: '流程说明', exact: true })
  await trigger.click()
  const dialog = page.getByRole('dialog', { name: '生产流程说明' })
  await expect(dialog.getByRole('button', { name: '关闭流程说明' })).toBeFocused()
  const geometry = await dialog.evaluate((element) => {
    const box = element.getBoundingClientRect()
    const content = element.querySelector('[data-guide-content]')!
    return { left: box.left, right: box.right, bottom: box.bottom, viewport: innerWidth, height: innerHeight,
      overflow: element.scrollWidth > element.clientWidth, scrollable: content.scrollHeight > content.clientHeight,
      font: parseFloat(getComputedStyle(element.querySelector('[data-guide-required]')!).fontSize) }
  })
  expect(geometry.left).toBeGreaterThanOrEqual(0)
  expect(geometry.right).toBeLessThanOrEqual(geometry.viewport)
  expect(geometry.bottom).toBeLessThanOrEqual(geometry.height)
  expect(geometry.overflow).toBe(false)
  expect(geometry.scrollable).toBe(true)
  expect(geometry.font).toBeGreaterThanOrEqual(14)
  await page.screenshot({ path: `.tmp/process-guide-all-${testInfo.project.name}.png` })
  await page.keyboard.press('Shift+Tab')
  await expect(dialog.getByRole('button', { name: '关闭', exact: true })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(dialog.getByRole('button', { name: '关闭流程说明' })).toBeFocused()
  await dialog.locator('summary').filter({ hasText: '设计开发' }).click()
  await expect(dialog).toContainText('请维护来源资料')
  await dialog.locator('summary').filter({ hasText: '重做、退回' }).click()
  await expect(dialog).toContainText('退回给跟单员重新确认供应商')
  await expect(dialog).toContainText('退回原因')
  await dialog.getByRole('button', { name: '关闭', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(trigger).toBeFocused()
  await trigger.click()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(trigger).toBeFocused()
})

test('guide preserves production drafts and remains usable in a small window', async ({ page }) => {
  const f = await fixture(page, 'sales', false, false, ['productionRequirements'])
  await collapseComments(page)
  const cell = page.locator('tbody tr').first().locator('[data-production-field="productionRequirements"]')
  await cell.dblclick()
  const editor = cell.locator('textarea')
  await editor.fill('流程说明阅读后保留的生产要求')
  await page.getByRole('button', { name: '流程说明', exact: true }).click()
  await page.setViewportSize({ width: 390, height: 640 })
  const dialog = page.getByRole('dialog', { name: '生产流程说明' })
  await expect(dialog).toBeVisible()
  const sizes = await dialog.evaluate((element) => {
    const content = element.querySelector('[data-guide-content]')!
    const footer = element.querySelector('footer')!.getBoundingClientRect()
    return { overflow: element.scrollWidth > element.clientWidth, contentOverflow: content.scrollWidth > content.clientWidth, footerBottom: footer.bottom, height: innerHeight, contentHeight: content.clientHeight }
  })
  expect(sizes.overflow).toBe(false)
  expect(sizes.contentOverflow).toBe(false)
  expect(sizes.footerBottom).toBeLessThanOrEqual(sizes.height)
  expect(sizes.contentHeight).toBeGreaterThan(100)
  await page.screenshot({ path: '.tmp/process-guide-small.png' })
  await dialog.getByRole('button', { name: '关闭', exact: true }).click()
  await page.setViewportSize({ width: 1280, height: 800 })
  await expect(cell).toContainText('流程说明阅读后保留的生产要求')
  expect(f.writes).toEqual([])
})
