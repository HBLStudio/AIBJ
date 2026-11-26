import { expect, test, type Page } from '@playwright/test'
import { fixture } from './production-table-fixture'

const panel = (page: Page) => page.getByRole('dialog', { name: '设置筛选条件', exact: true })
const trigger = (page: Page) => page.locator('[data-workspace-filter-trigger]')
const view = (page: Page) => page.getByRole('group', { name: '个人视图' }).getByRole('button', { name: /^杨智凯(?: 默认视图)?$/ })

async function setup(page: Page, options: { category?: string; query?: string; filterLogic?: string; isDefault?: boolean; withStatusFilter?: boolean } = {}) {
  const f = await fixture(page, 'design_dev')
  const requests: URL[] = []
  page.on('request', request => { const url = new URL(request.url()); if (url.pathname === '/api/production-workspace') requests.push(url) })
  const saved = { id: 'f42b4016-aa43-4e0b-a2fd-183824dca4f5', name: '杨智凯', sortOrder: 0, isDefault: options.isDefault ?? false, state: {
    order: ['status', 'sku'], visible: ['status', 'sku'], frozen: ['status'], widths: {},
    query: options.query ?? '', status: 'product_media', category: options.category ?? '',
    filters: [{ field: 'handler', values: ['杨智凯'] }, { field: 'followerSku', values: ['MOR'], operator: 'contains' }, ...(options.withStatusFilter ? [{ field: 'status', values: ['待提交样品图'] }] : [])],
    filterLogic: options.filterLogic ?? 'and', sorts: [{ field: 'sku', direction: 'desc' }], sort: { field: 'sku', direction: 'desc' }, pageSize: 500,
  } }
  await page.route('**/api/production-workspace/personal-views', route => route.request().method() === 'GET'
    ? route.fulfill({ json: { views: [saved], maxViews: 20 } }) : route.fallback())
  const saves: unknown[] = []
  let failNextSave = false
  await page.route('**/api/production-workspace/personal-views/' + saved.id, route => {
    if (route.request().method() !== 'PATCH') return route.fallback()
    const body = route.request().postDataJSON()
    saves.push(body)
    if (failNextSave) { failNextSave = false; return route.fulfill({ status: 503, json: { error: 'service_unavailable' } }) }
    Object.assign(saved, body)
    return route.fulfill({ json: { view: saved } })
  })
  await page.reload()
  await view(page).click()
  await expect.poll(() => requests.at(-1)?.searchParams.get('view')).toBe('product_media')
  return { f, requests, saved, saves, failSave: () => { failNextSave = true } }
}

test('旧个人视图的流程范围完整列入筛选，删除时只解除该范围', async ({ page }) => {
  const { requests, f } = await setup(page)
  await expect(trigger(page).locator('[data-workspace-filter-count]')).toHaveText('3')
  await trigger(page).click()
  await expect(panel(page).getByRole('button', { name: '选择流程范围', exact: true })).toHaveText('跟单提交产品影像')
  await expect(panel(page).getByRole('button', { name: '第1条筛选字段', exact: true })).toHaveText('跟单员')
  await panel(page).getByRole('button', { name: '删除流程范围条件', exact: true }).click()
  await expect.poll(() => requests.at(-1)?.searchParams.get('view')).toBe('all')
  expect(JSON.parse(requests.at(-1)!.searchParams.get('columnFilters')!)).toEqual([
    { field: 'handler', values: ['杨智凯'] }, { field: 'followerSku', values: ['MOR'], operator: 'contains' },
  ])
  await expect(trigger(page).locator('[data-workspace-filter-count]')).toHaveText('2')
  await expect(view(page)).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByText('视图有未保存调整', { exact: true })).toBeVisible()
  expect(f.writes).toEqual([])
})

test('删除流程范围保留另行设置的流程状态字段条件', async ({ page }) => {
  const { requests } = await setup(page, { withStatusFilter: true })
  await expect(trigger(page).locator('[data-workspace-filter-count]')).toHaveText('4')
  await trigger(page).click()
  await expect(panel(page).getByRole('button', { name: '第3条筛选字段', exact: true })).toHaveText('流程状态')
  await panel(page).getByRole('button', { name: '删除流程范围条件', exact: true }).click()
  await expect.poll(() => requests.at(-1)?.searchParams.get('view')).toBe('all')
  expect(JSON.parse(requests.at(-1)!.searchParams.get('columnFilters')!)).toContainEqual({ field: 'status', values: ['待提交样品图'] })
  await expect(panel(page).getByRole('button', { name: '第3条筛选字段', exact: true })).toHaveText('流程状态')
  await expect(trigger(page).locator('[data-workspace-filter-count]')).toHaveText('3')
})

