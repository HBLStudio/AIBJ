import { expect, test, type Page, type TestInfo } from '@playwright/test'
import { mockUiWorkspaces, uiAuditQuote } from './ui-workspace-fixtures'
import { fixture, cell, collapseComments } from './production-table-fixture'
import { expectWorkspaceCondition, openWorkspaceFieldFilter, openWorkspaceFilterSortPanel, selectWorkspaceFilterOption, selectWorkspaceSortField } from './workspace-condition-assertions'

test.setTimeout(60_000)

type Workspace = 'quote' | 'labor'
const configs = {
  quote: { path: '/quotes', api: '/api/quotes', field: 'status', storage: 'aibj.quote-table-columns.v4', configRow: '[data-quote-column-row="status"]', order: '已下发供应商', workflowLabel: '报价已通过', displayOrder: '已下发', combinedStatus: '报价已通过·已下发' },
  labor: { path: '/labor-fee', api: '/api/labor-fee-confirmations', field: 'laborStatus', storage: 'aibj.labor-table-columns.v2', configRow: '[data-workspace-field="laborStatus"]', order: '已下发供应商', workflowLabel: '工费已通过', displayOrder: '已下发', combinedStatus: '工费已通过·已下发' },
}

async function setup(page: Page, workspace: Workspace) {
  const config = configs[workspace]
  const state = await mockUiWorkspaces(page, config.api)
  const requests: URL[] = []
  await page.addInitScript(({ storage, field }) => {
    localStorage.setItem(storage, JSON.stringify({ order: ['sku', 'image', 'orderStatus', field], hidden: [field], hiddenIds: [field] }))
  }, { storage: config.storage, field: config.field })
  await page.route(`**${config.api}?*`, (route) => {
    requests.push(new URL(route.request().url()))
    const record = workspace === 'quote' ? { ...uiAuditQuote, status: '审核通过', orderStatus: config.order, hasProductionOrder: true } : {
      id: 'status-labor', businessId: 'GF202611130001', feishuRecordId: null,
      sku: 'STATUS-001', material: 'S925', style: '戒指', quantity: '10', laborType: '原始工费',
      laborStatus: '审核通过', contractStatus: '已下发', supplierName: '示例供应商', image: null,
      finalAmount: 1, finalPlateFee: 0, plateFee: 0, purchaseCost: 0, syncStatus: 'synced',
    }
    return route.fulfill({ json: workspace === 'quote'
      ? { quotes: [record], total: 1, summary: { all: 1, approved: 1, productionOrdered: 1 } }
      : { records: [record], total: 1, summary: { total: 1, byStatus: { 审核通过: 1 } } },
    })
  })
  await page.goto(config.path)
  await expect(page.locator('[data-workspace-status]')).toHaveText(config.combinedStatus, { timeout: 20_000 })
  return { config, requests, state }
}

async function assertFrozenFirst(page: Page, field: string) {
  const headers = page.locator('thead [data-workspace-column]')
  await expect(headers.first()).toHaveAttribute('data-workspace-column', field)
  await expect(headers.first()).toContainText('状态')
  await expect(page.locator('thead [data-workspace-column="orderStatus"]')).toHaveCount(0)
  await expect(headers.first()).toHaveCSS('position', 'sticky')
  const status = page.locator('[data-workspace-status]').first()
  const x = (await status.boundingBox())!.x
  const scroller = page.locator('[data-workspace-table-scroll]')
  await scroller.evaluate((element) => { element.scrollLeft = 500 })
  await expect.poll(async () => (await status.boundingBox())!.x).toBeCloseTo(x, 0)
  await scroller.evaluate((element) => { element.scrollLeft = 0 })
}

