import { expect, test, type Page } from '@playwright/test'
import { collapseComments, fixture } from './production-table-fixture'

async function openDirectVoid(page: Page, requirements = '按确认图纸制作，注意表面抛光。') {
  const f = await fixture(page)
  const record = Object.assign(f.records[0], { actions: ['void'], productionRequirements: requirements })
  await page.route(new RegExp('/api/production-workspace/' + record.id + '$'), (route) => route.fulfill({ json: { ...record, payload: {}, cadImages: [] } }))
  await page.reload()
  await collapseComments(page)
  const trigger = page.getByRole('button', { name: '作废 ' + record.businessId, exact: true })
  await trigger.click()
  const dialog = page.getByRole('dialog', { name: '列表办理：直接作废', exact: true })
  await expect(dialog.getByRole('note')).toContainText('本生产单将在「已作废」视图保留')
  return { ...f, dialog, trigger }
}

test('direct void shows only the production identity, action, and concise risk notice', async ({ page }, info) => {
  const f = await openDirectVoid(page)
  expect((await f.dialog.boundingBox())!.width).toBeLessThanOrEqual(576)
  await expect(f.dialog.getByRole('region', { name: '业务生产要求', exact: true })).toHaveCount(0)
  await expect(f.dialog).not.toContainText('按确认图纸制作')
  await expect(f.dialog).toContainText('生产单：')
  await expect(f.dialog).toContainText('SKU：')
  await expect(f.dialog.getByRole('textbox')).toHaveCount(0)
  await expect(f.dialog.getByRole('button', { name: '确认作废', exact: true })).toBeEnabled()
  await page.screenshot({ path: info.outputPath('direct-void.png'), animations: 'disabled' })
  await f.dialog.getByRole('button', { name: '取消', exact: true }).click()
  await expect(f.dialog).toHaveCount(0)
  await expect(f.trigger).toBeFocused()
  expect(f.writes).toHaveLength(0)
})

test('long requirements do not add noise or push the direct-void action outside a short viewport', async ({ page }, info) => {
  const f = await openDirectVoid(page, '10000000000000000000'.repeat(100) + '\n000')
  await page.setViewportSize({ width: info.project.name === 'desktop' ? 1280 : 900, height: 500 })
  await expect(f.dialog).not.toContainText('10000000000000000000')
  const button = f.dialog.getByRole('button', { name: '确认作废', exact: true })
  await button.scrollIntoViewIfNeeded()
  const box = (await button.boundingBox())!
  expect(box.y).toBeGreaterThanOrEqual(0)
  expect(box.y + box.height).toBeLessThanOrEqual(500)
  expect(await f.dialog.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(true)
  await page.screenshot({ path: info.outputPath('direct-void-long-short.png'), animations: 'disabled' })
  await page.keyboard.press('Escape')
  await expect(f.dialog).toHaveCount(0)
  expect(f.writes).toHaveLength(0)
})

test('empty requirements stay readable and keyboard focus loops across cancel and continue', async ({ page }) => {
  const f = await openDirectVoid(page, '')
  await expect(f.dialog.getByRole('region', { name: '业务生产要求', exact: true })).toHaveCount(0)
  const close = f.dialog.getByRole('button', { name: '关闭办理弹窗', exact: true })
  const proceed = f.dialog.getByRole('button', { name: '确认作废', exact: true })
  await proceed.focus()
  await page.keyboard.press('Tab')
  await expect(close).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(proceed).toBeFocused()
  expect(f.writes).toHaveLength(0)
})

test('direct void moves the saved order out of active views and into the voided view', async ({ page }) => {
  const f = await fixture(page)
  const record = f.records[0]!
  record.actions = ['void']

  await page.route(/\/api\/production-workspace\?/, async (route) => {
    const params = new URL(route.request().url()).searchParams
    const view = params.get('view') || 'all'
    const active = f.records.filter((item) => !item.voided)
    const voided = f.records.filter((item) => item.voided)
    const summary = {
      all: active.length,
      void: voided.length,
      assign: active.filter((item) => item.status === '待指派跟单员').length,
    }
    const categories = { bulk: active.filter((item) => item.orderType === '大货').length, sample_order: 0, bead: 0, manual: 0, system: 0 }
    let visible = view === 'void' ? voided : view === 'assign' ? active.filter((item) => item.status === '待指派跟单员') : active
    if (params.get('category') === 'bulk') visible = visible.filter((item) => item.orderType === '大货')
    return route.fulfill({ json: { view, page: 1, pageSize: 10, total: visible.length, permissions: f.permissions, summary, categories, records: visible } })
  })
  await page.route(new RegExp('/api/production-workspace/' + record.id + '$'), (route) => route.fulfill({ json: {
    ...record, canEditSalesFields: true, canEditFollowerFields: false, actions: record.actions, payload: {},
    finalConfirmationImages: [], sampleImages: [], moldImages: [],
  } }))
  await page.route(new RegExp('/api/production-workspace/' + record.id + '/actions$'), async (route) => {
    Object.assign(record, { status: '已作废', voided: true, actions: [] })
    return route.fulfill({ json: { id: record.id, deleted: false, workflow_status: '已作废' } })
  })
  await page.reload()
  await collapseComments(page)

  await page.getByRole('button', { name: '作废 ' + record.businessId, exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '列表办理：直接作废', exact: true })
  await dialog.getByRole('button', { name: '确认作废', exact: true }).click()
  await expect(dialog).toHaveCount(0)

  const views = page.getByRole('region', { name: '生产状态筛选' })
  const all = views.getByRole('button', { name: /^全部\s+5$/ })
  const voided = views.getByRole('button', { name: /^已作废\s+1$/ })
  await expect(all).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByText(record.businessId, { exact: true })).toHaveCount(0)

  await views.getByRole('button', { name: /^大货\s+5$/ }).click()
  await expect(page.getByText(record.businessId, { exact: true })).toHaveCount(0)
  await views.getByRole('button', { name: /^业务指派跟单\s+4$/ }).click()
  await expect(page.getByText(record.businessId, { exact: true })).toHaveCount(0)

  await voided.click()
  await expect(voided).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByText(record.businessId, { exact: true })).toBeVisible()
})
