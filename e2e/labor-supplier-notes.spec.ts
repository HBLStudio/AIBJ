import { expect, test } from '@playwright/test'
import { laborFields, laborColumnStorageKey } from '../web/src/laborTypes'
import { scrollWorkspaceFilterTriggerIntoView } from './workspaceFreeze'

test('labor supplier notes appear in old layouts, show full text and support filtering sorting and hiding', async ({ page }, info) => {
  const text = '报价备注：保留内圈字样。\n工费备注：检查电镀颜色。\n第三条备注：出货前复核包装。\n第四条备注：按最终确认图片制作。'
  const urls: string[] = []
  const writes: string[] = []
  await page.route('**/api/auth/me', (route) => route.fulfill({ json: { user: {
    unionId: 'notes-admin', name: '测试管理员', roles: [{ code: 'super_admin', name: '超级管理员' }],
  } } }))
  await page.route('**/api/labor-fee-confirmations**', (route) => {
    urls.push(route.request().url())
    if (route.request().method() !== 'GET') writes.push(route.request().method())
    return route.fulfill({ json: {
      records: [text, null, undefined].map((supplierNotes, index) => ({
        id: `labor-note-${index}`, productionQuoteId: `production-note-${index}`, feishuRecordId: `record-note-${index}`,
        sku: `备注样例${index + 1}`, material: 'S925', style: '戒指', supplierName: '供应商甲', supplierNotes,
        quoter: null, purchaser: null, finalAmount: null, purchaseCost: null, plateFee: null, finalPlateFee: null,
        laborType: '原始工费', laborStatus: '报价处理', syncStatus: 'synced', updatedAt: '2026-11-07T09:00:00Z',
      })),
      total: 3, summary: { total: 3, byStatus: { 报价处理: 3 } },
    } })
  })
  await page.addInitScript(({ key, order }) => {
    if (localStorage.getItem('supplier-note-layout-seeded')) return
    localStorage.setItem(key, JSON.stringify({
      order, hidden: order.filter((id) => !['image', 'materialStyle', 'supplier'].includes(id)),
    }))
    localStorage.setItem('supplier-note-layout-seeded', 'true')
  }, { key: laborColumnStorageKey, order: laborFields.map((field) => field.id).filter((id) => id !== 'supplierNotes') })
  await page.goto('/labor-fee')
  const header = page.getByRole('columnheader', { name: '供应商备注 筛选供应商备注', exact: true })
  const firstNote = page.locator('tbody tr').first().getByTitle(text, { exact: true })
  await expect(header).toBeVisible()
  await firstNote.scrollIntoViewIfNeeded()
  await expect(firstNote).toHaveText(text)
  await expect(firstNote).toHaveCSS('text-align', 'left')
  await expect(firstNote).toHaveCSS('white-space', 'pre-line')
  expect(await firstNote.evaluate((element) => element.getBoundingClientRect().height)).toBeLessThanOrEqual(60)
  await expect(page.locator('tbody tr').nth(1).locator('td').last().locator('..')).toContainText('未填写')
  await expect(page.locator('tbody tr').nth(2)).toContainText('未填写')
  await expect(page.getByRole('columnheader', { name: 'SKU 筛选SKU', exact: true })).toHaveCount(0)
  await expect(firstNote.locator('input, textarea, [contenteditable="true"]')).toHaveCount(0)
  await page.screenshot({ path: info.outputPath('labor-supplier-notes.png') })

  const filter = page.getByRole('button', { name: '筛选供应商备注', exact: true })
  await scrollWorkspaceFilterTriggerIntoView(filter)
  await filter.click()
  let dialog = page.getByRole('dialog', { name: '列筛选', exact: true })
  await dialog.getByRole('button', { name: '升序', exact: true }).click()
  await expect.poll(() => urls.some((url) => new URL(url).searchParams.get('sortField') === 'supplierNotes')).toBe(true)
  await scrollWorkspaceFilterTriggerIntoView(filter)
  await filter.click()
  dialog = page.getByRole('dialog', { name: '列筛选', exact: true })
  await dialog.getByRole('textbox').fill('保留内圈')
  await dialog.getByRole('button', { name: '应用', exact: true }).click()
  await expect.poll(() => urls.some((url) => {
    const params = new URL(url).searchParams
    return params.get('sortDirection') === 'asc' && params.get('columnFilters')?.includes('保留内圈')
  })).toBe(true)

  await page.getByRole('button', { name: '字段配置', exact: true }).click()
  const fields = page.getByRole('dialog', { name: '字段配置', exact: true })
  await fields.getByRole('textbox', { name: '搜索字段' }).fill('供应商备注')
  await fields.getByRole('button', { name: '隐藏供应商备注', exact: true }).click()
  await expect(header).toHaveCount(0)
  await expect.poll(() => page.evaluate((key) => JSON.parse(localStorage.getItem(key) || '{}').hidden?.includes('supplierNotes'), laborColumnStorageKey)).toBe(true)
  await page.reload()
  await expect(page.locator('tbody tr')).toHaveCount(3)
  await expect(header).toHaveCount(0)
  await expect(page.getByRole('columnheader', { name: 'SKU 筛选SKU', exact: true })).toHaveCount(0)
  expect(writes).toEqual([])
})