async function checkWrapping(page: Page, field: string, testInfo: TestInfo) {
  const status = page.locator('[data-workspace-status]').first()
  const workflow = status.locator('[data-workspace-workflow-status]')
  const order = status.locator('[data-workspace-order-status]')
  const setWidth = async (width: number) => {
    const resize = page.locator(`[data-column-resize="${field}"]`)
    if (await resize.count()) {
      const handle = (await resize.boundingBox())!
      const current = Number(await resize.getAttribute('aria-valuenow'))
      const x = handle.x + handle.width / 2
      const y = handle.y + handle.height / 2
      await page.mouse.move(x, y)
      await page.mouse.down()
      await page.mouse.move(x + width - current, y, { steps: 3 })
      await page.mouse.up()
      await expect(resize).toHaveAttribute('aria-valuenow', String(width))
      return
    }
    // Quote/labor use catalog widths; constrain the real table coherently for CSS wrapping.
    await page.locator(`thead [data-workspace-column="${field}"]`).evaluate((header, nextWidth) => {
      const table = header.closest('table')!
      const columns = table.querySelectorAll('col')
      const index = [...header.parentElement!.children].indexOf(header)
      const currentWidth = header.getBoundingClientRect().width
      const tableWidth = table.getBoundingClientRect().width
      const left = Number.parseFloat((header as HTMLElement).style.left)
      for (const frozen of table.querySelectorAll<HTMLElement>('th,td')) {
        const value = Number.parseFloat(frozen.style.left)
        if (value > left) frozen.style.left = `${value + nextWidth - currentWidth}px`
      }
      columns[index].setAttribute('style', `width:${nextWidth}px`)
      table.style.width = `${tableWidth - currentWidth + nextWidth}px`
      table.style.minWidth = table.style.width
    }, width)
  }
  await setWidth(280)
  await expect.poll(async () => Math.abs((await workflow.boundingBox())!.y - (await order.boundingBox())!.y)).toBeLessThan(2)
  await setWidth(120)
  await expect.poll(async () => (await order.boundingBox())!.y - (await workflow.boundingBox())!.y).toBeGreaterThan(14)
  const bounds = await status.boundingBox()
  const cellBounds = await status.locator('xpath=ancestor::td[1]').boundingBox()
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(cellBounds!.x + cellBounds!.width + 1)
  await page.screenshot({ path: testInfo.outputPath('status-wrapped.png'), fullPage: false })
}

for (const workspace of ['quote', 'labor'] as const) {
  test(`${workspace} merges statuses, freezes the first field and upgrades old preferences`, async ({ page }, testInfo) => {
    const { config, state } = await setup(page, workspace)
    await assertFrozenFirst(page, config.field)
    await checkWrapping(page, config.field, testInfo)
    await page.getByRole('button', { name: '字段配置', exact: true }).click()
    const row = page.locator(config.configRow)
    await expect(row).toHaveAttribute('data-workspace-field-fixed', 'true')
    await expect(row.getByRole('button', { name: '状态固定在第一列并冻结' })).toBeDisabled()
    await expect(row.getByRole('button', { name: '隐藏状态', exact: true })).toBeDisabled()
    await expect(page.getByRole('dialog').getByText('下单状态', { exact: true })).toHaveCount(0)
    await page.keyboard.press('Escape')
    await page.reload()
    await assertFrozenFirst(page, config.field)
    expect(state.writes).toHaveLength(0)
  })

  test(`${workspace} retains independent workflow and order filters and sorting`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: testInfo.project.name === 'desktop' ? 1697 : 900, height: 956 })
    const { config, requests } = await setup(page, workspace)
    const workflow = await openWorkspaceFieldFilter(page, '流程状态')
    await workflow.row.getByRole('button', { name: '候选值', exact: true }).click()
    await selectWorkspaceFilterOption(page, config.workflowLabel)
    await expect.poll(() => JSON.parse(requests.at(-1)?.searchParams.get('columnFilters') ?? '[]')).toEqual([
      { field: config.field, values: ['审核通过'], operator: 'equals' },
    ])
    await page.keyboard.press('Escape')
    const order = await openWorkspaceFieldFilter(page, '关联进度')
    for (const label of ['待下发', '已下发', '变更待下发', '待提交变更']) {
      await order.row.getByRole('button', { name: '候选值', exact: true }).click()
      await expect(page.getByRole('listbox', { name: '候选值', exact: true }).getByRole('option', { name: label, exact: true })).toBeVisible()
      await page.keyboard.press('Escape')
    }
    await page.screenshot({ path: testInfo.outputPath('order-status-filter.png') })
    await order.row.getByRole('button', { name: '候选值', exact: true }).click()
    await selectWorkspaceFilterOption(page, config.displayOrder)
    await page.keyboard.press('Escape')
    const sortPanel = await openWorkspaceFilterSortPanel(page, 'sort')
    await sortPanel.getByRole('button', { name: '添加排序', exact: true }).click()
    await selectWorkspaceSortField(sortPanel, 0, '关联进度')
    await sortPanel.getByRole('button', { name: '升序', exact: true }).click()
    await expect.poll(() => requests.at(-1)?.searchParams.get('sortField')).toBe('orderStatus')
    await expect.poll(() => requests.at(-1)?.searchParams.get('sortDirection')).toBe('asc')
    await page.keyboard.press('Escape')
    await expect.poll(() => JSON.parse(requests.at(-1)?.searchParams.get('columnFilters') ?? '[]')).toEqual([
      { field: config.field, values: ['审核通过'], operator: 'equals' }, { field: 'orderStatus', values: [config.order], operator: 'equals' },
    ])
    await page.reload()
    const reopened = await openWorkspaceFieldFilter(page, '关联进度')
    await reopened.row.getByRole('button', { name: '候选值', exact: true }).click()
    await expect(page.getByRole('listbox', { name: '候选值', exact: true }).getByRole('option', { name: config.displayOrder, exact: true })).toHaveAttribute('aria-selected', 'true')
    await expect.poll(() => requests.at(-1)?.searchParams.get('sortField')).toBe('orderStatus')
    await page.keyboard.press('Escape')
    await expectWorkspaceCondition(page, `关联进度：${config.displayOrder}`)
    await expectWorkspaceCondition(page, `流程状态：${config.workflowLabel}`)
  })
}

