import { expect, test } from '@playwright/test'
import { resolve } from 'node:path'
import { cell, edit, fixture } from './production-table-fixture'

test('a changed query hides old editable rows and keeps drafts through failure and retry', async ({ page }, testInfo) => {
  const f = await fixture(page, 'sales', false, false, ['businessSku', 'expectedQuantity', 'recordId'])
  const input = await edit(page, 'expectedQuantity')
  await input.fill('321')
  await input.blur()
  let release!: () => void
  let failed = true
  const held = new Promise<void>((done) => { release = done })
  await page.route('**/api/production-workspace?**', async (route) => {
    if (new URL(route.request().url()).searchParams.get('query') !== '新条件') return route.fallback()
    await held
    if (failed) return route.fulfill({ status: 503, json: { error: 'service_unavailable' } })
    return route.fulfill({ json: { records: [f.records[1]], total: 1, page: 1, pageSize: 10, permissions: f.permissions, summary: { all: 1 } } })
  })
  const search = page.getByRole('textbox', { name: '搜索', exact: true })
  await expect(page.getByRole('region', { name: '业务数据保存' })).toContainText('1 个字段')
  await search.fill('新条件')
  await search.press('Enter')
  await expect(page.locator('tbody tr')).toHaveCount(0)
  await expect(page.getByRole('status').filter({ hasText: /正在.*生产单/ })).toHaveCount(1)
  await expect(page.getByRole('status').filter({ hasText: '正在加载生产单' })).toBeVisible()
  await expect(page.getByText('正在查询生产单…', { exact: true })).toHaveCount(0)
  await page.screenshot({ path: resolve('logs/production-single-loading-status-' + testInfo.project.name + '.png') })
  await expect(page.getByRole('region', { name: '业务数据保存' })).toContainText('1 个字段')
  release()
  await expect(page.getByRole('button', { name: '重试', exact: true })).toBeVisible()
  await expect(page.locator('tbody tr')).toHaveCount(0)
  failed = false
  await page.getByRole('button', { name: '重试', exact: true }).click()
  await expect(page.locator('tbody tr')).toHaveCount(1)
  await expect(page.locator('tbody tr')).toHaveAttribute('data-production-record', f.records[1].id)
  await search.fill('')
  await expect(page.locator('tbody tr')).toHaveCount(6)
  await expect(cell(page, 'expectedQuantity')).toContainText('321')
  expect(f.writes).toHaveLength(0)
})

test('pagination keeps undo and redo across pages without submitting changes', async ({ page }) => {
  const f = await fixture(page, 'sales', false, false, ['businessSku', 'expectedQuantity'])
  const records = Array.from({ length: 20 }, (_, i) => ({ ...structuredClone(f.records[0]), id: 'experience-' + i, businessId: '体验验证-' + (i + 1) }))
  await page.route('**/api/production-workspace?**', async (route) => {
    const url = new URL(route.request().url())
    const current = Number(url.searchParams.get('page') || 1)
    const size = Number(url.searchParams.get('pageSize') || 10)
    await route.fulfill({ json: { records: records.slice((current - 1) * size, current * size), total: records.length, page: current, pageSize: size, permissions: f.permissions, summary: { all: 20 } } })
  })
  await page.reload()
  await expect(page.locator('tbody tr')).toHaveCount(10)
  const input = await edit(page, 'expectedQuantity')
  await input.fill('321')
  await input.blur()
  await page.getByRole('button', { name: '下一页', exact: true }).click()
  await expect(page.locator('tbody tr').first()).toHaveAttribute('data-production-record', 'experience-10')
  await expect(page.getByRole('button', { name: '撤销', exact: true })).toBeEnabled()
  await page.getByRole('button', { name: '撤销', exact: true }).click()
  await page.getByRole('button', { name: '上一页', exact: true }).click()
  await expect(cell(page, 'expectedQuantity')).toContainText('100')
  await page.getByRole('button', { name: '重做', exact: true }).click()
  await expect(cell(page, 'expectedQuantity')).toContainText('321')
  // A previously seen order changes externally: keep the draft but invalidate undo.
  records[0].status = '已完成'
  await page.getByRole('combobox', { name: '每页条数' }).selectOption('20')
  await expect(page.locator('tbody tr')).toHaveCount(20)
  await expect(page.getByRole('button', { name: '撤销', exact: true })).toBeDisabled()
  await expect(cell(page, 'expectedQuantity')).toHaveAttribute('data-production-readonly', 'true')
  await page.getByRole('button', { name: '查看修改', exact: true }).click()
  await expect(page.getByRole('dialog', { name: '查看业务数据修改' })).toContainText('321')
  expect(f.writes).toHaveLength(0)
})

