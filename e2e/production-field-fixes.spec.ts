import { expect, type Page } from '@playwright/test'
import { test } from './wps-helper-fixture'
import { readFile } from 'node:fs/promises'
import { PRODUCTION_ONBOARDING_VERSION, productionOnboardingStorageKey } from '../web/src/productionOnboardingModel'
import { revealProductionCell } from '../web/src/productionCellViewport'

async function setup(page: Page, role = 'super_admin', complete = false) {
  await page.addInitScript(({ key, version }) => localStorage.setItem(key, JSON.stringify({ version, started: true, completed: true })), {
    key: productionOnboardingStorageKey('on_field_fixes'), version: PRODUCTION_ONBOARDING_VERSION,
  })
  const writes: string[] = []
  const requests: URL[] = []
  page.on('request', (request) => {
    if (!['GET', 'HEAD'].includes(request.method()) && !request.url().includes('/public-columns')) writes.push(request.url())
  })
  await page.route('**/api/**', (route) => route.fulfill({ json: {} }))
  await page.route('**/api/production-workspace/public-columns', (route) => route.fulfill({ json: { columns: null } }))
  await page.route('**/api/auth/me', (route) => route.fulfill({ json: { user: {
    unionId: 'on_field_fixes', name: '字段修复验证', grayEnabled: true, roles: [{ code: role, name: role }],
    ...(role === 'workspace_reader' ? { workspaceScopes: { read: ['production'], edit: [] } } : {}),
  } } }))
  await page.route('**/api/quotes/events', (route) => route.fulfill({ status: 204 }))
  await page.route('**/mock-files/*.png', (route) => route.fulfill({ contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jryIAAAAASUVORK5CYII=', 'base64') }))
  const file = (name: string) => ({ name, url: '/mock-files/' + name, fileToken: name, contentType: name.endsWith('.webm') ? 'video/webm' : 'image/png' })
  await page.route(/\/api\/production-workspace(?:\?|$)/, (route) => {
    requests.push(new URL(route.request().url()))
    return route.fulfill({ json: {
      view: 'all', page: 1, pageSize: 10, total: 2,
      summary: { all: 2, cad_submit: 0, cad: 0, supplier: 0, sample: 0, follow: 0, done: complete ? 2 : 0, void: 0 },
      permissions: { createManual: false, editSalesFields: role === 'super_admin', editFollowerFields: false, canSeeSupplier: role !== 'sales', canSeeConfirmedLaborFee: ['super_admin', 'quoter'].includes(role), actions: [] },
      records: [true, false].map((populated, i) => ({
        id: 'field-fix-' + i, feishuRecordId: null, sku: 'FIX-' + i, image: null, productionRequirements: '字段验收', createMethod: 'manual', createMethodLabel: '人工创建', orderType: '大货',
        status: complete ? '已完成' : '待指派跟单员', complete, voided: false, cadResult: null, sampleResult: null, shipped: null, handler: null, salesperson: null, createdAt: '2026-10-30T00:00:00Z',
        salePrice: null, saleCurrency: populated ? 'EUR' : null, confirmedLaborFee: populated ? '0' : null,
        sampleImages: populated ? [file('sample.png')] : [], moldImages: populated ? [file('mold.png'), file('mold.webm')] : [],
      })),
    } })
  })
  return { writes, requests }
}

function fieldCell(page: Page, field: string, row = 0) {
  return page.locator('.production-workspace-table tbody tr').nth(row).locator('[data-production-field="' + field + '"]')
}

test('media configuration finds product and mold media and preserves hidden product media on reload', async ({ page }, info) => {
  test.setTimeout(90_000)
  const f = await setup(page, 'workspace_reader', true)
  await page.goto('/production-orders')
  await expect(page.locator('tbody tr')).toHaveCount(2, { timeout: 20_000 })
  const dismiss = page.getByRole('button', { name: '以后再说', exact: true })
  if (await dismiss.isVisible()) await dismiss.click()
  await page.getByRole('button', { name: '字段配置', exact: true }).click()
  const config = page.getByRole('dialog', { name: '字段配置', exact: true })
  await config.getByRole('textbox', { name: '搜索字段' }).fill('影像')
  await expect(config.getByRole('button', { name: '定位产品影像列', exact: true })).toBeVisible()
  await expect(config.getByRole('button', { name: '定位版种影像列', exact: true })).toBeVisible()
  await expect(config.getByRole('button', { name: '定位需产品影像列', exact: true })).toBeVisible()
  await expect(config.getByRole('button', { name: /定位.*列/ })).toHaveCount(3)
  await page.screenshot({ path: info.outputPath('media-field-search.png') })
  await config.getByRole('button', { name: '隐藏产品影像', exact: true }).click()
  await page.keyboard.press('Escape')
  await expect(fieldCell(page, 'sampleImages')).toHaveCount(0)
  await page.reload()
  await expect(page.locator('tbody tr')).toHaveCount(2, { timeout: 20_000 })
  await expect(fieldCell(page, 'sampleImages')).toHaveCount(0)
  await page.getByRole('button', { name: '字段配置', exact: true }).click()
  await config.getByRole('textbox', { name: '搜索字段' }).fill('影像')
  await config.getByRole('button', { name: '显示产品影像', exact: true }).click()
  await page.keyboard.press('Escape')
  await fieldCell(page, 'sampleImages').evaluate(revealProductionCell)
  await fieldCell(page, 'sampleImages').getByRole('button', { name: '查看产品影像 sample.png', exact: true }).click()
  await expect(page.getByRole('dialog', { name: '产品影像', exact: true }).getByRole('img', { name: 'sample.png', exact: true })).toBeVisible()
  expect(f.writes).toEqual([])
})

test('currency remains visible and preselected without a sale amount', async ({ page }, info) => {
  const f = await setup(page)
  await page.goto('/production-orders')
  const cell = fieldCell(page, 'saleCurrency')
  await expect(cell).toContainText('EUR')
  await expect(fieldCell(page, 'salePrice')).toHaveText('—')
  await expect(fieldCell(page, 'saleCurrency', 1)).toHaveText('—')
  await cell.evaluate(revealProductionCell)
  await cell.getByRole('button', { name: /^编辑 / }).click()
  await expect(cell.getByRole('combobox')).toContainText('EUR')
  await page.keyboard.press('Escape')
  await page.screenshot({ path: info.outputPath('independent-currency.png') })
  expect(f.writes).toEqual([])
})

test('completed orders keep read-only photo and playable video viewing with download', async ({ page }, info) => {
  const f = await setup(page, 'workspace_reader', true)
  const video = await readFile(new URL('./fixtures/mold-preview.webm', import.meta.url))
  expect(video.length).toBeGreaterThan(500)
  await info.attach('preview-video', { body: video, contentType: 'video/webm' })
  await page.route('**/mock-files/mold.webm', (route) => route.fulfill({ contentType: 'video/webm', body: Buffer.from(video) }))
  await page.goto('/production-orders')
  const sample = fieldCell(page, 'sampleImages')
  await sample.evaluate(revealProductionCell)
  await sample.getByRole('button', { name: '查看产品影像 sample.png' }).click()
  const photoDialog = page.getByRole('dialog', { name: '产品影像', exact: true })
  await expect(photoDialog.getByRole('img', { name: 'sample.png', exact: true })).toBeVisible()
  await expect(photoDialog.getByText('只读查看；上传请通过当前流程操作办理。')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(photoDialog).toHaveCount(0)
  await fieldCell(page, 'moldImages').evaluate(revealProductionCell)
  await fieldCell(page, 'moldImages').getByRole('button', { name: '查看版种影像 mold.webm' }).click()
  const dialog = page.getByRole('dialog', { name: '版种影像', exact: true })
  const player = dialog.locator('video')
  await expect(player).toBeVisible()
  await expect.poll(() => player.evaluate((element: HTMLVideoElement) => element.readyState)).toBeGreaterThanOrEqual(2)
  expect(await player.evaluate(async (element: HTMLVideoElement) => { await element.play(); return !element.paused })).toBe(true)
  await page.screenshot({ path: info.outputPath('completed-order-media.png') })
  const download = page.waitForEvent('download')
  await dialog.getByRole('link', { name: '下载 mold.webm', exact: true }).click()
  expect((await download).suggestedFilename()).toBe('mold.webm')
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  for (const field of ['sampleImages', 'moldImages']) {
    await expect(fieldCell(page, field, 1)).toHaveText('—')
    await expect(fieldCell(page, field).getByRole('button', { name: /上传|删除|清空/ })).toHaveCount(0)
  }
  expect(f.writes).toEqual([])
  await expect(page).toHaveURL(/\/production-orders$/)
})

test('failed media preview shows retry and download without losing the record', async ({ page }) => {
  const f = await setup(page, 'workspace_reader', true)
  await page.route('**/mock-files/mold.webm', (route) => route.abort())
  await page.goto('/production-orders')
  await fieldCell(page, 'moldImages').evaluate(revealProductionCell)
  await fieldCell(page, 'moldImages').getByRole('button', { name: '查看版种影像 mold.webm' }).click()
  const dialog = page.getByRole('dialog', { name: '版种影像', exact: true })
  await expect(dialog.getByRole('alert')).toHaveText('附件暂时无法预览，请重试或下载查看。')
  await expect(dialog.getByRole('button', { name: '重试预览', exact: true })).toBeVisible()
  await expect(dialog.getByRole('link', { name: '下载附件', exact: true })).toBeVisible()
  await dialog.getByRole('button', { name: '关闭版种影像预览' }).click()
  await expect(page.locator('tbody tr')).toHaveCount(2)
  expect(f.writes).toEqual([])
})

for (const role of ['sales', 'design_dev', 'order_follower', 'production_reader', 'quoter', 'super_admin']) {
  test('retired creation labor fee stays removed after stale preferences, reset and reload for ' + role, async ({ page }, info) => {
    const f = await setup(page, role)
    await page.addInitScript(() => localStorage.setItem('aibj.production-table-columns.v2', JSON.stringify({ order: ['sku', 'confirmedLaborFee', 'laborFlow'], hidden: [], frozen: ['sku', 'confirmedLaborFee'] })))
    await page.goto('/production-orders?' + new URLSearchParams({ sortField: 'confirmedLaborFee', columnFilters: JSON.stringify([{ field: 'confirmedLaborFee', values: ['0'] }]) }))
    await expect(page.locator('tbody tr')).toHaveCount(2)
    const dismissOnboarding = page.getByRole('button', { name: '以后再说', exact: true })
    if (await dismissOnboarding.isVisible()) await dismissOnboarding.click()
    await expect(fieldCell(page, 'confirmedLaborFee')).toHaveCount(0)
    await page.getByRole('button', { name: '字段配置', exact: true }).click()
    const config = page.getByRole('dialog', { name: '字段配置', exact: true })
    await config.getByRole('textbox', { name: '搜索字段' }).fill('工费')
    await expect(config.getByRole('button', { name: '定位确认工费列', exact: true })).toHaveCount(0)
    await expect(config.getByRole('button', { name: '定位需工费审核列', exact: true })).toBeVisible()
    await config.getByRole('button', { name: '恢复默认', exact: true }).click()
    await expect(fieldCell(page, 'confirmedLaborFee')).toHaveCount(0)
    if (role === 'super_admin') await page.screenshot({ path: info.outputPath('retired-production-labor-fee.png') })
    await page.keyboard.press('Escape')
    await page.reload()
    await expect(page.locator('tbody tr')).toHaveCount(2)
    await expect(fieldCell(page, 'confirmedLaborFee')).toHaveCount(0)
    await expect(fieldCell(page, 'laborFlow').getByRole('checkbox')).toHaveCount(1)
    for (const url of f.requests) {
      expect(url.searchParams.get('sortField')).not.toBe('confirmedLaborFee')
      expect(url.searchParams.get('columnFilters') || '').not.toContain('confirmedLaborFee')
    }
    expect(f.writes).toEqual([])
  })
}
