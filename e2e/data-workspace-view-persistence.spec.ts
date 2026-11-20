import { expect, test, type Page, type Route } from '@playwright/test'
import { emptyDataWorkspaceViewState, type DataWorkspaceViewState, type DataWorkspaceNamedView } from '../web/src/dataWorkspaceViewStore'

const category = '供应商花名册'
const viewId = '00000000-0000-4000-8000-000000000011'
type Store = { views: DataWorkspaceNamedView[]; writes: { method: string; body: Record<string, unknown> }[]; businessWrites: string[] }
function initialStore(): Store {
  return { views: [
    { id: viewId, name: '重复判断', kind: 'table', state: emptyDataWorkspaceViewState(), revision: 1, sortOrder: 0, isDefault: true },
    { id: '00000000-0000-4000-8000-000000000012', name: '表格', kind: 'table', state: emptyDataWorkspaceViewState(), revision: 1, sortOrder: 1, isDefault: false },
  ], writes: [], businessWrites: [] }
}
async function setup(page: Page, options: { canEdit?: boolean; store?: Store; patch?: (route: Route) => Promise<void> } = {}) {
  const store = options.store ?? initialStore(), canEdit = options.canEdit !== false
  await page.route('**/api/auth/me', (route) => route.fulfill({ json: { user: {
    unionId: canEdit ? 'on_editor' : 'on_reader', name: canEdit ? '编辑人员' : '只读人员', roles: [{ code: 'purchaser', name: '采购员' }],
    permissions: [{ workspace: 'data', actionKey: 'workspace.access', fieldKey: null, effect: 'allow' }],
  } } }))
  await page.route('**/api/data/tables', (route) => route.fulfill({ json: { tables: [{
    category, idField: '序号', total: 1, pending: 0, permissions: { canRead: true, canEdit, canManage: false },
  }] } }))
  await page.route(/\/api\/data\/tables\/[^/]+\/views(?:\/[^/]+)?$/, async (route) => {
    const method = route.request().method(), body = method === 'GET' ? {} : route.request().postDataJSON() as Record<string, unknown>
    if (method !== 'GET') store.writes.push({ method, body })
    if (method === 'PATCH') {
      if (options.patch) return options.patch(route)
      const id = route.request().url().split('/').at(-1), view = store.views.find((item) => item.id === id)!
      if (body.revision !== view.revision) return route.fulfill({ status: 409, json: { error: 'data_workspace_view_conflict' } })
      if (body.isDefault) store.views.forEach((item) => { if (item.isDefault && item.id !== view.id) { item.isDefault = false; item.revision = (item.revision ?? 0) + 1 } })
      Object.assign(view, body, { revision: (view.revision ?? 0) + 1 })
      return route.fulfill({ json: { view, views: store.views } })
    }
    if (method === 'POST') {
      const view = { ...body, revision: 1, sortOrder: store.views.length, isDefault: false } as DataWorkspaceNamedView
      store.views.push(view)
      return route.fulfill({ json: { view } })
    }
    if (method === 'PUT') {
      store.views = (body.views as { id: string }[]).map((item, index) => ({ ...store.views.find((view) => view.id === item.id)!, sortOrder: index }))
    }
    if (method === 'DELETE') {
      const id = route.request().url().split('/').at(-1)
      store.views = store.views.filter((view) => view.id !== id)
    }
    return route.fulfill({ json: { views: store.views } })
  })
  await page.route('**/api/data/purchasers', async (route) => {
    if (route.request().method() !== 'GET') store.businessWrites.push(route.request().method() + ' ' + route.request().url())
    await route.fulfill({ json: { users: [], labels: {} } })
  })
  await page.route(/\/api\/data\/tables\/[^/]+\/records\/[^/?]+$/, async (route) => {
    if (route.request().method() !== 'GET') store.businessWrites.push(route.request().method() + ' ' + route.request().url())
    await route.fulfill({ status: 500, json: { error: 'unexpected_business_write' } })
  })
  await page.route('**/api/data/tables/*/records?*', (route) => route.fulfill({ json: {
    category, idField: '序号', columns: ['供应商名称', '采购员', '货期'],
    records: [{ id: '00000000-0000-4000-8000-000000000001', businessId: '1', category,
      sourceVersion: 1, syncStatus: 'synced', values: { 供应商名称: '测试供应商', 采购员: '', 货期: 20 }, images: [] }],
    filterFields: [{ field: '重复判断', type: 'text', options: [] }], page: 1, pageSize: 200, total: 1, hasMore: false,
  } }))
  await page.goto('/data?table=' + encodeURIComponent(category))
  await expect(page.getByRole('tab', { name: store.views.length ? '重复判断' : '表格', exact: true })).toHaveAttribute('aria-selected', 'true', { timeout: 60_000 })
  await expect(page.locator('[data-workspace-cell][data-column="供应商名称"]')).toHaveText('测试供应商', { timeout: 60_000 })
  const tools = page.getByRole('group', { name: '数据表工具', exact: true })
  await expect(tools).toBeVisible()
  expect(await tools.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
  expect(await tools.getByRole('button', { name: '修改日志', exact: true }).evaluate((element) => getComputedStyle(element).whiteSpace)).toBe('nowrap')
  return store
}
const searchBox = (page: Page) => page.getByRole('textbox', { name: '搜索', exact: true })
const saveButton = (page: Page) => page.getByRole('button', { name: '保存视图设置', exact: true })
const menuButton = (page: Page, name: string) => page.getByRole('button', { name: '更多视图操作：' + name, exact: true })

test('操作设置返回保留非默认视图和未保存搜索，刷新仍读取公共默认视图', async ({ page }) => {
  test.setTimeout(120_000)
  const store = await setup(page)
  await page.getByRole('tab', { name: '表格', exact: true }).click()
  await searchBox(page).fill('这次未保存的条件')
  await expect(saveButton(page)).toBeVisible()
  await page.getByRole('link', { name: '操作设置', exact: true }).click()
  await page.getByRole('radio', { name: '表头筛选排序', exact: true }).check()
  await page.goBack()
  await expect(page.getByRole('tab', { name: '表格', exact: true })).toHaveAttribute('aria-selected', 'true')
  await expect(searchBox(page)).toHaveValue('这次未保存的条件')
  await expect(saveButton(page)).toBeVisible()
  expect(store.writes).toEqual([])
  await page.reload()
  await expect(page.getByRole('tab', { name: '重复判断', exact: true })).toHaveAttribute('aria-selected', 'true', { timeout: 30_000 })
  await expect(searchBox(page)).toHaveValue('')
  await expect(page.locator('thead [data-workspace-header-filter-trigger]').first()).toBeVisible()
})

test('public view settings save explicitly and restore for another account after reload', async ({ page, context }) => {
  const store = await setup(page)
  await searchBox(page).fill('目标供应商')
  await expect(saveButton(page)).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('view-save-settings.png') })
  await page.waitForTimeout(750)
  expect(store.writes).toHaveLength(0)
  await saveButton(page).click()
  await expect(saveButton(page)).toHaveCount(0)
  await expect(page.getByRole('status').filter({ hasText: '视图已保存' })).toBeVisible()
  expect(store.views[0].state.search).toBe('目标供应商')
  expect(store.businessWrites).toEqual([])
  const reader = await context.newPage()
  await setup(reader, { canEdit: false, store })
  await expect(searchBox(reader)).toHaveValue('目标供应商')
  await expect(reader.getByRole('button', { name: '创建公共视图' })).toHaveCount(0)
  await reader.close()
  await page.bringToFront()
  await page.reload()
  await expect(searchBox(page)).toHaveValue('目标供应商')
})

