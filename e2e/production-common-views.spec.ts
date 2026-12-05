import { expect, test } from '@playwright/test'
import { cell, edit, fixture } from './production-table-fixture'

for (const [label, field] of [['业务维护', 'productionRequirements'], ['跟单维护', 'followerRequirements'], ['交付核对', 'sampleImages']]) {
  test(`common view ${label} creates a separate personal layout and preserves the public layout`, async ({ page }) => {
    const f = await fixture(page, 'design_dev', false, false, ['businessSku', 'expectedQuantity'])
    await expect.poll(() => f.publicColumns()).not.toBeNull()
    const original = structuredClone(f.publicColumns())
    await page.getByRole('button', { name: '选择常用字段模板', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '创建个人视图' })
    await dialog.getByRole('button', { name: label, exact: false }).click()
    await expect(dialog.getByRole('textbox', { name: '名称' })).toHaveValue(label)
    if (label === '业务维护') await page.screenshot({ path: test.info().outputPath('common-view-choices.png') })
    await dialog.getByRole('button', { name: '创建视图', exact: true }).click()
    const tab = page.getByRole('button', { name: label, exact: true })
    await expect(tab).toHaveAttribute('aria-pressed', 'true')
    await expect(cell(page, field)).toHaveCount(1)
    expect(await page.locator('thead th').count()).toBeLessThan(20)
    await test.info().attach('common-view-dimensions.json', { body: JSON.stringify(await page.locator('.production-workspace-table').evaluate(table => ({ width: table.getBoundingClientRect().width, columns: table.querySelectorAll('thead th').length, viewport: table.parentElement!.clientWidth }))), contentType: 'application/json' })
    await page.screenshot({ path: test.info().outputPath('common-view.png') })
    await page.getByRole('button', { name: /^全部\s/ }).click()
    await expect(cell(page, 'businessSku')).toHaveCount(1)
    await expect(cell(page, field)).toHaveCount(0)
    expect(f.publicColumns()).toEqual(original)
    await page.reload()
    await expect(cell(page, 'businessSku')).toHaveCount(1)
    expect(f.writes).toEqual([])
    await tab.click()
    await expect(cell(page, field)).toHaveCount(1)
  })
}

