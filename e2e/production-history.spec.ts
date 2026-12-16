import { expect, test, type Page } from '@playwright/test'
import { cell, edit, fixture } from './production-table-fixture'
import type { ProductionHistoryEntry } from '../shared/production-order-history'

const entry = (id = 'change-1'): ProductionHistoryEntry => ({ id, kind: 'change', label: '修改业务资料', actorName: '历史操作人', createdAt: '2026-10-29T03:00:00Z', reason: null, changes: [{ label: '下单数量', before: '25', after: '0' }, { label: '是否需要版种', before: '是', after: '否' }] })
const historyTrigger = (page: Page, label: string) => page.getByRole('button', { name: '单据关系与历史 ' + label, exact: true })
const open = async (page: Page, label: string) => {
  await historyTrigger(page, label).click()
  const history = page.getByRole('dialog', { name: '历史', exact: true }).getByRole('button', { name: '历史记录', exact: true })
  await history.click()
  await expect(history).toHaveAttribute('aria-pressed', 'true')
}

test('mold submission and confirmation remain separate readable history entries', async ({ page }) => {
  const f = await fixture(page, 'sales', false, false, ['sku'])
  await page.route(new RegExp('/api/production-workspace/[^/]+/history[?]'), (route) => route.fulfill({ json: {
    entries: [
      { ...entry('mold-confirm'), kind: 'action', label: '业务确认版种影像', actorName: '本单业务', changes: [{ label: '流程状态', before: '业务确认版种影像', after: '跟单提交产品影像' }] },
      { ...entry('mold-submit'), kind: 'action', label: '跟单提交版种影像', actorName: '本单跟单', changes: [{ label: '流程状态', before: '跟单提交版种影像', after: '业务确认版种影像' }] },
    ], page: 1, hasMore: false,
  } }))
  await open(page, f.records[0]!.businessId)
  const dialog = page.getByRole('dialog', { name: '历史', exact: true })
  const entries = dialog.locator('ol > li')
  await expect(entries).toHaveCount(2)
  await expect(entries.nth(0)).toContainText('业务确认版种影像')
  await expect(entries.nth(0)).toContainText('本单业务')
  await expect(entries.nth(0)).toContainText('跟单提交产品影像')
  await expect(entries.nth(1)).toContainText('跟单提交版种影像')
  await expect(entries.nth(1)).toContainText('本单跟单')
  await expect(dialog).not.toContainText('confirm_mold')
  expect(f.writes).toHaveLength(0)
})