test('duplicate keys grouping and non-empty filter persist only after explicit save', async ({ page }) => {
  test.setTimeout(120_000)
  const store = await setup(page)
  await page.getByRole('button', { name: '重复判断', exact: true }).click()
  await page.getByRole('dialog', { name: '选择重复判断列' }).getByRole('button', { name: '供应商名称', exact: true }).click()
  await page.keyboard.press('Escape')
  await page.locator('[data-workspace-filter-trigger]').click()
  const filters = page.getByRole('dialog', { name: '设置筛选条件', exact: true })
  await filters.getByRole('button', { name: '添加条件', exact: true }).click()
  await filters.getByRole('button', { name: '第1条筛选字段', exact: true }).click()
  await page.getByRole('listbox', { name: '第1条筛选字段', exact: true }).getByRole('option', { name: '重复判断', exact: true }).click()
  await filters.getByRole('button', { name: '第1条筛选操作', exact: true }).click()
  await page.getByRole('option', { name: '不为空', exact: true }).click()
  await page.keyboard.press('Escape')
  await saveButton(page).click()
  await expect(saveButton(page)).toHaveCount(0)
  expect(store.views[0].state.duplicateKeyFields).toEqual(['供应商名称'])
  expect(store.views[0].state.columnFilters).toEqual([{ field: '重复判断', values: [], empty: 'not_empty' }])
  await page.reload()
  await expect(page.getByRole('button', { name: '重复判断 · 1列', exact: true })).toBeVisible({ timeout: 60_000 })
  await expect(page.getByRole('button', { name: '分组 · 供应商名称', exact: true })).toBeVisible()
  await expect(page.locator('[data-workspace-filter-count]')).toHaveText('1')
  await expect(page.getByRole('button', { name: '清除重复判断：不为空', exact: true })).toHaveCount(0)
  await page.locator('[data-workspace-filter-trigger]').click()
  await expect(filters.getByRole('button', { name: '第1条筛选字段', exact: true })).toHaveText('重复判断')
  await expect(filters.getByRole('button', { name: '第1条筛选操作', exact: true })).toHaveText('不为空')
})