test('流程分类与搜索可编辑，保存失败保留调整并可重试，重开恢复完整条件', async ({ page }, info) => {
  test.setTimeout(90_000)
  const { requests, saved, failSave, saves } = await setup(page, { category: 'system', query: 'MOR', filterLogic: 'or' })
  const toolbar = page.locator('[data-workspace-condition-toolbar]')
  const initialBox = (await toolbar.boundingBox())!
  await expect(trigger(page).locator('[data-workspace-filter-count]')).toHaveText('5')
  await trigger(page).click()
  await expect(panel(page).getByRole('group', { name: '当前筛选范围' })).toContainText('同时满足以下范围')
  await expect(panel(page).getByRole('button', { name: '选择分类', exact: true })).toHaveText('系统创建')
  await expect(panel(page).getByRole('button', { name: '选择筛选条件关系' })).toHaveText('任一')
  await panel(page).getByRole('button', { name: '选择流程范围', exact: true }).click()
  let options = page.getByRole('listbox', { name: '选择流程范围', exact: true })
  await options.getByRole('textbox', { name: '搜索字段' }).fill('跟单提交版种影像')
  await options.getByRole('textbox', { name: '搜索字段' }).press('Enter')
  await expect.poll(() => requests.at(-1)?.searchParams.get('view')).toBe('mold_media')
  await panel(page).getByRole('button', { name: '选择分类', exact: true }).click()
  options = page.getByRole('listbox', { name: '选择分类', exact: true })
  await options.getByRole('option', { name: '人工创建', exact: true }).click()
  await panel(page).getByRole('textbox', { name: '搜索范围关键词' }).fill('0')
  await expect.poll(() => requests.at(-1)?.searchParams.get('query')).toBe('0')
  expect(requests.at(-1)!.searchParams.get('category')).toBe('manual')
  expect(requests.at(-1)!.searchParams.get('columnFilterLogic')).toBe('or')
  expect(JSON.parse(requests.at(-1)!.searchParams.get('columnFilters')!)).toHaveLength(2)
  await page.screenshot({ path: info.outputPath('personal-view-all-filter-scopes.png') })
  await page.keyboard.press('Escape')
  await expect(trigger(page)).toBeFocused()
  failSave()
  await page.getByRole('button', { name: '保存个人视图', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('个人视图同步失败')
  expect(saved.state.status).toBe('product_media')
  await page.getByRole('button', { name: '保存个人视图', exact: true }).click()
  await expect.poll(() => saved.state.status).toBe('mold_media')
  expect(saves).toHaveLength(2)
  expect(saved.state.category).toBe('manual')
  expect(saved.state.query).toBe('0')
  expect(saved.state.filterLogic).toBe('or')
  await page.reload()
  await view(page).click()
  await trigger(page).click()
  await expect(panel(page).getByRole('button', { name: '选择流程范围', exact: true })).toHaveText('跟单提交版种影像')
  await expect(panel(page).getByRole('textbox', { name: '搜索范围关键词' })).toHaveValue('0')
  const afterBox = (await toolbar.boundingBox())!
  expect(afterBox.height).toBe(initialBox.height)
  expect(afterBox.y).toBe(initialBox.y)
})

test('清除解除全部范围和字段条件但保留排序，两种筛选模式都不残留隐藏范围', async ({ page }) => {
  test.setTimeout(90_000)
  const { requests } = await setup(page, { category: 'bulk', query: 'MOR', isDefault: true })
  await page.getByRole('link', { name: '操作设置', exact: true }).click()
  await page.getByRole('radio', { name: '表头筛选排序', exact: true }).check()
  await page.goBack()
  await expect(view(page)).toHaveAttribute('aria-pressed', 'true')
  await trigger(page).click()
  await expect(panel(page).getByRole('group', { name: '当前筛选范围' })).toBeVisible()
  await panel(page).getByRole('button', { name: '清除', exact: true }).click()
  await expect.poll(() => requests.at(-1)?.searchParams.get('view')).toBe('all')
  const last = requests.at(-1)!.searchParams
  expect(last.get('category')).toBeNull()
  expect(last.get('query')).toBeNull()
  expect(last.get('columnFilters')).toBeNull()
  expect(last.get('sortField')).toBe('sku')
  await expect(trigger(page).locator('[data-workspace-filter-count]')).toHaveCount(0)
  await expect(panel(page).getByRole('group', { name: '当前筛选范围' })).toHaveCount(0)
  await expect(panel(page).getByRole('button', { name: '第1条筛选字段', exact: true })).toHaveCount(0)
})

test('短窗口范围候选实际可选，逐项删除及页面重置同步清空完整范围', async ({ page }, info) => {
  test.setTimeout(90_000)
  const { requests } = await setup(page, { category: 'bead', query: 'MOR' })
  await page.setViewportSize({ width: page.viewportSize()!.width, height: 560 })
  await trigger(page).click()
  await panel(page).getByRole('button', { name: '选择流程范围', exact: true }).click()
  const options = page.getByRole('listbox', { name: '选择流程范围', exact: true })
  await expect(options.getByRole('option', { name: '我的待办', exact: true })).toHaveCount(0)
  await expect(options.getByRole('option', { name: '入库发货', exact: true })).toHaveCount(1)
  await options.getByRole('textbox', { name: '搜索字段' }).fill('退货')
  await options.getByRole('option', { name: '退货', exact: true }).click()
  await expect.poll(() => requests.at(-1)?.searchParams.get('view')).toBe('returned')
  await panel(page).getByRole('button', { name: '删除分类条件', exact: true }).click()
  await expect.poll(() => requests.at(-1)?.searchParams.get('category')).toBeNull()
  await panel(page).getByRole('button', { name: '删除搜索条件', exact: true }).click()
  await expect.poll(() => requests.at(-1)?.searchParams.get('query')).toBeNull()
  await page.screenshot({ path: info.outputPath('personal-view-short-window.png') })
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '重置筛选', exact: true }).click()
  await expect.poll(() => requests.at(-1)?.searchParams.get('view')).toBe('all')
  await expect(trigger(page).locator('[data-workspace-filter-count]')).toHaveCount(0)
})
