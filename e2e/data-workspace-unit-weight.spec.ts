import { expect, test } from '@playwright/test'

test('keeps three decimal places for 单位重量(g) in the data workspace table', async ({ page }) => {
  await page.route('**/api/auth/me', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      user: {
        unionId: 'e2e-quoter-union',
        name: '测试报价员',
        enName: null,
        email: 'quoter@example.com',
        avatarUrl: null,
        roles: [{ code: 'quoter', name: '报价员' }],
      },
    }),
  }))
  await page.route(/\/api\/data\/tables\/[^/]+\/views(?:\/[^/]+)?(?:\?.*)?$/, async (route) => {
    if (route.request().method() === 'GET') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ views: [] }) })
      return
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ views: [] }) })
  })
  await page.route('**/api/data/tables', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      tables: [{ category: '链条表', total: 2, pending: 0, idField: '链条ID', permissions: { canRead: true, canEdit: true, canManage: false } }],
    }),
  }))
  await page.route('**/api/data/tables/*/records?*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        category: '链条表',
        idField: '链条ID',
        records: [{
          id: '11111111-1111-4111-8111-111111111111',
          category: '链条表',
          businessId: 'LT-18K-0883',
          feishuRecordId: 'recChain1',
          sourceVersion: 2,
          syncStatus: 'synced',
          lastSyncError: null,
          values: { 链条ID: 'LT-18K-0883', 金属材质: '18K', '单位重量(g)': '0.032' },
          images: [],
        }, {
          id: '22222222-2222-4222-8222-222222222222',
          category: '链条表',
          businessId: 'LT-10K-0885',
          feishuRecordId: 'recChain2',
          sourceVersion: 2,
          syncStatus: 'synced',
          lastSyncError: null,
          values: { 链条ID: 'LT-10K-0885', 金属材质: '10K', '单位重量(g)': '0.02' },
          images: [],
        }],
        columns: ['链条ID', '金属材质', '单位重量(g)'],
        filterFields: [
          { label: '金属材质', type: 'select', options: ['18K', '10K'] },
          { label: '单位重量(g)', type: 'number', options: [] },
        ],
        page: 1,
        pageSize: 200,
        total: 2,
        hasMore: false,
      }),
    })
  })

  await page.goto('/data')
  await expect(page.getByRole('navigation', { name: '参考表' }).getByRole('button', { name: /^链条表/ })).toBeVisible()
  const cells = page.locator('[data-workspace-cell][data-column="单位重量(g)"]')
  await expect(cells).toHaveCount(2)
  await expect(cells.nth(0)).toHaveText('0.032')
  await expect(cells.nth(1)).toHaveText('0.020')
  await expect(page.getByText('0.03', { exact: true })).toHaveCount(0)

  await cells.nth(0).click()
  const editor = page.getByRole('textbox', { name: '编辑单位重量(g)' })
  await expect(editor).toHaveValue('0.032')
})
