import { expect, test } from '@playwright/test'

test('供应商名册采购员支持姓名下拉筛选、搜索与按采购员中文名分组', async ({ page }) => {
  const category = '供应商花名册'
  const allRecords = [
    {
      id: 'sup-1',
      businessId: 'SUP-01000',
      feishuRecordId: null,
      sourceVersion: 1,
      syncStatus: 'synced',
      lastSyncError: null,
      values: { 供应商唯一编号: 'SUP-01000', 供应商名称: '广州市德仁饰品有限公司', 采购员: 'on_kuang', 货期: '20' },
      images: [],
    },
    {
      id: 'sup-2',
      businessId: 'SUP-01001',
      feishuRecordId: null,
      sourceVersion: 1,
      syncStatus: 'synced',
      lastSyncError: null,
      values: { 供应商唯一编号: 'SUP-01001', 供应商名称: '海丰县珠宝饰品厂', 采购员: 'on_liufu', 货期: '15' },
      images: [],
    },
  ]
  const nameByUnion: Record<string, string> = { on_kuang: '邝春丽', on_liufu: '刘付玉霞' }
  const seenColumnFilters: string[] = []

  await page.addInitScript(() => {
    window.EventSource = class extends EventTarget {
      readyState = 1
      close() { this.readyState = 2 }
    } as unknown as typeof EventSource
  })

  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url())
    const path = decodeURIComponent(url.pathname)
    if (path === '/api/auth/me') {
      return route.fulfill({
        json: {
          user: {
            unionId: 'e2e-admin',
            name: '管理员',
            enName: null,
            email: null,
            avatarUrl: null,
            roles: [{ code: 'super_admin', name: '超级管理员' }],
          },
        },
      })
    }
    if (path === '/api/data/tables') {
      return route.fulfill({
        json: {
          tables: [{
            category,
            idField: '供应商唯一编号',
            total: allRecords.length,
            pending: 0,
            permissions: { canRead: true, canEdit: true, canManage: true },
          }],
        },
      })
    }
    if (path === '/api/data/purchasers') {
      return route.fulfill({
        json: {
          users: [
            { unionId: 'on_kuang', name: '邝春丽', avatarUrl: null },
            { unionId: 'on_liufu', name: '刘付玉霞', avatarUrl: null },
          ],
          labels: nameByUnion,
        },
      })
    }
    if (path === `/api/data/tables/${category}/records`) {
      const rawFilters = url.searchParams.get('columnFilters')
      if (rawFilters) seenColumnFilters.push(rawFilters)
      let filtered = [...allRecords]
      if (rawFilters) {
        const parsed = JSON.parse(rawFilters) as Array<{ field: string; values?: string[]; operator?: string }>
        for (const f of parsed) {
          if (f.field === '采购员' && f.values?.length) {
            filtered = filtered.filter((r) => f.values!.includes(nameByUnion[r.values.采购员] ?? r.values.采购员))
          }
        }
      }
      return route.fulfill({
        json: {
          category,
          idField: '供应商唯一编号',
          records: filtered,
          columns: ['供应商唯一编号', '供应商名称', '采购员', '货期'],
          filterFields: [
            { label: '供应商唯一编号', type: 'text', options: [] },
            { label: '供应商名称', type: 'text', options: [] },
            { label: '采购员', type: 'select', options: ['刘付玉霞', '邝春丽'] },
            { label: '货期', type: 'number', options: [] },
          ],
          page: 1,
          pageSize: 200,
          total: filtered.length,
          hasMore: false,
        },
      })
    }
    return route.fulfill({ json: { views: [], records: [], notifications: [], unreadCount: 0, users: [], total: 0 } })
  })

  await page.goto('/data')
  await expect(page.getByText('广州市德仁饰品有限公司')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByText('海丰县珠宝饰品厂')).toBeVisible()

  // 1. Group by 采购员 shows Chinese names instead of union_id
  await page.getByRole('button', { name: '分组', exact: true }).click()
  await page.getByRole('dialog', { name: '选择分组字段' }).getByRole('button', { name: '采购员', exact: true }).click()
  await expect(page.locator('tbody').getByText('on_kuang')).toHaveCount(0)
  await expect(page.locator('tbody button').filter({ hasText: '邝春丽' }).first()).toBeVisible()

  // Clear group before testing filter
  await page.getByRole('button', { name: '分组 · 采购员', exact: true }).click()
  await page.getByRole('dialog', { name: '选择分组字段' }).getByRole('button', { name: '取消分组', exact: true }).click()

  // 2. Filter panel shows dropdown options for 采购员 and filters by Chinese name
  await page.getByRole('button', { name: '筛选', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '设置筛选条件' })
  await dialog.getByRole('button', { name: '添加条件' }).click()
  await dialog.getByRole('button', { name: '第1条筛选字段' }).click()
  await page.getByRole('option', { name: '采购员', exact: true }).click()
  await dialog.getByRole('button', { name: '候选值' }).click()
  await page.getByRole('option', { name: '邝春丽', exact: true }).click()
  await expect.poll(() => seenColumnFilters.some((raw) => raw.includes('邝春丽'))).toBe(true)
  await expect(page.getByText('广州市德仁饰品有限公司')).toBeVisible()
  await expect(page.getByText('海丰县珠宝饰品厂')).toHaveCount(0)
})