test('switch offers save or discard and restore returns to shared baseline', async ({ page }) => {
  const store = await setup(page)
  await searchBox(page).fill('临时条件')
  await page.getByRole('button', { name: '还原', exact: true }).click()
  await expect(searchBox(page)).toHaveValue('')
  await searchBox(page).fill('保存后切换')
  await page.getByRole('tab', { name: '表格', exact: true }).click()
  await page.getByRole('button', { name: '保存并切换', exact: true }).click()
  await expect(searchBox(page)).toHaveValue('')
  expect(store.views[0].state.search).toBe('保存后切换')
  await searchBox(page).fill('不保存')
  await page.getByRole('tab', { name: '重复判断', exact: true }).click()
  await page.getByRole('button', { name: '放弃调整并切换', exact: true }).click()
  await expect(searchBox(page)).toHaveValue('保存后切换')
  expect(store.writes).toHaveLength(1)
})

test('failed save keeps changes and retry works without a false success', async ({ page }) => {
  let attempts = 0
  const store = initialStore()
  await setup(page, { store, patch: async (route) => {
    attempts++
    if (attempts === 1) return route.fulfill({ status: 503, json: { error: 'data_workspace_views_unavailable' } })
    store.views[0].state = route.request().postDataJSON().state as DataWorkspaceViewState
    store.views[0].revision = 2
    return route.fulfill({ json: { view: store.views[0], views: store.views } })
  } })
  await searchBox(page).fill('待重试设置')
  await saveButton(page).click()
  await expect(page.getByText('公共视图保存失败，当前调整仍保留，请重试。', { exact: true })).toBeVisible()
  await expect(searchBox(page)).toHaveValue('待重试设置')
  await page.getByRole('button', { name: '重试保存视图', exact: true }).click()
  await expect(saveButton(page)).toHaveCount(0)
  expect(store.views[0].state.search).toBe('待重试设置')
  expect(attempts).toBe(2)
})

test('legacy API without view revisions reports an actionable error instead of silent save', async ({ page }) => {
  const store = initialStore()
  store.views.forEach((view) => { delete view.revision })
  await setup(page, { store })
  await searchBox(page).fill('保留当前调整')
  await saveButton(page).click()
  await expect(page.getByText('当前服务尚未启用公共视图保存，请联系管理员更新服务后重试；当前调整仍保留。', { exact: true })).toBeVisible()
  await expect(searchBox(page)).toHaveValue('保留当前调整')
  await expect(saveButton(page)).toBeVisible()
  await expect(page.getByRole('status').filter({ hasText: '视图已保存' })).toHaveCount(0)
  expect(store.writes).toEqual([])
  expect(store.businessWrites).toEqual([])
})

test('save accepts normalized server object key ordering and clears dirty state', async ({ page }) => {
  const store = initialStore()
  await setup(page, { store, patch: async (route) => {
    const state = route.request().postDataJSON().state as DataWorkspaceViewState
    store.views[0].state = Object.fromEntries(Object.entries(state).reverse()) as DataWorkspaceViewState
    store.views[0].revision = 2
    await route.fulfill({ json: { view: store.views[0], views: store.views } })
  } })
  await searchBox(page).fill('已保存条件')
  await saveButton(page).click()
  await expect(saveButton(page)).toHaveCount(0)
  await expect(page.getByRole('status').filter({ hasText: '视图已保存' })).toBeVisible()
  await expect(searchBox(page)).toHaveValue('已保存条件')
})