test('production keeps status fixed in public and personal layouts, wraps and copies both values', async ({ page }, testInfo) => {
  const f = await fixture(page)
  await collapseComments(page)
  Object.assign(f.records[0], { status: '工费确认中', laborStatus: '老板审核', orderStatus: '已下发' })
  await page.reload()
  await expect(cell(page, 'status')).toContainText('工费终审中·已下发', { timeout: 20_000 })
  await assertFrozenFirst(page, 'status')
  await checkWrapping(page, 'status', testInfo)
  await cell(page, 'status').click()
  const copied = await cell(page, 'status').evaluate((target) => {
    const data = new DataTransfer()
    target.dispatchEvent(new ClipboardEvent('copy', { clipboardData: data, bubbles: true, cancelable: true }))
    return data.getData('text/plain')
  })
  expect(copied).toBe('工费终审中·已下发')
  await page.getByRole('button', { name: '字段配置', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '字段配置', exact: true })
  const row = dialog.locator('[data-workspace-field="status"]')
  await expect(row.getByRole('button', { name: '状态固定在第一列并冻结' })).toBeDisabled()
  await expect(row.getByRole('button', { name: '隐藏状态', exact: true })).toBeDisabled()
  await expect(row.getByRole('button', { name: '取消冻结状态列', exact: true })).toBeDisabled()
  await page.keyboard.press('Escape')
  await expect.poll(() => (f.publicColumns()?.frozen as string[] | undefined)?.[0]).toBe('status')
  await page.reload()
  await assertFrozenFirst(page, 'status')
  let saved: { order: string[]; visible: string[]; frozen: string[] } | undefined
  page.on('request', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/production-workspace/personal-views') saved = request.postDataJSON().state
  })
  await page.getByRole('button', { name: '创建个人视图', exact: true }).click()
  const create = page.getByRole('dialog', { name: '创建个人视图', exact: true })
  await create.getByRole('textbox', { name: '名称', exact: true }).fill('状态列验收')
  await create.getByRole('button', { name: '创建视图', exact: true }).click()
  await expect.poll(() => saved?.frozen[0]).toBe('status')
  expect(saved!.order[0]).toBe('status')
  expect(saved!.visible[0]).toBe('status')
  await page.reload()
  await assertFrozenFirst(page, 'status')
  expect(f.writes).toHaveLength(0)
})