test('the default save area does not cover the edited cell or the next row', async ({ page }, testInfo) => {
  const f = await fixture(page, 'sales', false, false, ['businessSku', 'expectedQuantity', 'recordId'])
  const input = await edit(page, 'expectedQuantity')
  await input.fill('321')
  await input.blur()
  const bar = page.getByRole('region', { name: '业务数据保存' })
  await expect(bar).toBeVisible()
  for (const row of [0, 1]) {
    const target = (await cell(page, 'expectedQuantity', row).boundingBox())!
    const saved = (await bar.boundingBox())!
    const overlap = Math.max(0, Math.min(target.x + target.width, saved.x + saved.width) - Math.max(target.x, saved.x)) * Math.max(0, Math.min(target.y + target.height, saved.y + saved.height) - Math.max(target.y, saved.y))
    expect(overlap).toBe(0)
  }
  await page.screenshot({ path: testInfo.outputPath('save-area.png') })
  expect(f.writes).toHaveLength(0)
})

test('a shrinking list returns to a valid page and retains cross-page checked orders', async ({ page }) => {
  await page.addInitScript(() => {
    const streams: EventTarget[] = []
    Object.assign(window, { experienceStreams: streams, EventSource: class extends EventTarget {
      constructor() { super(); streams.push(this) }
      close() { /* isolated event stream */ }
    } })
  })
  const f = await fixture(page, 'sales', false, false, ['businessSku', 'expectedQuantity'])
  const records = Array.from({ length: 20 }, (_, i) => ({ ...structuredClone(f.records[0]), id: 'checked-' + i, businessId: '跨页核对-' + (i + 1) }))
  let total = 20
  await page.route('**/api/production-workspace?**', async route => {
    const url = new URL(route.request().url()), current = Number(url.searchParams.get('page') || 1)
    await route.fulfill({ json: { records: records.slice((current - 1) * 10, Math.min(current * 10, total)), total, page: current, pageSize: 10, permissions: f.permissions, summary: { all: total } } })
  })
  await page.reload()
  await page.getByRole('checkbox', { name: '选择生产单 跨页核对-1', exact: true }).check()
  await page.getByRole('button', { name: '下一页', exact: true }).click()
  await page.getByRole('checkbox', { name: '选择生产单 跨页核对-11', exact: true }).check()
  await page.getByRole('button', { name: '上一页', exact: true }).click()
  await expect(page.getByRole('checkbox', { name: '选择生产单 跨页核对-1', exact: true })).toBeChecked()
  await page.getByRole('button', { name: '下一页', exact: true }).click()
  total = 6
  // A supplier roster refresh re-reads the current page with the same conditions.
  await page.evaluate(() => (window as unknown as { experienceStreams: EventTarget[] }).experienceStreams.forEach(stream => stream.dispatchEvent(new MessageEvent('supplier_roster.updated', { data: '{}' }))))
  await expect(page.locator('tbody tr')).toHaveCount(6)
  await expect(page.getByRole('checkbox', { name: '选择生产单 跨页核对-1', exact: true })).toBeChecked()
  expect(f.writes).toEqual([])
})

test('checked orders accumulate across pages and page sizes, export together and can be cancelled', async ({ page }) => {
  const f = await fixture(page, 'sales', false, false, ['businessSku', 'expectedQuantity'])
  const records = Array.from({ length: 20 }, (_, i) => ({ ...structuredClone(f.records[0]), id: 'export-' + i, businessId: '批量核对-' + (i + 1) }))
  await page.route('**/api/production-workspace?**', async route => {
    const url = new URL(route.request().url()), current = Number(url.searchParams.get('page') || 1), size = Number(url.searchParams.get('pageSize') || 10)
    await route.fulfill({ json: { records: records.slice((current - 1) * size, current * size), total: records.length, page: current, pageSize: size, permissions: f.permissions, summary: { all: 20 } } })
  })
  await page.route('**/api/production-workspace/custom-export/preference', route => route.fulfill({ json: { fields: ['businessSku'] } }))
  let exported: string[] = []
  await page.route('**/api/production-workspace/custom-export', route => {
    exported = route.request().postDataJSON().recordIds
    return route.fulfill({ contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', body: Buffer.from('isolated-download') })
  })
  await page.reload()
  const first = page.getByRole('checkbox', { name: '选择生产单 批量核对-1', exact: true })
  await first.check()
  await page.getByRole('button', { name: '下一页', exact: true }).click()
  await page.getByRole('checkbox', { name: '选择生产单 批量核对-11', exact: true }).check()
  await page.getByRole('combobox', { name: '每页条数' }).selectOption('20')
  await expect(first).toBeChecked()
  await expect(page.getByRole('checkbox', { name: '选择生产单 批量核对-11', exact: true })).toBeChecked()
  await page.getByRole('button', { name: '自定义导出', exact: true }).click()
  const download = page.waitForEvent('download')
  await page.getByRole('dialog', { name: '自定义导出' }).getByRole('button', { name: '导出所选 2 条' }).click()
  await download
  expect(exported.sort()).toEqual(['export-0', 'export-10'])
  await page.keyboard.press('Escape')
  // Toolbar clicks follow the existing outside-selection clearing rules.
  await first.check()
  await page.getByRole('checkbox', { name: '选择生产单 批量核对-11', exact: true }).check()
  await first.uncheck()
  await expect(page.locator('tbody input[type=checkbox]:checked')).toHaveCount(1)
  await page.getByRole('button', { name: '取消选择', exact: true }).click()
  await expect(page.locator('tbody input[type=checkbox]:checked')).toHaveCount(0)
  expect(f.writes).toEqual([])
})