test('history shows original and updated images files and legacy unavailable attachments', async ({ page }, info) => {
  const f = await fixture(page, 'production_reader', false, false, ['sku'])
  const base = '/api/production-workspace/' + f.records[0]!.id + '/history/event-1/attachments/cadImages/'
  const original = { name: '修改前原图.png', url: base + 'before/0', contentType: 'image/png' }
  const image = { name: '修改后确认图.png', url: base + 'after/0', contentType: 'image/png' }
  const file = { name: '生产图纸.pdf', url: base + 'after/1', contentType: 'application/pdf' }
  const dxf = { name: '镭射图纸.dxf', url: base + 'after/2' }
  await page.route('**/history/*/attachments/**', (route) => {
    if (route.request().url().endsWith('/after/1') || route.request().url().endsWith('/after/2')) return route.fulfill({ contentType: 'application/octet-stream', body: 'saved attachment', headers: { 'content-disposition': 'attachment' } })
    return route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="96"><rect width="120" height="96" fill="#edf6f3"/><circle cx="60" cy="48" r="29" fill="none" stroke="#b69c50" stroke-width="9"/></svg>' })
  })
  await page.route(new RegExp('/api/production-workspace/[^/]+/history[?]'), (route) => route.fulfill({ json: { entries: [{ ...entry(), changes: [
    { label: 'CAD 图片', before: original.name, after: image.name + '、' + file.name + '、' + dxf.name, beforeAttachments: [original], afterAttachments: [image, file, dxf] },
    { label: '最终确认图片', before: '旧版文件名.png', after: '未填写', beforeAttachments: [{ name: '旧版文件名.png' }], afterAttachments: [] },
  ] }], page: 1, hasMore: false } }))
  await open(page, f.records[0]!.businessId)
  const dialog = page.getByRole('dialog', { name: '历史', exact: true })
  for (const name of [original.name, image.name]) {
    await expect(dialog.getByRole('img', { name, exact: true })).toBeVisible()
    await expect.poll(() => dialog.getByRole('img', { name, exact: true }).evaluate((node) => (node as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
  }
  await expect(dialog.getByRole('link', { name: '打开 ' + file.name, exact: true })).toHaveAttribute('href', file.url)
  await expect(dialog.getByRole('link', { name: '打开 ' + dxf.name, exact: true })).toHaveAttribute('href', dxf.url)
  await expect(dialog.getByText('原文件未留存', { exact: true })).toBeVisible()
  await expect(dialog.getByRole('link', { name: /旧版文件名/ })).toHaveCount(0)
  await expect(dialog.getByRole('img', { name: file.name, exact: true })).toHaveCount(0)
  await expect(dialog.getByRole('img', { name: dxf.name, exact: true })).toHaveCount(0)
  const download = page.waitForEvent('download')
  await dialog.getByRole('link', { name: '下载 ' + file.name, exact: true }).click()
  expect((await download).suggestedFilename()).toBe(file.name)
  await page.screenshot({ path: info.outputPath('history-images-and-files.png') })
  await dialog.getByRole('button', { name: '放大查看 ' + image.name, exact: true }).click()
  const preview = page.getByRole('dialog', { name: image.name, exact: true })
  await expect(preview).toBeVisible()
  await expect(preview.getByRole('img', { name: image.name, exact: true })).toBeVisible()
  await preview.getByRole('button', { name: '放大图片', exact: true }).click()
  await expect(preview.getByRole('spinbutton', { name: '缩放比例', exact: true })).toHaveValue('120')
  await page.keyboard.press('Escape')
  await expect(preview).toHaveCount(0)
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('button', { name: '放大查看 ' + image.name, exact: true })).toBeFocused()
  const links = dialog.getByRole('link')
  await links.last().focus()
  await page.keyboard.press('Tab')
  await expect(dialog.getByRole('button', { name: '关闭历史', exact: true })).toBeFocused()
  expect(f.writes).toHaveLength(0)
})

test('history image failure retains file access and can retry its thumbnail', async ({ page }) => {
  const f = await fixture(page, 'sales', false, false, ['sku'])
  const url = '/api/production-workspace/' + f.records[0]!.id + '/history/event-1/attachments/cadImages/after/0'
  await page.route('**/history/*/attachments/**', (route) => new URL(route.request().url()).searchParams.has('retry')
    ? route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20" fill="green"/></svg>' })
    : route.fulfill({ status: 404 }))
  await page.route(new RegExp('/api/production-workspace/[^/]+/history[?]'), (route) => route.fulfill({ json: { entries: [{ ...entry(), changes: [{ label: 'CAD 图片', before: '未记录', after: '确认图.png', afterAttachments: [{ name: '确认图.png', url }] }] }], page: 1, hasMore: false } }))
  await open(page, f.records[0]!.businessId)
  const dialog = page.getByRole('dialog', { name: '历史', exact: true })
  await expect(dialog.getByText('图片暂时无法加载', { exact: true })).toBeVisible()
  await expect(dialog.getByRole('link', { name: '打开 确认图.png', exact: true })).toHaveAttribute('href', url)
  await dialog.getByRole('button', { name: '重试图片', exact: true }).click()
  await expect(dialog.getByRole('img', { name: '确认图.png', exact: true })).toBeVisible()
  await expect.poll(() => dialog.getByRole('img', { name: '确认图.png', exact: true }).evaluate((node) => (node as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
  await expect(dialog.getByText('图片暂时无法加载', { exact: true })).toHaveCount(0)
  await expect(dialog).toContainText('未记录')
  expect(f.writes).toHaveLength(0)
})

test('each row opens its own history with saved changes and approval actions', async ({ page }, info) => {
  const f = await fixture(page, 'sales', false, false, ['sku', 'orderQuantity'])
  const reads: string[] = []
  await page.route(new RegExp('/api/production-workspace/[^/]+/history'), async (route) => {
    const path = new URL(route.request().url()).pathname
    reads.push(path)
    const entries = path.includes(f.records[0]!.id) ? [entry(), { ...entry('approval-1'), kind: 'action', label: '业务确认CAD图', reason: '图纸确认无误', changes: [{ label: '流程状态', before: '待确认CAD图', after: '待确认供应商' }] }] : []
    await route.fulfill({ json: { entries, page: 1, hasMore: false } })
  })
  await open(page, f.records[0]!.businessId)
  const dialog = page.getByRole('dialog', { name: '历史', exact: true })
  await expect(dialog).toContainText(f.records[0]!.businessId)
  await expect(dialog).toContainText('修改业务资料')
  await expect(dialog).toContainText('历史操作人')
  await expect(dialog).toContainText('业务确认CAD图')
  await expect(dialog).toContainText('图纸确认无误')
  await expect(dialog).toContainText('待确认供应商')
  await expect(dialog).toContainText('下单数量')
  await expect(dialog).toContainText('否')
  expect([...new Set(reads)]).toEqual(['/api/production-workspace/' + f.records[0]!.id + '/history'])
  await expect(page.locator('[data-production-selected-row=true]')).toHaveCount(0)
  await page.screenshot({ path: info.outputPath('production-row-history.png') })
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(historyTrigger(page, f.records[0]!.businessId)).toBeFocused()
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
  await expect(dialog.getByRole('button', { name: '历史记录', exact: true })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(dialog.getByRole('button', { name: '单据关系', exact: true })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(dialog.getByRole('button', { name: '关闭历史' })).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(dialog.getByRole('button', { name: '单据关系', exact: true })).toBeFocused()
  expect(f.writes).toHaveLength(0)
})