test('read-only adjustments stay temporary and never write on leave or reload', async ({ page }) => {
  const store = await setup(page, { canEdit: false })
  await searchBox(page).fill('只读临时搜索')
  await expect(page.getByText('临时调整，仅当前页面生效', { exact: true })).toBeVisible()
  await expect(saveButton(page)).toHaveCount(0)
  await expect(page.getByRole('button', { name: /^更多视图操作/ })).toHaveCount(0)
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
  await page.reload()
  await expect(searchBox(page)).toHaveValue('')
  expect(store.writes).toHaveLength(0)
})

test('create rename duplicate default reorder and confirmed delete use shared settings', async ({ page }) => {
  const store = await setup(page)
  await page.getByRole('button', { name: '创建公共视图', exact: true }).click()
  await page.getByRole('textbox', { name: '公共视图名称', exact: true }).fill('共享采购视图')
  await page.getByRole('button', { name: '创建视图', exact: true }).click()
  await expect(page.getByRole('tab', { name: '共享采购视图', exact: true })).toHaveAttribute('aria-selected', 'true')
  await menuButton(page, '共享采购视图').click()
  await page.getByRole('button', { name: '重命名', exact: true }).click()
  const rename = page.getByRole('textbox', { name: '重命名视图', exact: true })
  await rename.fill('公共采购')
  await rename.press('Enter')
  await expect(page.getByRole('tab', { name: '公共采购', exact: true })).toBeVisible()
  await menuButton(page, '公共采购').click()
  await page.getByRole('button', { name: '设为默认视图', exact: true }).click()
  await expect(page.getByRole('dialog', { name: '管理公共视图：公共采购', exact: true })).toHaveCount(0)
  await page.reload()
  await expect(page.getByRole('tab', { name: '公共采购', exact: true })).toHaveAttribute('aria-selected', 'true')
  await menuButton(page, '公共采购').click()
  await page.getByRole('button', { name: '复制视图', exact: true }).click()
  await expect(page.getByRole('tab', { name: '公共采购 的副本', exact: true })).toHaveAttribute('aria-selected', 'true')
  await expect(page.locator('[data-public-view-item]').last()).toHaveAttribute('draggable', 'true')
  await page.locator('[data-public-view-item]').last().getByTitle('拖拽排序', { exact: true }).dragTo(page.locator('[data-public-view-item]').first().getByRole('tab'))
  await expect.poll(() => store.writes.filter((item) => item.method === 'PUT').length).toBe(1)
  await menuButton(page, '公共采购 的副本').click()
  await page.getByRole('button', { name: '删除视图', exact: true }).click()
  expect(store.writes.filter((item) => item.method === 'DELETE')).toHaveLength(0)
  const confirm = page.getByRole('dialog', { name: '删除公共视图', exact: true })
  await expect(confirm).toBeVisible()
  await expect(confirm).toHaveAttribute('aria-modal', 'true')
  await confirm.screenshot({ path: test.info().outputPath('public-view-delete-confirmation.png') })
  await page.getByRole('button', { name: '取消', exact: true }).click()
  await menuButton(page, '公共采购 的副本').click()
  await page.getByRole('button', { name: '删除视图', exact: true }).click()
  await confirm.getByRole('button', { name: '删除视图', exact: true }).click()
  await expect(page.getByRole('tab', { name: '公共采购 的副本', exact: true })).toHaveCount(0)
  expect(store.businessWrites).toEqual([])
  await menuButton(page, '公共采购').click()
  await page.screenshot({ path: '.tmp/data-public-views-' + test.info().project.name + '.png' })
  const panel = page.getByRole('dialog', { name: '管理公共视图：公共采购', exact: true })
  const bounds = await panel.boundingBox()
  expect(bounds!.x).toBeGreaterThanOrEqual(0)
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(page.viewportSize()!.width)
})

test('concurrent public change shows conflict and preserves the current draft', async ({ page }) => {
  const store = await setup(page)
  store.views[0].revision = 2
  store.views[0].state.search = '另一人保存的条件'
  await searchBox(page).fill('我的待保存条件')
  await saveButton(page).click()
  await expect(page.getByText('公共视图已被其他人修改或删除，当前调整仍保留，请重新加载后再操作。', { exact: true })).toBeVisible()
  await expect(searchBox(page)).toHaveValue('我的待保存条件')
  expect(store.views[0].state.search).toBe('另一人保存的条件')
  await page.getByRole('button', { name: '重新加载视图', exact: true }).click()
  await expect(searchBox(page)).toHaveValue('另一人保存的条件')
})

