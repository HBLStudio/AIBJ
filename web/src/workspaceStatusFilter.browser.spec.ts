import { expect, test } from '@playwright/test'
import path from 'node:path'

const workspaces = [
  { name: '珠宝报价', workflowField: 'status', workflowValues: ['报价审核', '审核通过'], selectedWorkflow: '审核通过', workflowDisplay: 'identity' },
  { name: '生产数据', workflowField: 'status', workflowValues: ['待确认供应商', '工费确认中'], selectedWorkflow: '待确认供应商', workflowDisplay: 'production' },
  { name: '工费审核', workflowField: 'laborStatus', workflowValues: ['报价处理', '老板审核'], selectedWorkflow: '老板审核', workflowDisplay: 'identity' },
] as const

for (const workspace of workspaces) {
  for (const viewport of [{ width: 1440, height: 900 }, { width: 900, height: 900 }, { width: 900, height: 560 }]) {
  test(`${workspace.name} combined status filter edits both fields at ${viewport.width}x${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await page.route('**/api/auth/me', (route) => route.fulfill({ status: 401, json: {} }))
    await page.route('**/api/auth/config', (route) => route.fulfill({ json: { configured: false } }))
    await page.goto('/')
    await page.waitForLoadState('networkidle')
    await page.evaluate(async (scenario) => {
      const reactModuleUrl = new URL('/node_modules/.vite/deps/react.js', window.location.origin).href
      const reactDomUrl = new URL('/node_modules/.vite/deps/react-dom_client.js', window.location.origin).href
      const componentUrl = new URL('/src/WorkspaceStatusFilterMenu.tsx', window.location.origin).href
      const [React, ReactDOM, menuModule] = await Promise.all([import(reactModuleUrl), import(reactDomUrl), import(componentUrl)])
      const state = window as Window & { statusFilterCalls?: unknown[]; statusSortCall?: unknown }
      state.statusFilterCalls = []
      state.statusSortCall = null
      const fields = new Map([
        [scenario.workflowField, { field: scenario.workflowField, type: 'select', options: scenario.workflowValues }],
        ['orderStatus', { field: 'orderStatus', type: 'select', options: ['未下发', '已下发', '已变更', '已撤回'] }],
      ])
      const ReactApi = React.default ?? React
      const ReactDOMApi = ReactDOM.default ?? ReactDOM
      const root = ReactDOMApi.createRoot(document.getElementById('root')!)
      root.render(ReactApi.createElement(menuModule.WorkspaceStatusFilterMenu, {
        workflowField: scenario.workflowField,
        filters: [{ field: 'sku', values: ['SKU-1'] }],
        sortField: '',
        fieldMeta: fields,
        style: { left: 24, top: 72, maxHeight: window.innerHeight - 80 },
        workflowValueLabel: (value: string) => scenario.workflowDisplay === 'production' && value === '待确认供应商' ? '跟单确认供应商' : value,
        onFilter: (field: string, filter: unknown) => state.statusFilterCalls?.push({ field, filter }),
        onSort: (field: string, direction: string | null) => { state.statusSortCall = { field, direction } },
        onClose: () => undefined,
      }))
    }, workspace)

    const dialog = page.getByRole('dialog', { name: '状态筛选' })
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('button', { name: '流程状态', exact: true })).toBeVisible()
    await expect(dialog.getByRole('button', { name: '下单状态', exact: true })).toBeVisible()
    await expect(dialog.getByRole('button', { name: '流程状态', exact: true })).toHaveCount(1)
    await page.screenshot({ path: path.resolve(`.tmp/workspace-status-filter-${viewport.width}x${viewport.height}.png`) })
    const bounds = await dialog.boundingBox()
    expect(bounds).not.toBeNull()
    expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(viewport.height)
    if (viewport.height < 600) {
      const body = dialog.locator('.min-h-0.flex-auto')
      const canScroll = await body.evaluate((element) => element.scrollHeight > element.clientHeight)
      expect(canScroll).toBe(true)
      await dialog.getByRole('button', { name: '下单状态', exact: true }).scrollIntoViewIfNeeded()
      await expect(dialog.getByRole('button', { name: '下单状态', exact: true })).toBeInViewport()
    }

    await dialog.getByRole('button', { name: '流程状态', exact: true }).click()
    const workflowCandidate = workspace.workflowDisplay === 'production' ? '跟单确认供应商' : workspace.selectedWorkflow
    await dialog.getByRole('checkbox', { name: workflowCandidate, exact: true }).check()
    await dialog.getByRole('button', { name: '流程状态', exact: true }).click()
    await dialog.getByRole('button', { name: '下单状态', exact: true }).click()
    await dialog.getByRole('checkbox', { name: '已下发供应商', exact: true }).check()
    await dialog.getByRole('button', { name: '应用', exact: true }).click()

    await expect.poll(() => page.evaluate(() => (window as Window & { statusFilterCalls?: unknown[] }).statusFilterCalls)).toEqual([
      { field: workspace.workflowField, filter: { values: [workspace.selectedWorkflow] } },
      { field: 'orderStatus', filter: { values: ['已下发'] } },
    ])

    await page.getByLabel('排序字段').selectOption('orderStatus')
    await page.getByRole('button', { name: '升序', exact: true }).click()
    await expect.poll(() => page.evaluate(() => (window as Window & { statusSortCall?: unknown }).statusSortCall)).toEqual({ field: 'orderStatus', direction: 'asc' })
  })
}
}
