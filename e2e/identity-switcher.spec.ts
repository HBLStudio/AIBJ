import { expect, test, type Page } from '@playwright/test'

async function mockIdentityPage(page: Page, initialRole: string | null = null) {
  let actingRole = initialRole
  const selectedRoles: Array<string | null> = []
  await page.route('**/api/auth/me', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ user: {
      unionId: 'e2e-admin-union',
      name: '测试管理员',
      avatarUrl: null,
      roles: [{ code: 'super_admin', name: '超级管理员' }],
      actingRoleCode: actingRole,
      permissions: (actingRole === 'order_follower' ? ['production'] : actingRole === 'sales' ? ['quotation', 'production'] : ['quotation', 'production', 'operations'])
        .map((workspace) => ({ workspace, actionKey: 'workspace.access', fieldKey: null, effect: 'allow' })),
    } }),
  }))
  await page.route('**/api/auth/acting-role', async (route) => {
    actingRole = (route.request().postDataJSON() as { roleCode: string | null }).roleCode
    selectedRoles.push(actingRole)
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ actingRoleCode: actingRole }) })
  })
  await page.route('**/api/production-workspace**', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ records: [], total: 0, page: 1, pageSize: 10, summary: { all: 0, cad_submit: 0, cad: 0, supplier: 0, sample: 0, follow: 0, done: 0, void: 0 } }),
  }))
  await page.route('**/api/quotes?*', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ quotes: [], total: 0, summary: { all: 0, businessConfirmation: 0, quoteReview: 0, approved: 0, returned: 0 } }),
  }))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  return selectedRoles
}

test('restores the administrator after reloading a simulated follower without requesting operations users', async ({ page }) => {
  const selectedRoles = await mockIdentityPage(page, 'order_follower')
  let userRequests = 0
  await page.route('**/api/admin/users', async (route) => {
    userRequests += 1
    await route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ error: 'super_admin_required', requestId: 'users-denied' }) })
  })

  await page.goto('/production-orders')
  await page.reload()
  await page.getByRole('button', { name: '当前：测试管理员 · 跟单员', exact: true }).click()
  const panel = page.locator('[data-floating-window]')
  await expect(panel.getByRole('button', { name: '超级管理员（我的实际身份）' })).toBeEnabled()
  await expect(panel.getByRole('button', { name: '测试管理员 · 业务员', exact: true })).toBeEnabled()
  expect(userRequests).toBe(0)
  await panel.getByRole('button', { name: '测试管理员 · 业务员', exact: true }).click()
  await expect(page.getByRole('button', { name: '当前：测试管理员 · 业务员', exact: true })).toBeVisible()
  await page.getByRole('button', { name: '当前：测试管理员 · 业务员', exact: true }).click()
  expect(userRequests).toBe(0)
  await panel.getByRole('button', { name: '超级管理员（我的实际身份）' }).click()
  await expect(page.getByRole('button', { name: '身份切换', exact: true })).toBeVisible()
  await expect(page.getByText('当前身份为“测试管理员 · 业务员”')).toHaveCount(0)
  expect(selectedRoles).toEqual(['sales', null])
  expect(userRequests).toBe(0)
})

test('keeps own role controls available during user-list loading', async ({ page }) => {
  await mockIdentityPage(page)
  let finishLoading: (() => void) | undefined
  const pending = new Promise<void>((resolve) => { finishLoading = resolve })
  await page.route('**/api/admin/users', async (route) => {
    await pending
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ users: [] }) })
  })
  await page.goto('/production-orders')
  await page.getByRole('button', { name: '身份切换', exact: true }).click()
  const panel = page.locator('[data-floating-window]')
  await expect(panel.getByText('正在读取用户权限…')).toBeVisible()
  try {
    await expect(panel.getByRole('button', { name: '超级管理员（我的实际身份）' })).toBeEnabled()
    await expect(panel.getByRole('button', { name: '测试管理员 · 跟单员', exact: true })).toBeEnabled()
  } finally {
    finishLoading?.()
  }
  await expect(panel.getByText('正在读取用户权限…')).toHaveCount(0)
})