test('common view creation retries without losing its selection and hides protected supplier fields', async ({ page }) => {
  const f = await fixture(page)
  let failed = false
  await page.route('**/api/production-workspace/personal-views', async route => {
    if (route.request().method() === 'POST' && !failed) { failed = true; return route.fulfill({ status: 400, json: { error: 'production_personal_view_invalid', requestId: '11111111-1111-4111-8111-111111111111' } }) }
    return route.fallback()
  })
  await page.getByRole('button', { name: '选择常用字段模板' }).click()
  const dialog = page.getByRole('dialog', { name: '创建个人视图' })
  await dialog.getByRole('button', { name: /^跟单维护/ }).click()
  await dialog.getByRole('button', { name: '创建视图', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('未通过服务端校验')
  await expect(dialog.getByRole('alert')).not.toContainText('网络')
  await expect(dialog.getByRole('alert')).toContainText('11111111-1111-4111-8111-111111111111')
  expect(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
  await dialog.screenshot({ path: test.info().outputPath('view-validation-rejection.png') })
  await expect(dialog.getByRole('textbox', { name: '名称' })).toHaveValue('跟单维护')
  await dialog.getByRole('button', { name: '创建视图', exact: true }).click()
  await expect(page.getByRole('button', { name: '跟单维护', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(cell(page, 'supplier')).toHaveCount(0)
  await expect(cell(page, 'sku')).toHaveAttribute('data-production-readonly', 'true')
  expect(f.writes).toEqual([])
})

test('opening a common view protects an unfinished business draft', async ({ page }) => {
  const f = await fixture(page)
  const input = await edit(page, 'businessSku')
  await input.fill('未保存的业务资料')
  await input.blur()
  await page.getByRole('button', { name: '选择常用字段模板' }).click()
  await page.getByRole('dialog', { name: '创建个人视图' }).getByRole('button', { name: '创建视图', exact: true }).click()
  const protection = page.getByRole('dialog', { name: '切换视图前保存业务数据' })
  await expect(protection).toBeVisible()
  await protection.getByRole('button', { name: '返回编辑' }).click()
  await expect(cell(page, 'businessSku')).toContainText('未保存的业务资料')
  expect(f.writes).toEqual([])
})

test('narrow production workflow scrolls in one row and can expand all steps', async ({ page }, testInfo) => {
  const f = await fixture(page)
  const group = page.getByRole('group', { name: '流程状态', exact: true })
  if (page.viewportSize()!.width >= 1024) {
    await expect(page.getByRole('button', { name: '全部流程', exact: true })).toBeHidden()
    return
  }
  const original = (await group.boundingBox())!
  expect(original.height).toBeLessThan(52)
  expect(await group.evaluate(element => element.scrollWidth > element.clientWidth)).toBe(true)
  await page.getByRole('button', { name: '全部流程', exact: true }).click()
  expect((await group.boundingBox())!.height).toBeGreaterThan(original.height)
  await group.getByRole('button', { name: /工费审核\/合同下单/ }).click()
  await page.getByRole('button', { name: '收起流程', exact: true }).click()
  const selected = group.getByRole('button', { name: /工费审核\/合同下单/ })
  await expect(selected).toHaveAttribute('aria-pressed', 'true')
  const bounds = (await group.boundingBox())!, active = (await selected.boundingBox())!
  expect(active.x).toBeGreaterThanOrEqual(bounds.x - 1)
  expect(active.x + active.width).toBeLessThanOrEqual(bounds.x + bounds.width + 1)
  await page.screenshot({ path: testInfo.outputPath('compact-workflow.png') })
  expect(f.writes).toEqual([])
})

test('the production bar omits all completed and keeps the old scope and shipment view usable', async ({ page }) => {
  const f = await fixture(page, 'design_dev', false, false, ['status', 'sku'])
  const records = ['已转大货', '入库发货', '流程完成'].map((outcome, index) => ({ ...f.records[index], outcome, status: '已完成', complete: true }))
  await page.route('**/api/production-workspace?*', route => {
    const view = new URL(route.request().url()).searchParams.get('view') ?? 'all'
    const visible = view === 'inbound' ? records.filter(row => row.outcome === '入库发货') : records
    return route.fulfill({ json: { view, page: 1, pageSize: 10, total: visible.length, summary: { all: 3, done: 3, inbound: 1 }, permissions: f.permissions, records: visible } })
  })
  const legacyRequest = page.waitForRequest(request => {
    const url = new URL(request.url())
    return url.pathname === '/api/production-workspace' && url.searchParams.get('view') === 'done'
  })
  await page.goto('/production-orders?status=done')
  await legacyRequest
  const bar = page.getByRole('region', { name: '生产状态筛选' })
  await expect(bar.getByRole('button', { name: /^全部已完成/ })).toHaveCount(0)
  await expect(cell(page, 'status', 0)).toContainText('已转大货')
  await expect(cell(page, 'status', 2)).toContainText('流程完成')
  await page.locator('[data-workspace-filter-trigger]').click()
  const filter = page.getByRole('dialog', { name: '设置筛选条件' })
  const scope = filter.getByRole('button', { name: '选择流程范围', exact: true })
  await expect(scope).toHaveText('全部已完成')
  await scope.click()
  const scopes = page.getByRole('listbox', { name: '选择流程范围', exact: true })
  await expect(scopes.getByRole('option', { name: '入库发货', exact: true })).toBeVisible()
  await expect(scopes.getByRole('option', { name: '全部已完成', exact: true })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await filter.getByRole('button', { name: '删除流程范围条件', exact: true }).click()
  await expect(scope).toHaveCount(0)
  await page.keyboard.press('Escape')
  const inbound = bar.getByRole('button', { name: /^入库发货\s*1$/ })
  await inbound.click()
  await expect(inbound).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.production-workspace-table tbody tr')).toHaveCount(1)
  await expect(cell(page, 'status')).toContainText('入库发货')
})
