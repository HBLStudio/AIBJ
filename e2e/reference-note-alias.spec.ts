import { expectWorkspaceCondition, openWorkspaceFieldFilter, openWorkspaceFilterSortPanel } from './workspace-condition-assertions'
import { expect, test, type Page } from '@playwright/test'
import { emptyDataWorkspaceViewState, type DataWorkspaceViewState } from '../web/src/dataWorkspaceViewStore'

async function setup(page: Page, category: string) {
  const idField = category.replace(/表$/, '') + 'ID'
  const record = {
    id: '00000000-0000-4000-8000-000000000001', businessId: 'REF-1', category,
    feishuRecordId: null, sourceVersion: 1, syncStatus: 'synced',
    values: { [idField]: 'REF-1', 商品名: '测试参考数据', 备注: '旧参考说明' }, images: [],
  }
  const state = {
    queries: [] as URLSearchParams[],
    writes: [] as { method: string; body: { fields: Record<string, string>; sourceVersion?: number } }[],
    viewWrites: [] as DataWorkspaceViewState[],
    errors: [] as string[],
  }
  const view = {
    id: '00000000-0000-4000-8000-000000000011', name: '历史列偏好', kind: 'table', revision: 1, isDefault: true,
    state: { ...emptyDataWorkspaceViewState(), hiddenColumns: ['备注'], columnOrder: ['备注', idField, '商品名'] },
  }
  page.on('pageerror', (error) => state.errors.push(error.message))
  await page.addInitScript(() => {
    window.EventSource = class extends EventTarget { close() {} } as unknown as typeof EventSource
  })
  await page.route('**/api/**', async (route) => {
    const request = route.request(), url = new URL(request.url()), path = decodeURIComponent(url.pathname)
    if (path === '/api/auth/me') return route.fulfill({ json: { user: {
      unionId: 'note-alias-user', name: '参考数据测试', roles: [{ code: 'quoter', name: '报价员' }],
      permissions: [{ workspace: 'data', actionKey: 'workspace.access', fieldKey: null, effect: 'allow' }],
    } } })
    if (path === '/api/data/tables') return route.fulfill({ json: { tables: [{
      category, idField, total: 1, pending: 0, permissions: { canRead: true, canEdit: true, canManage: false },
    }] } })
    if (path.endsWith('/views/' + view.id) && request.method() === 'PATCH') {
      const body = request.postDataJSON()
      state.viewWrites.push(body.state)
      Object.assign(view, body, { revision: view.revision + 1 })
      return route.fulfill({ json: { view, views: [view] } })
    }
    if (path.endsWith('/views')) return route.fulfill({ json: { views: [view] } })
    const recordsPath = `/api/data/tables/${category}/records`
    if (request.method() === 'PUT' && path === recordsPath + '/' + record.id) {
      const body = request.postDataJSON()
      state.writes.push({ method: 'PUT', body })
      Object.assign(record.values, body.fields)
      record.sourceVersion++
      return route.fulfill({ json: { record } })
    }
    if (request.method() === 'POST' && path === recordsPath) {
      const body = request.postDataJSON()
      state.writes.push({ method: 'POST', body })
      return route.fulfill({ json: { record: { ...record, id: 'new-reference', values: { [idField]: 'REF-2', ...body.fields } } } })
    }
    if (path === recordsPath && request.method() === 'GET') {
      state.queries.push(url.searchParams)
      return route.fulfill({ json: {
        category, idField, columns: [idField, '商品名', '备注'], records: [record],
        filterFields: [{ label: '备注', type: 'text', options: [] }], page: 1, pageSize: 200, total: 1, hasMore: false,
      } })
    }
    if (request.method() !== 'GET') throw new Error('Unexpected write: ' + path)
    return route.fulfill({ json: { records: [], views: [], users: [], labels: {}, notifications: [], unreadCount: 0 } })
  })
  await page.goto('/data?table=' + encodeURIComponent(category))
  await expect(page.getByRole('tab', { name: '历史列偏好', exact: true })).toBeVisible()
  return state
}

for (const category of ['珍珠费表', '石位链工费表']) {
  test(`${category} displays note alias while editing, creating, filtering and sorting with the original key`, async ({ page }) => {
    const state = await setup(page, category)
    const noteCell = page.locator('[data-workspace-cell][data-column="备注"]').first()
    await expect(noteCell).toHaveCount(0)
    await page.getByRole('button', { name: '字段配置', exact: true }).click()
    await page.getByRole('button', { name: '显示参考数据备注', exact: true }).click()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('columnheader').first()).toContainText('参考数据备注')
    await expect(noteCell).toHaveText('旧参考说明')
    await noteCell.click()
    await expect(page.getByRole('button', { name: '向下填充参考数据备注', exact: true })).toBeVisible()
    const editor = page.getByRole('textbox', { name: '编辑参考数据备注', exact: true })
    await editor.fill('已修改参考说明')
    await editor.press('Control+Enter')
    await expect(noteCell).toHaveText('已修改参考说明')
    await expect.poll(() => state.writes).toEqual([{ method: 'PUT', body: { fields: { 备注: '已修改参考说明' }, sourceVersion: 1 } }])

    const sortPanel = await openWorkspaceFilterSortPanel(page)
    await sortPanel.getByLabel('排序字段').selectOption({ label: '参考数据备注' })
    await sortPanel.getByRole('button', { name: '降序', exact: true }).click()
    await sortPanel.getByRole('button', { name: '应用', exact: true }).click()
    await expect.poll(() => state.queries.at(-1)?.get('sortField')).toBe('备注')
    await expectWorkspaceCondition(page, '参考数据备注')
    const noteFilter = await openWorkspaceFieldFilter(page, '参考数据备注')
    await noteFilter.row.getByPlaceholder('输入要查找的内容').fill('修改')
    await noteFilter.row.getByRole('button', { name: '应用', exact: true }).click()
    await noteFilter.panel.getByRole('button', { name: '应用', exact: true }).last().click()
    await expect.poll(() => state.queries.at(-1)?.get('columnFilters')).toBe('[{"field":"备注","values":["修改"]}]')
    await page.getByRole('button', { name: '保存视图设置', exact: true }).click()
    await expect.poll(() => state.viewWrites.length).toBe(1)
    expect(state.viewWrites[0]).toMatchObject({
      columnOrder: ['备注', category.replace(/表$/, '') + 'ID', '商品名'],
      hiddenColumns: [], sortField: '备注', columnFilters: [{ field: '备注', values: ['修改'] }],
    })

    await page.getByRole('button', { name: '新增', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: `新增${category}记录`, exact: true })
    await dialog.getByRole('textbox', { name: '参考数据备注', exact: true }).fill('新增参考说明')
    await dialog.getByRole('button', { name: '保存', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    expect(state.writes[1]).toEqual({ method: 'POST', body: { fields: { 备注: '新增参考说明' } } })
    expect(state.errors).toEqual([])
  })
}
