import { expect, test, type Page } from '@playwright/test'
import { cell, edit, fixture } from './production-table-fixture'
import type { ProductionHistoryEntry } from '../shared/production-order-history'

const entry = (id = 'change-1'): ProductionHistoryEntry => ({ id, kind: 'change', label: '修改业务资料', actorName: '历史操作人', createdAt: '2026-10-29T03:00:00Z', reason: null, changes: [{ label: '下单数量', before: '25', after: '0' }, { label: '是否需要模具', before: '是', after: '否' }] })
const open = (page: Page, label: string) => page.getByRole('button', { name: '历史 ' + label, exact: true }).click()

test('each row opens its own history with saved changes and approval actions', async ({ page }, info) => {
  const f = await fixture(page, 'sales', false, false, ['sku', 'orderQuantity'])
  const reads: string[] = []
  await page.route(new RegExp('/api/production-workspace/[^/]+/history'), async (route) => {
    const path = new URL(route.request().url()).pathname
    reads.push(path)
    const entries = path.includes(f.records[0]!.id) ? [entry(), { ...entry('approval-1'), kind: 'workflow', label: '业务确认CAD', reason: '图纸确认无误', changes: [{ label: '流程状态', before: '待确认CAD', after: '待确认供应商' }] }] : []
    await route.fulfill({ json: { entries, page: 1, hasMore: false } })
  })
  await open(page, f.records[0]!.businessId)
  const dialog = page.getByRole('dialog', { name: '历史', exact: true })
  await expect(dialog).toContainText(f.records[0]!.businessId)
  await expect(dialog).toContainText('修改业务资料')
  await expect(dialog).toContainText('历史操作人')
  await expect(dialog).toContainText('业务确认CAD')
  await expect(dialog).toContainText('图纸确认无误')
  await expect(dialog).toContainText('待确认供应商')
  await expect(dialog).toContainText('下单数量')
  await expect(dialog).toContainText('否')
  expect([...new Set(reads)]).toEqual(['/api/production-workspace/' + f.records[0]!.id + '/history'])
  await expect(page.locator('[data-production-selected-row=true]')).toHaveCount(0)
  await page.screenshot({ path: info.outputPath('production-row-history.png') })
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(page.getByRole('button', { name: '历史 ' + f.records[0]!.businessId, exact: true })).toBeFocused()
  await open(page, f.records[1]!.businessId)
  await expect(dialog).toContainText('暂无历史记录')
  await expect(dialog).not.toContainText('历史操作人')
  expect(f.writes).toHaveLength(0)
})

test('history remains readable with unsaved edits and leaves the draft untouched', async ({ page }) => {
  const f = await fixture(page, 'sales', false, false, ['sku', 'orderQuantity'])
  await page.route(new RegExp('/api/production-workspace/[^/]+/history'), (route) => route.fulfill({ json: { entries: [entry()], page: 1, hasMore: false } }))
  const input = await edit(page, 'orderQuantity')
  await input.fill('33')
  await open(page, f.records[0]!.businessId)
  const dialog = page.getByRole('dialog', { name: '历史', exact: true })
  await expect(dialog).toContainText('修改业务资料')
  await dialog.getByRole('button', { name: '关闭历史', exact: true }).click()
  await expect(cell(page, 'orderQuantity')).toContainText('33')
  await expect(page.getByRole('button', { name: /^保存/ })).toBeEnabled()
  expect(f.writes).toHaveLength(0)
})

test('history supports retry and server pagination without stale entries', async ({ page }) => {
  const f = await fixture(page, 'sales', false, false, ['sku'])
  let failed = true
  await page.route(new RegExp('/api/production-workspace/[^/]+/history'), async (route) => {
    if (failed) return route.fulfill({ status: 500, json: { error: 'production_history_unavailable', requestId: 'history-test-request' } })
    const pageNumber = Number(new URL(route.request().url()).searchParams.get('page'))
    await route.fulfill({ json: { entries: [{ ...entry('page-' + pageNumber), actorName: '第' + pageNumber + '页操作人' }], page: pageNumber, hasMore: pageNumber === 1 } })
  })
  await open(page, f.records[0]!.businessId)
  const dialog = page.getByRole('dialog', { name: '历史', exact: true })
  await expect(dialog.getByRole('alert')).toBeVisible()
  failed = false
  await dialog.getByRole('button', { name: '重试读取' }).click()
  await expect(dialog).toContainText('第1页操作人')
  await dialog.getByRole('button', { name: '下一页' }).click()
  await expect(dialog).toContainText('第2页操作人')
  await expect(dialog).not.toContainText('第1页操作人')
  await expect(dialog.getByRole('button', { name: '下一页' })).toBeDisabled()
  await dialog.getByRole('button', { name: '上一页' }).click()
  await expect(dialog).toContainText('第1页操作人')
  expect(f.writes).toHaveLength(0)
})

test('read only production users can view history and keyboard focus stays in the dialog', async ({ page }) => {
  const f = await fixture(page, 'production_reader', false, false, ['sku'])
  await page.route(new RegExp('/api/production-workspace/[^/]+/history'), (route) => route.fulfill({ json: { entries: [], page: 1, hasMore: false } }))
  await open(page, f.records[0]!.businessId)
  const dialog = page.getByRole('dialog', { name: '历史', exact: true })
  await expect(dialog).toContainText('暂无历史记录')
  await dialog.getByRole('button', { name: '关闭历史' }).focus()
  await page.keyboard.press('Tab')
  await expect(dialog.getByRole('button', { name: '关闭历史' })).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(dialog.getByRole('button', { name: '关闭历史' })).toBeFocused()
  expect(f.writes).toHaveLength(0)
})