test('retired private caches cannot replace the public view list', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('aibj.dataWorkspace.v1', JSON.stringify({ tables: { '供应商花名册': { views: [{ id: 'private', name: '旧个人私有视图', kind: 'table', state: { search: '不应恢复' } }], activeViewId: 'private' } } }))
  })
  const store = await setup(page)
  await expect(page.getByRole('tab', { name: '旧个人私有视图', exact: true })).toHaveCount(0)
  await expect(searchBox(page)).toHaveValue('')
  expect(store.writes).toHaveLength(0)
})


test('focus refresh applies shared updates but preserves unsaved local adjustments', async ({ page }) => {
  const store = await setup(page, { canEdit: false })
  store.views[0].state.search = '其他人刚保存'
  store.views[0].revision = 2
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(searchBox(page)).toHaveValue('其他人刚保存')
  await searchBox(page).fill('我的临时筛选')
  store.views[0].state.search = '新的公共条件'
  store.views[0].revision = 3
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(searchBox(page)).toHaveValue('我的临时筛选')
  expect(store.writes).toHaveLength(0)
})

test('empty public table can explicitly save its first view without importing private state', async ({ page }) => {
  const store: Store = { views: [], writes: [], businessWrites: [] }
  await setup(page, { store })
  await searchBox(page).fill('首次公共筛选')
  await saveButton(page).click()
  await expect(saveButton(page)).toHaveCount(0)
  await expect(page.getByRole('status').filter({ hasText: '视图已保存' })).toBeVisible()
  await expect.poll(() => store.views.length).toBe(1)
  expect(store.views[0].name).toBe('表格')
  expect(store.views[0].state.search).toBe('首次公共筛选')
  expect(store.writes[0].method).toBe('POST')
})

test('rename escape cancels without writes and duplicate names remain editable', async ({ page }) => {
  const store = await setup(page)
  await menuButton(page, '重复判断').click()
  await page.getByRole('button', { name: '重命名', exact: true }).click()
  let input = page.getByRole('textbox', { name: '重命名视图', exact: true })
  await input.fill('不应保存')
  await input.press('Escape')
  expect(store.writes).toHaveLength(0)
  await menuButton(page, '重复判断').click()
  await page.getByRole('button', { name: '重命名', exact: true }).click()
  input = page.getByRole('textbox', { name: '重命名视图', exact: true })
  await input.fill('表格')
  await input.press('Enter')
  await expect(page.getByText('视图名称已存在，请换一个名称。', { exact: true })).toBeVisible()
  await expect(input).toBeVisible()
  expect(store.writes).toHaveLength(0)
  await input.press('Escape')
})

test('popup closes when clicking blank space inside the full-width view row', async ({ page }) => {
  await setup(page)
  await menuButton(page, '重复判断').click()
  await expect(page.getByRole('dialog', { name: '管理公共视图：重复判断', exact: true })).toBeVisible()
  const row = page.getByRole('tablist', { name: '公共视图' })
  const bounds = await row.boundingBox()
  await page.mouse.click(bounds!.x + bounds!.width - 5, bounds!.y + 5)
  await expect(page.getByRole('dialog', { name: '管理公共视图：重复判断', exact: true })).toHaveCount(0)
})

test('public deletion failure stays in its modal and can retry without business writes', async ({ page }) => {
  const store = await setup(page)
  let attempts = 0
  await page.route('**/api/data/tables/*/views/' + store.views[1].id, async (route) => {
    if (route.request().method() === 'DELETE' && ++attempts === 1) return route.fulfill({ status: 503, json: { error: 'data_workspace_views_unavailable' } })
    return route.fallback()
  })
  await menuButton(page, '表格').click()
  await page.getByRole('button', { name: '删除视图', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '删除公共视图', exact: true })
  await dialog.getByRole('button', { name: '删除视图', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('公共视图保存失败')
  await expect(page.getByRole('tab', { name: '表格', exact: true })).toBeVisible()
  await dialog.getByRole('button', { name: '删除视图', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByRole('tab', { name: '表格', exact: true })).toHaveCount(0)
  expect(attempts).toBe(2)
  expect(store.businessWrites).toEqual([])
})