test('production retains independent workflow and order filters and sorting', async ({ page }) => {
  const f = await fixture(page)
  const records = f.records.map((record, index) => ({ ...record, orderStatus: index % 2 ? '未下发' : '已下发' }))
  const requests: URL[] = []
  await page.route(/\/api\/production-workspace(?:\?|$)/, (route) => {
    const url = new URL(route.request().url())
    requests.push(url)
    const filters = JSON.parse(url.searchParams.get('columnFilters') ?? '[]') as Array<{ field: string; values: string[] }>
    const selected = records.filter((record) => filters.every((filter) =>
      filter.field === 'status' ? filter.values.includes(record.status) : filter.field !== 'orderStatus' || filter.values.includes(record.orderStatus)))
    return route.fulfill({ json: {
      view: 'all', page: 1, pageSize: 10, total: selected.length, permissions: f.permissions, records: selected,
      summary: { all: 6, assign: 5, supplier: 1 },
      columnFilterFields: [
        { field: 'status', type: 'select', options: ['待指派跟单员', '待确认供应商'] },
        { field: 'orderStatus', type: 'select', options: ['未下发', '已下发'] },
      ],
    } })
  })
  await page.reload()
  await expect(page.locator('.production-workspace-table tbody tr')).toHaveCount(6, { timeout: 20_000 })
  const workflow = await openWorkspaceFieldFilter(page, '流程状态')
  await workflow.row.getByRole('button', { name: '候选值', exact: true }).click()
  await selectWorkspaceFilterOption(page, '业务指派跟单')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await expect(page.locator('.production-workspace-table tbody tr')).toHaveCount(5)
  const order = await openWorkspaceFieldFilter(page, '下单状态')
  await order.row.getByRole('button', { name: '候选值', exact: true }).click()
  await selectWorkspaceFilterOption(page, '已下发')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await expect.poll(() => JSON.parse(requests.at(-1)?.searchParams.get('columnFilters') ?? '[]')).toEqual([
    { field: 'status', values: ['待指派跟单员'], operator: 'equals' }, { field: 'orderStatus', values: ['已下发'], operator: 'equals' },
  ])
  await expect(page.locator('.production-workspace-table tbody tr')).toHaveCount(3)
  const reopened = await openWorkspaceFieldFilter(page, '下单状态')
  await reopened.row.getByRole('button', { name: '候选值', exact: true }).click()
  await expect(page.getByRole('listbox', { name: '候选值', exact: true }).getByRole('option', { name: '已下发', exact: true })).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  const sort = await openWorkspaceFilterSortPanel(page, 'sort')
  await sort.getByRole('button', { name: '添加排序', exact: true }).click()
  await selectWorkspaceSortField(sort, 0, '下单状态')
  await sort.getByRole('button', { name: '升序', exact: true }).click()
  await expect.poll(() => requests.at(-1)?.searchParams.get('sortField')).toBe('orderStatus')
  await expectWorkspaceCondition(page, '下单状态：已下发')
  await page.getByRole('button', { name: '创建个人视图', exact: true }).click()
  const create = page.getByRole('dialog', { name: '创建个人视图', exact: true })
  await create.getByRole('textbox', { name: '名称', exact: true }).fill('双状态条件')
  await create.getByRole('button', { name: '创建视图', exact: true }).click()
  await expect(page.getByRole('group', { name: '个人视图', exact: true }).getByRole('button', { name: '双状态条件', exact: true })).toBeVisible()
  await page.reload()
  await expect(page.locator('.production-workspace-table tbody tr')).toHaveCount(6, { timeout: 20_000 })
  await page.getByRole('group', { name: '个人视图', exact: true }).getByRole('button', { name: '双状态条件', exact: true }).click()
  await expect(page.locator('.production-workspace-table tbody tr')).toHaveCount(3)
  await expect.poll(() => JSON.parse(requests.at(-1)?.searchParams.get('columnFilters') ?? '[]')).toEqual([
    { field: 'status', values: ['待指派跟单员'], operator: 'equals' }, { field: 'orderStatus', values: ['已下发'], operator: 'equals' },
  ])
  await expect.poll(() => requests.at(-1)?.searchParams.get('sortField')).toBe('orderStatus')
  await assertFrozenFirst(page, 'status')
  expect(f.writes).toHaveLength(0)
})

