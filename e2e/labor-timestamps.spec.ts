import { expect, test } from '@playwright/test'
import { laborColumnStorageKey, laborFields } from '../web/src/laborTypes'
import { scrollWorkspaceFilterTriggerIntoView } from './workspaceFreeze'

test('labor time search offers both timestamps with old layouts, Beijing display, filtering sorting and persistent hiding', async ({ page }, info) => {
  const urls: string[] = []
  const writes: string[] = []
  await page.route('**/api/auth/me', (route) => route.fulfill({ json: { user: {
    unionId: 'time-admin', name: '测试管理员', roles: [{ code: 'super_admin', name: '超级管理员' }],
  } } }))
  await page.route('**/api/labor-fee-confirmations**', (route) => {
    urls.push(route.request().url())
    if (route.request().method() !== 'GET') writes.push(route.request().method())
    return route.fulfill({ json: {
      records: [0, 1].map((index) => ({
        id: `labor-time-${index}`, productionQuoteId: `production-time-${index}`, feishuRecordId: `record-time-${index}`,
        sku: `时间样例${index + 1}`, quoter: null, purchaser: null,
        finalAmount: null, purchaseCost: null, plateFee: null, finalPlateFee: null,
        laborType: '原始工费', laborStatus: '报价处理', syncStatus: 'synced',
        createdAt: index === 0 ? '2026-11-01T01:02:03Z' : null,
        updatedAt: index === 0 ? '2026-11-07T08:12:34Z' : null,
      })),
      total: 2, summary: { total: 2, byStatus: { 报价处理: 2 } },
    } })
  })
  await page.addInitScript(({ key, order }) => {
    if (localStorage.getItem('labor-time-layout-seeded')) return
    localStorage.setItem(key, JSON.stringify({ order, hidden: order.filter((id) => !['sku', 'updatedAt'].includes(id)) }))
    localStorage.setItem('labor-time-layout-seeded', 'true')
  }, { key: laborColumnStorageKey, order: laborFields.map((field) => field.id).filter((id) => id !== 'createdAt') })
  await page.goto('/labor-fee')
  const created = page.getByRole('columnheader', { name: '创建时间 筛选创建时间', exact: true })
  const updated = page.getByRole('columnheader', { name: '更新时间 筛选更新时间', exact: true })
  await expect(created).toBeVisible()
  await expect(updated).toBeVisible()
  const row = page.locator('tbody tr').first()
  await expect(row).toContainText('2026-11-01 09:02:03')
  await expect(row).toContainText('2026-11-07 16:12:34')
  await expect(row.locator('input:not([type="checkbox"]), textarea, [contenteditable="true"]')).toHaveCount(0)
  const headers = await page.locator('thead th').allTextContents()
  for (const label of ['创建时间', '更新时间']) {
    const index = headers.findIndex((text) => text.includes(label))
    await expect(page.locator('tbody tr').nth(1).locator('td').nth(index)).toHaveText('—')
  }

  for (const [field, label] of [['createdAt', '创建时间'], ['updatedAt', '更新时间']]) {
    const filter = page.getByRole('button', { name: `筛选${label}`, exact: true })
    await scrollWorkspaceFilterTriggerIntoView(filter)
    await filter.click()
    let dialog = page.getByRole('dialog', { name: '列筛选', exact: true })
    await dialog.getByRole('button', { name: '升序', exact: true }).click()
    await expect.poll(() => urls.some((url) => new URL(url).searchParams.get('sortField') === field)).toBe(true)
    await scrollWorkspaceFilterTriggerIntoView(filter)
    await filter.click()
    dialog = page.getByRole('dialog', { name: '列筛选', exact: true })
    await dialog.getByRole('button', { name: '选择开始日期', exact: true }).click()
    await dialog.getByRole('button', { name: '今天', exact: true }).click()
    await dialog.getByRole('button', { name: '应用', exact: true }).click()
    await expect.poll(() => urls.some((url) => {
      const filters = JSON.parse(new URL(url).searchParams.get('columnFilters') || '[]') as Array<{ field: string; operator: string }>
      return filters.some((item) => item.field === field && item.operator === 'between')
    })).toBe(true)
  }

  await page.getByRole('button', { name: '字段配置', exact: true }).click()
  const fields = page.getByRole('dialog', { name: '字段配置', exact: true })
  await fields.getByRole('textbox', { name: '搜索字段' }).fill('时间')
  for (const label of ['创建时间', '更新时间']) {
    await expect(fields.getByRole('button', { name: `隐藏${label}`, exact: true })).toBeVisible()
  }
  await page.screenshot({ path: info.outputPath('labor-time-fields.png') })
  await fields.getByRole('button', { name: '隐藏创建时间', exact: true }).click()
  await expect(created).toHaveCount(0)
  await expect.poll(() => page.evaluate((key) => JSON.parse(localStorage.getItem(key) || '{}').hidden?.includes('createdAt'), laborColumnStorageKey)).toBe(true)
  await page.reload()
  await expect(page.locator('tbody tr')).toHaveCount(2)
  await expect(created).toHaveCount(0)
  await expect(updated).toBeVisible()
  expect(writes).toEqual([])
})
