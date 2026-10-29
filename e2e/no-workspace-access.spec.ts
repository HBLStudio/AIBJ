import { expect, test } from '@playwright/test'

for (const policy of ['legacy', 'empty', 'personal-only', 'denied'] as const) {
  test(`keeps ${policy} accounts on the access request page across entry routes`, async ({ page }) => {
    const permissions = policy === 'legacy' ? undefined : policy === 'personal-only'
      ? ['settings', 'workflow'].map((workspace) => ({ workspace, actionKey: 'workspace.access', fieldKey: null, effect: 'allow' }))
      : policy === 'denied'
        ? ['allow', 'deny'].map((effect) => ({ workspace: 'quotation', actionKey: 'workspace.access', fieldKey: null, effect }))
        : []
    let businessRequests = 0
    await page.route('**/api/**', async (route) => {
      const path = new URL(route.request().url()).pathname
      if (['quotes', 'production-orders', 'labor-fee', 'supplier-contracts', 'data'].includes(path.split('/')[2] ?? '')) businessRequests += 1
      const body = path === '/api/auth/me' ? { user: {
        unionId: 'no-access-union', name: '无权限用户', enName: null, email: null, avatarUrl: null,
        roles: policy === 'denied' ? [{ code: 'sales', name: '业务员' }] : [], permissions,
      } } : path === '/api/access-requests/meta' ? {
        contacts: [{ name: '黄彬琳' }, { name: '王沈翔' }],
        roles: [{ code: 'sales', name: '业务员', description: '申请业务工作台权限' }], canApply: true, latest: null,
      } : { notifications: [], unreadCount: 0 }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
    })
    for (const path of ['/', '/quotes', '/settings', '/workflow']) {
      await page.goto(path)
      await expect(page.getByRole('heading', { name: '还没有工作台权限' })).toBeVisible()
      await expect(page.getByRole('button', { name: '申请权限' })).toBeVisible()
      await expect(page.getByRole('link', { name: '操作设置', exact: true })).toHaveCount(0)
      await expect(page.getByRole('navigation', { name: '业务工作台' })).toHaveCount(0)
      await expect(page.getByRole('navigation', { name: '管理工作台' }).getByRole('link')).toHaveCount(1)
      await expect(page.getByRole('link', { name: '系统说明', exact: true })).toBeVisible()
      await expect(page.getByRole('heading', { name: '操作设置', exact: true })).toHaveCount(0)
    }
    expect(businessRequests).toBe(0)
  })
}

test('a roleless account with a data table grant retains its workspace and settings', async ({ page }) => {
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname
    const body = path === '/api/auth/me' ? { user: {
      unionId: 'table-reader-union', name: '单表授权用户', enName: null, email: null, avatarUrl: null, roles: [],
      permissions: [{ workspace: 'data', actionKey: 'workspace.access', fieldKey: null, effect: 'allow' }],
    } } : path === '/api/data/tables' ? { tables: [] } : { notifications: [], unreadCount: 0 }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  })
  await page.goto('/')
  await expect(page).toHaveURL((url) => url.pathname === '/data')
  await expect(page.getByRole('link', { name: '数据管理', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: '还没有工作台权限' })).toHaveCount(0)
  await page.getByRole('link', { name: '操作设置', exact: true }).click()
  await expect(page).toHaveURL((url) => url.pathname === '/settings')
  await expect(page.getByRole('heading', { name: '操作设置', exact: true })).toBeVisible()
})