test('production uses common supplier status labels while missing and ambiguous links stay explicit', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: testInfo.project.name === 'desktop' ? 1697 : 900, height: 956 })
  const f = await fixture(page)
  await collapseComments(page)
  const statuses = [
    ['未下发', '待下发'],
    ['已下发', '已下发'],
    ['已变更', '变更待下发'],
    ['已撤回', '待提交变更'],
  ]
  statuses.forEach(([orderStatus], index) => Object.assign(f.records[index], { orderStatus }))
  Object.assign(f.records[5], { orderStatus: '已下发', relatedQuoteAmbiguous: true })
  await page.reload()
  for (const [index, [, label]] of statuses.entries()) {
    await expect(cell(page, 'status', index).locator('[data-workspace-order-status]')).toHaveText(label)
  }
  await expect(cell(page, 'status', 4).locator('[data-workspace-order-status]')).toHaveText('—')
  await expect(cell(page, 'status', 5).locator('[data-workspace-order-status]')).toHaveText('关联工费记录不唯一')
  const dialog = await openWorkspaceFieldFilter(page, '下单状态')
  for (const [raw, label] of statuses) {
    await dialog.row.getByRole('button', { name: '候选值', exact: true }).click()
    const options = page.getByRole('listbox', { name: '候选值', exact: true })
    await expect(options.getByRole('option', { name: label, exact: true })).toBeVisible()
    if (raw !== label) await expect(options.getByRole('option', { name: raw, exact: true })).toHaveCount(0)
    await page.keyboard.press('Escape')
  }
  await page.screenshot({ path: testInfo.outputPath('order-status-labels.png') })
  await dialog.row.getByRole('button', { name: '候选值', exact: true }).click()
  const options = page.getByRole('listbox', { name: '候选值', exact: true })
  await options.getByRole('textbox', { name: '搜索候选值', exact: true }).fill('已下发')
  await expect(options.getByRole('option', { name: '已下发', exact: true })).toBeVisible()
  await expect(options.getByRole('option', { name: '待下发', exact: true })).toHaveCount(0)
  await expect(options.getByRole('option', { name: '变更待下发', exact: true })).toHaveCount(0)
  expect(f.writes).toHaveLength(0)
})

test('contract ordering retains its existing workflow field and configurable layout', async ({ page }) => {
  await mockUiWorkspaces(page, '/api/supplier-contracts')
  await page.goto('/supplier-contracts')
  await expect(page.locator('thead [data-workspace-column="contractStatus"]')).toContainText('流程状态')
  await expect(page.locator('[data-workspace-status]')).toHaveCount(0)
  await page.getByRole('button', { name: '字段配置', exact: true }).click()
  await expect(page.locator('[data-workspace-field="contractStatus"]').getByRole('button', { name: '隐藏流程状态', exact: true })).toBeDisabled()
})

test('production shows complete wrapped statuses at minimum column width and row height', async ({ page }, testInfo) => {
  const f = await fixture(page)
  await collapseComments(page)
  Object.assign(f.records[0], { status: '待重新做判断', orderStatus: '已下发', rowHeight: 56 })
  Object.assign(f.records[1], { status: '工费确认中', laborStatus: '老板审核', relatedQuoteAmbiguous: true, rowHeight: 56 })
  await page.reload()
  const resize = page.locator('[data-column-resize="status"]')
  await resize.press('Shift+ArrowLeft')
  await resize.press('Shift+ArrowLeft')
  await resize.press('ArrowLeft')
  await expect(resize).toHaveAttribute('aria-valuenow', '80')
  for (const index of [0, 1]) {
    const target = cell(page, 'status', index)
    const workflow = await target.locator('[data-workspace-workflow-status]').boundingBox()
    const order = await target.locator('[data-workspace-order-status]').boundingBox()
    const bounds = await target.boundingBox()
    expect(order!.y).toBeGreaterThan(workflow!.y)
    expect(order!.y + order!.height).toBeLessThanOrEqual(bounds!.y + bounds!.height)
  }
  await expect(cell(page, 'status', 1)).toContainText('关联工费记录不唯一')
  await page.screenshot({ path: testInfo.outputPath('status-minimum-width.png'), fullPage: false })
  await expect.poll(() => (f.publicColumns()?.widths as Record<string, number> | undefined)?.status).toBe(80)
  await page.reload()
  await expect(resize).toHaveAttribute('aria-valuenow', '80')
  expect(f.writes).toHaveLength(0)
})