test('can switch roles when user permissions fail to load', async ({ page }) => {
  const selectedRoles = await mockIdentityPage(page)
  await page.route('**/api/admin/users', async (route) => route.fulfill({
    status: 503,
    contentType: 'application/json',
    body: JSON.stringify({ error: 'admin_users_failed', requestId: 'users-failed' }),
  }))
  await page.goto('/production-orders')
  await page.getByRole('button', { name: '身份切换', exact: true }).click()
  const panel = page.locator('[data-floating-window]')
  await expect(panel.getByText('无法读取用户权限，请稍后重试。 请求 ID：users-failed')).toBeVisible()
  await expect(panel.getByRole('button', { name: '超级管理员（我的实际身份）' })).toBeEnabled()
  await panel.getByRole('button', { name: '测试管理员 · 跟单员', exact: true }).click()
  await page.getByRole('button', { name: '当前：测试管理员 · 跟单员', exact: true }).click()
  await panel.getByRole('button', { name: '超级管理员（我的实际身份）' }).click()
  await expect(page.getByRole('button', { name: '身份切换', exact: true })).toBeVisible()
  expect(selectedRoles).toEqual(['order_follower', null])
})

test('allows retrying a failed role switch without reloading the user list', async ({ page }) => {
  const selectedRoles = await mockIdentityPage(page, 'order_follower')
  await page.route('**/api/admin/users', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ users: [] }) }))
  let failNextSwitch = true
  await page.route('**/api/auth/acting-role', async (route) => {
    if (!failNextSwitch) return route.fallback()
    failNextSwitch = false
    await route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: 'invalid_acting_role', requestId: 'switch-failed' }) })
  })
  await page.goto('/production-orders')
  await page.getByRole('button', { name: '当前：测试管理员 · 跟单员', exact: true }).click()
  const panel = page.locator('[data-floating-window]')
  await panel.getByRole('button', { name: '超级管理员（我的实际身份）' }).click()
  await expect(panel.getByText('身份角色无效，请重新选择。 请求 ID：switch-failed')).toBeVisible()
  await expect(panel.getByRole('button', { name: '超级管理员（我的实际身份）' })).toBeEnabled()
  await expect(panel.getByRole('button', { name: '重新读取用户权限' })).toHaveCount(0)
  await panel.getByRole('button', { name: '超级管理员（我的实际身份）' }).click()
  await expect(page.getByRole('button', { name: '身份切换', exact: true })).toBeVisible()
  expect(selectedRoles).toEqual([null])
})

test('refreshes table grants when reopening the picker and shows data navigation in a labor-reader preview', async ({ page }) => {
  await mockIdentityPage(page)
  let hasTableGrant = false
  let userRequests = 0
  await page.route('**/api/admin/users', async (route) => {
    userRequests += 1
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ users: [{
      unionId: 'rate-editor', name: '汇率维护人员', avatarUrl: null, isActive: true,
      roles: [{ code: 'labor_fee_reader', name: '确认工费只读' }],
      permissions: (hasTableGrant ? ['labor', 'data'] : ['labor']).map((workspace) => ({
        workspace, actionKey: 'workspace.access', fieldKey: null, effect: 'allow',
      })),
    }] }) })
  })
  await page.goto('/settings')
  const picker = page.getByRole('button', { name: '身份切换', exact: true })
  const panel = page.locator('[data-floating-window]')
  await picker.click()
  await expect(panel.getByRole('button', { name: '汇率维护人员 确认工费只读' })).toBeVisible()
  await picker.click()
  hasTableGrant = true
  await picker.click()
  await expect.poll(() => userRequests).toBe(2)
  await expect(panel.getByText('正在读取用户权限…')).toHaveCount(0)
  await panel.getByRole('button', { name: '汇率维护人员 确认工费只读' }).click()
  await expect(page.getByRole('button', { name: '预览：汇率维护人员 · 确认工费只读', exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: '数据管理', exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: '工费审核', exact: true })).toBeVisible()
})
