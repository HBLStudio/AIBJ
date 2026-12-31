import { expect, test, type Page } from '@playwright/test'
import { writeFile } from 'node:fs/promises'
import type { DocumentKind, DocumentNode, DocumentRelationshipGraph } from '../shared/document-relationships'
import { mockUiWorkspaces, uiAuditQuote, uiWorkspaces } from './ui-workspace-fixtures'

test.setTimeout(60_000)
test.use({ launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] } })

const quote: DocumentNode = { kind: 'quotation', id: 'ui-quote-001', businessId: 'BJ202611060001', sku: 'UI-RING-001' }
const production: DocumentNode = { kind: 'production', id: 'ui-production-001', businessId: 'SC202611060001', sku: 'SC-RING-001' }
const labor: DocumentNode = { kind: 'labor', id: 'ui-labor-001', businessId: 'GF202611060001', sku: 'GF-RING-001' }
const contract: DocumentNode = { kind: 'contract', id: 'ui-contract-001', businessId: 'HT202611060001', sku: 'HT-RING-001' }
const otherQuote: DocumentNode = { kind: 'quotation', id: 'other-quote', businessId: 'BJ202611060002', sku: 'UI-RING-002' }
const otherOrder: DocumentNode = { kind: 'production', id: 'other-order', businessId: 'SC202611060002', sku: 'SC-RING-002' }
const extraOrder: DocumentNode = { kind: 'production', id: 'extra-order', businessId: 'SC202611060003', sku: null }
const deepOrder: DocumentNode = { kind: 'production', id: 'derived-order', businessId: 'SC202611060004', sku: 'SC-DEEP-004' }
const records = [quote, production, labor, contract, otherQuote, otherOrder, extraOrder, deepOrder]
const edges: DocumentRelationshipGraph['edges'] = [
  { from: quote, to: otherQuote, relations: ['quote_copy', 'quote_sync'] },
  { from: otherQuote, to: quote, relations: ['quote_sync'] },
  { from: quote, to: production, relations: ['quote_order'] },
  { from: quote, to: otherOrder, relations: ['quote_order'] },
  { from: quote, to: extraOrder, relations: ['quote_order'] },
  { from: production, to: labor, relations: ['production_labor'] },
  { from: otherOrder, to: labor, relations: ['production_labor'] },
  { from: labor, to: contract, relations: ['labor_contract'] },
  { from: labor, to: deepOrder, relations: ['labor_production_increase'] },
]

const relationshipKey = (record: DocumentNode) => `${record.kind}/${record.id}`
const nodeSelector = (record: DocumentNode) => `[data-relationship-node="${relationshipKey(record)}"]`
const edgeSelector = (from: DocumentNode, to: DocumentNode) => `[data-relationship-edge="${relationshipKey(from)}>${relationshipKey(to)}"]`
const labelSelector = (from: DocumentNode, to: DocumentNode) => `[data-relationship-label="${relationshipKey(from)}>${relationshipKey(to)}"]`

async function installRelationships(page: Page) {
  const requests: string[] = []
  await page.route('**/api/document-relationships/**', (route) => {
    const url = new URL(route.request().url())
    requests.push(url.pathname)
    const id = url.pathname.split('/').at(-2)
    const root = records.find((node) => node.id === id)
    if (!root || !url.pathname.endsWith('/graph')) return route.fulfill({ status: 404 })
    return route.fulfill({ json: { root, nodes: records, edges } satisfies DocumentRelationshipGraph })
  })
  await page.route('**/api/production-workspace/*/history?*', (route) => route.fulfill({ json: { entries: [], hasMore: false } }))
  await page.route('**/api/supplier-contracts/*/history', (route) => route.fulfill({ json: { approvals: [], exports: [], changes: [] } }))
  await page.route('**/api/**/operation-records?*', (route) => route.fulfill({ json: { records: [], total: 0 } }))
  return requests
}

const triggerLabels: Record<DocumentKind, string> = {
  quotation: `单据关系与历史 ${quote.businessId}`, labor: `单据关系与历史 ${labor.businessId}`,
  production: `单据关系与历史 ${production.businessId}`, contract: '单据关系与历史 UI-RING-001',
}

for (const record of [quote, production, labor, contract]) {
  test(`opens independent history and relationship entries from the ${record.kind} context menu`, async ({ page }) => {
    const workspace = uiWorkspaces.find((entry) => entry.id === record.businessId)!
    const state = await mockUiWorkspaces(page, workspace.api)
    const graphRequests = await installRelationships(page)
    const historyRequests: string[] = []
    page.on('request', (request) => {
      if (/\/(history|operation-records)(\?|$)/.test(request.url())) historyRequests.push(request.url())
    })
    await page.goto(workspace.path)
    await expect(page.getByRole('button', { name: triggerLabels[record.kind], exact: true })).toBeVisible({ timeout: 25_000 })
    await expect(page.getByRole('button', { name: '重置筛选' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: '刷新工费列表' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: '菜单', exact: true })).toHaveCount(0)
    await page.getByRole('link', { name: '个人设置', exact: true }).click()
    await expect(page.getByRole('radio', { name: '点击按钮', exact: true })).toBeChecked()
    await page.getByRole('radio', { name: '右键菜单', exact: true }).check()
    await page.goBack()
    await expect(page.getByRole('button', { name: '重置筛选' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: '刷新工费列表' })).toHaveCount(0)
    const fieldsTrigger = page.getByRole('button', { name: '字段配置', exact: true })
    const listTrigger = page.getByRole('button', { name: '菜单', exact: true })
    await expect(listTrigger).toBeVisible()
    const fieldsBox = (await fieldsTrigger.boundingBox())!
    const menuBox = (await listTrigger.boundingBox())!
    expect(menuBox.x).toBeGreaterThanOrEqual(fieldsBox.x + fieldsBox.width)
    expect(Math.abs(menuBox.y - fieldsBox.y)).toBeLessThanOrEqual(2)
    await expect(page.getByRole('columnheader', { name: '操作', exact: true })).toHaveCount(0)
    const rowTrigger = page.locator('[data-workspace-row-menu]').first()
    const row = rowTrigger.locator('xpath=ancestor::tr')
    const rowCheckbox = row.getByRole('checkbox', { name: /^选择/ })
    await row.locator('td').nth(1).click({ button: 'right' })
    const menu = page.getByRole('menu', { name: '单据操作', exact: true })
    await expect(menu).toBeInViewport({ ratio: 1 })
    await expect(rowCheckbox).not.toBeChecked()
    await expect(menu.getByRole('menuitem', { name: '历史记录', exact: true })).toBeVisible()
    await expect(menu.getByRole('menuitem', { name: '单据关系', exact: true })).toBeVisible()
    await page.keyboard.press('End')
    await expect(menu.locator('[role="menuitem"]:visible:not(:disabled)').last()).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(rowTrigger).toBeFocused()
    await page.keyboard.press('Shift+F10')
    await expect(menu).toBeVisible()
    await menu.getByRole('menuitem', { name: '单据关系', exact: true }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByLabel('单据关系图').locator(nodeSelector(record))).toHaveAttribute('data-relationship-level', '0')
    expect(historyRequests).toEqual([])
    const loadedGraphRequests = [...graphRequests]
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await rowTrigger.click()
    const historyRequest = page.waitForRequest((request) => /\/(history|operation-records)(\?|$)/.test(request.url()))
    await menu.getByRole('menuitem', { name: '历史记录', exact: true }).click()
    await historyRequest
    await expect(dialog.getByRole('button', { name: '历史记录', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await expect(dialog.getByLabel('单据关系图')).toHaveCount(0)
    expect(graphRequests).toEqual(loadedGraphRequests)
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await listTrigger.click()
    const listMenu = page.getByRole('menu', { name: '列表操作', exact: true })
    await expect(listMenu).toBeVisible()
    await expect(listMenu).toBeInViewport({ ratio: 1 })
    await expect(listMenu.getByRole('menuitem', { name: '单据关系', exact: true })).toHaveCount(0)
    await expect(page.locator('[data-workspace-batch-bar]:visible')).toHaveCount(0)
    await page.reload()
    await expect(listTrigger).toBeVisible({ timeout: 25_000 })
    await page.getByRole('link', { name: '个人设置', exact: true }).click()
    await expect(page.getByRole('radio', { name: '右键菜单', exact: true })).toBeChecked()
    await page.getByRole('radio', { name: '点击按钮', exact: true }).check()
    await page.goBack()
    await expect(page.getByRole('button', { name: triggerLabels[record.kind], exact: true })).toBeVisible({ timeout: 25_000 })
    expect(state.writes.filter((write) => write !== 'PUT /api/production-workspace/public-columns')).toEqual([])
  })
}

test('the empty table opens list operations with a right-click', async ({ page }) => {
  const workspace = uiWorkspaces[0]!
  await mockUiWorkspaces(page, workspace.api, 'empty')
  await page.addInitScript(() => localStorage.setItem('aibj.operation-settings.v1', JSON.stringify({ workspaceActionMode: 'context-menu' })))
  await page.goto(workspace.path)
  await page.getByText(workspace.empty, { exact: true }).click({ button: 'right' })
  const menu = page.getByRole('menu', { name: '列表操作', exact: true })
  await expect(menu.locator('[data-workspace-list-section]').getByRole('menuitem', { name: '新建报价', exact: true })).toBeEnabled()
  await menu.getByRole('menuitem', { name: '导出', exact: true }).click()
  const exportMenu = page.getByRole('menu', { name: '导出', exact: true })
  await expect(exportMenu.getByRole('menuitem', { name: '自定义导出', exact: true })).toBeDisabled()
  await expect(menu.getByRole('menuitem', { name: '历史记录', exact: true })).toHaveCount(0)
  await page.getByRole('link', { name: '个人设置', exact: true }).click()
  await expect(menu).toHaveCount(0)
  await expect(exportMenu).toHaveCount(0)
})

test('the contract list menu offers custom export to a user without issue permission', async ({ page }) => {
  const workspace = uiWorkspaces.find((entry) => entry.id === contract.businessId)!
  await mockUiWorkspaces(page, workspace.api)
  await page.addInitScript(() => localStorage.setItem('aibj.operation-settings.v1', JSON.stringify({ workspaceActionMode: 'context-menu' })))
  await page.goto(workspace.path)
  await expect(page.locator('[data-workspace-row-menu]').first()).toBeVisible({ timeout: 25_000 })
  await page.getByRole('button', { name: '菜单', exact: true }).click()
  const menu = page.getByRole('menu', { name: '列表操作', exact: true })
  await expect(menu.getByRole('menuitem', { name: '提交', exact: true })).toHaveCount(0)
  await menu.getByRole('menuitem', { name: '导出', exact: true }).click()
  const exportMenu = page.getByRole('menu', { name: '导出', exact: true })
  await expect(exportMenu.getByRole('menuitem', { name: '自定义导出', exact: true })).toBeDisabled()
  await expect(exportMenu.getByRole('menuitem', { name: '下发供应商（导出文件）', exact: true })).toHaveCount(0)
})

for (const record of [quote, production, labor, contract]) {
  test(`opens and switches history and relationships from ${record.kind}`, async ({ page }, info) => {
    const workspace = uiWorkspaces.find((entry) => entry.id === record.businessId)!
    const state = await mockUiWorkspaces(page, workspace.api)
    const requests = await installRelationships(page)
    if (record.kind === 'quotation') {
      await page.route(/\/api\/quotes\?/, (route) => route.fulfill({ json: {
        quotes: [{ ...uiAuditQuote, status: '审核通过', productionOrderCount: 1 }], total: 1, page: 1, pageSize: 10,
        summary: { all: 1, approved: 1 },
      } }))
    }
    await page.goto(workspace.path)
    const trigger = page.getByRole('button', { name: triggerLabels[record.kind], exact: true })
    await expect(trigger).toBeVisible({ timeout: 25_000 })
    const actions = trigger.locator('xpath=ancestor::td[1]')
    await expect(actions.getByRole('button', { name: /历史/ })).toHaveCount(1)
    if (record.kind === 'quotation') {
      const primary = actions.getByRole('button').first()
      await expect(primary).toHaveAccessibleName('转生产单')
      await primary.focus()
      await page.keyboard.press('Tab')
      await expect(actions.getByRole('button', { name: /^复制/ })).toBeFocused()
    }
    if (record.kind === 'production') await expect(actions.getByRole('button').first()).toHaveAccessibleName(`提交 ${record.businessId}`)
    await expect(actions.getByRole('button').last()).toHaveAccessibleName(triggerLabels[record.kind])
    await trigger.focus()
    await page.keyboard.press('Enter')
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: '单据关系', exact: true }).click()
    const graph = dialog.getByLabel('单据关系图')
    const canvas = graph.getByRole('region', { name: '关系画布' })
    await expect(canvas.locator(nodeSelector(record))).toHaveAttribute('data-relationship-level', '0')
    await expect(canvas.locator('[data-relationship-node]')).toHaveCount(records.length)
    await expect(canvas.locator('[data-relationship-edge]')).toHaveCount(edges.length)
    await expect(graph.getByRole('button', { name: /查上游|查下游|收起|更多.*单据/ })).toHaveCount(0)
    await expect(canvas.locator(edgeSelector(quote, extraOrder))).toHaveCount(1)
    await expect(canvas.locator(edgeSelector(labor, deepOrder))).toHaveCount(1)
    await expect(canvas.locator('svg path[data-relationship-edge]').first()).toHaveAttribute('marker-end', /^url\(#/)
    if (record.kind === 'quotation') {
      await expect(graph.getByText('复制报价、同步报价资料')).toBeVisible()
      await expect(canvas.locator(nodeSelector(otherOrder))).toHaveAttribute('data-relationship-level', '1')
      await expect(canvas.locator(nodeSelector(contract))).toHaveAttribute('data-relationship-level', '3')
      await expect(canvas.locator(nodeSelector(quote))).toHaveAttribute('data-relationship-center', 'true')
      await expect(canvas.locator(nodeSelector(quote))).toContainText('当前中心')
      const fanOutLabels = await Promise.all([production, otherOrder, extraOrder].map(async (target) => {
        const [label, source, destination] = await Promise.all([
          canvas.locator(labelSelector(quote, target)).evaluate((element) => ({ x: (element as HTMLElement).offsetLeft, y: (element as HTMLElement).offsetTop })),
          canvas.locator(nodeSelector(quote)).evaluate((element) => ({ right: (element as HTMLElement).offsetLeft + (element as HTMLElement).offsetWidth, y: (element as HTMLElement).offsetTop + (element as HTMLElement).offsetHeight / 2 })),
          canvas.locator(nodeSelector(target)).evaluate((element) => ({ left: (element as HTMLElement).offsetLeft, y: (element as HTMLElement).offsetTop + (element as HTMLElement).offsetHeight / 2 })),
        ])
        expect(label.x).toBeGreaterThan(source.right)
        expect(label.x).toBeLessThan(destination.left)
        expect(Math.abs(label.y - (source.y + destination.y) / 2)).toBeLessThanOrEqual(56)
        return label
      }))
      const orderedLabelYs = fanOutLabels.map(({ y }) => y).sort((left, right) => left - right)
      for (let index = 1; index < orderedLabelYs.length; index += 1) {
        expect(orderedLabelYs[index]! - orderedLabelYs[index - 1]!).toBeGreaterThanOrEqual(28)
      }
      await expect(canvas.locator(nodeSelector(quote)).locator('[data-relationship-sku]')).toHaveText('UI-RING-001')
      await expect(canvas.locator(nodeSelector(production)).locator('[data-relationship-sku]')).toHaveText('SC-RING-001')
      await expect(canvas.locator(nodeSelector(labor)).locator('[data-relationship-sku]')).toHaveText('GF-RING-001')
      await expect(canvas.locator(nodeSelector(contract)).locator('[data-relationship-sku]')).toHaveText('HT-RING-001')
      await expect(canvas.locator(nodeSelector(extraOrder)).locator('[data-relationship-sku]')).toHaveText('—')
      await expect(canvas.locator(nodeSelector(contract)).getByRole('button', { name: '详情', exact: true })).toBeVisible()
      const kindColors = await Promise.all([quote, production, labor, contract].map((item) => canvas.locator(nodeSelector(item)).evaluate((element) => {
        const header = element.firstElementChild as HTMLElement
        const style = getComputedStyle(element)
        return { borderLeftColor: style.borderLeftColor, headerBg: getComputedStyle(header).backgroundColor }
      })))
      expect(new Set(kindColors.map((entry) => entry.borderLeftColor)).size).toBe(4)
      const nonCenterQuoteHeaderBg = await canvas.locator(nodeSelector(otherQuote)).evaluate((element) => getComputedStyle(element.firstElementChild as HTMLElement).backgroundColor)
      expect(kindColors[0]!.headerBg).not.toBe(nonCenterQuoteHeaderBg)
      await expect(canvas.locator(nodeSelector(labor))).toHaveCount(1)
      await expect(canvas.locator(edgeSelector(otherOrder, labor))).toHaveAttribute('d', / C /)
      await expect(canvas.locator(edgeSelector(otherOrder, labor))).not.toHaveAttribute('stroke-dasharray', /.+/)
      await expect(canvas.locator(edgeSelector(otherQuote, quote))).toHaveAttribute('stroke-dasharray', '5 4')
      const flow = [[quote, production], [production, labor], [labor, contract]] as const
      for (const [from, to] of flow) {
        const line = canvas.locator(edgeSelector(from, to))
        await expect(line).toHaveAttribute('d', / C /)
        const ends = await line.evaluate((path, selectors) => {
          const source = document.querySelector<HTMLElement>(selectors.source)!
          const destination = document.querySelector<HTMLElement>(selectors.destination)!
          const edge = path as unknown as SVGPathElement
          const start = edge.getPointAtLength(0)
          const end = edge.getPointAtLength(edge.getTotalLength())
          return [start.x - source.offsetLeft - source.offsetWidth, end.x - destination.offsetLeft, start.y - source.offsetTop - source.offsetHeight / 2, end.y - destination.offsetTop - destination.offsetHeight / 2]
        }, { source: nodeSelector(from), destination: nodeSelector(to) })
        expect(ends.every((difference) => Math.abs(difference) < 1)).toBe(true)
      }
      await graph.getByRole('button', { name: '全图', exact: true }).click()
      expect(await canvas.evaluate((element) => element.scrollWidth <= element.clientWidth + 1 && element.scrollHeight <= element.clientHeight + 1)).toBe(true)
      await dialog.screenshot({ path: info.outputPath('relationship-tree.png') })
      await writeFile(info.outputPath('relationship-tree.txt'), await graph.innerText(), 'utf8')
    } else {
      await expect(canvas.locator('[data-relationship-level="-1"]').first()).toBeVisible()
      if (record.kind === 'production') {
        const requestsBeforeCentering = requests.length
        await graph.getByRole('button', { name: `以${quote.businessId}为中心` }).click()
        await expect(graph.getByText(otherOrder.businessId!)).toBeVisible()
        await graph.getByRole('button', { name: '返回上一单据' }).click()
        await expect(graph.getByRole('button', { name: `以${quote.businessId}为中心` })).toBeVisible()
        expect(requests).toHaveLength(requestsBeforeCentering)
      }
    }
    expect([...new Set(requests)]).toEqual([`/api/document-relationships/${record.kind}/${record.id}/graph`])
    await dialog.getByRole('button', { name: '历史记录', exact: true }).click()
    await expect(graph).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(trigger).toBeFocused()
    expect(state.writes.filter((request) => request !== 'PUT /api/production-workspace/public-columns')).toEqual([])
  })
}

test('the 320 pixel phone dialog keeps scrolling inside the canvas and can fit the entire graph', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop')
  await page.setViewportSize({ width: 320, height: 690 })
  await mockUiWorkspaces(page, '/api/quotes')
  await installRelationships(page)
  await page.goto('/quotes')
  await page.getByRole('button', { name: triggerLabels.quotation }).click()
  const dialog = page.getByRole('dialog', { name: '报价单历史与关系' })
  const canvas = dialog.getByRole('region', { name: '关系画布' })
  await expect(canvas.locator(nodeSelector(contract))).toHaveCount(1)
  expect(await canvas.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true)
  await dialog.getByRole('button', { name: '定位', exact: true }).click()
  await expect(canvas.locator(nodeSelector(quote))).toBeInViewport()
  await dialog.screenshot({ path: info.outputPath('relationship-tree-phone-readable.png') })
  const boundary = await canvas.boundingBox()
  const beforeDrag = await canvas.evaluate((element) => element.scrollLeft)
  await page.mouse.move(boundary!.x + boundary!.width - 25, boundary!.y + 12)
  await page.mouse.down()
  await page.mouse.move(boundary!.x + 30, boundary!.y + 12, { steps: 5 })
  await page.mouse.up()
  expect(await canvas.evaluate((element) => element.scrollLeft)).toBeGreaterThan(beforeDrag + 100)
  await dialog.getByRole('button', { name: '全图', exact: true }).click()
  expect(await canvas.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true)
  expect(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true)
  await dialog.screenshot({ path: info.outputPath('relationship-tree-phone.png') })
  await dialog.getByRole('button', { name: '放大', exact: true }).click()
  expect(await canvas.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true)
})

test('wheel zoom follows the current pointer and the scrollbar pans the canvas directly', async ({ page }) => {
  await mockUiWorkspaces(page, '/api/quotes')
  await installRelationships(page)
  await page.goto('/quotes')
  await page.addStyleTag({ content: '[data-relationship-canvas]::-webkit-scrollbar { width: 16px; height: 16px; } [data-relationship-canvas]::-webkit-scrollbar-thumb { background: #707070; }' })
  await page.getByRole('button', { name: triggerLabels.quotation }).click()
  const dialog = page.getByRole('dialog', { name: '报价单历史与关系' })
  const canvas = dialog.getByRole('region', { name: '关系画布' })
  const current = canvas.locator(nodeSelector(quote))
  await expect(current).toBeVisible()
  const worldPoint = ({ clientX, clientY }: { clientX: number; clientY: number }) => current.evaluate((element, point) => {
    const bounds = element.getBoundingClientRect()
    const scale = bounds.width / (element as HTMLElement).offsetWidth
    return { x: (point.clientX - bounds.left) / scale, y: (point.clientY - bounds.top) / scale, scale }
  }, { clientX, clientY })
  const bounds = (await canvas.boundingBox())!
  for (const [horizontal, vertical, delta] of [[0.25, 0.34, -140], [0.68, 0.7, -140], [0.61, 0.39, 100]] as const) {
    const pointer = { clientX: bounds.x + bounds.width * horizontal, clientY: bounds.y + bounds.height * vertical }
    const before = await worldPoint(pointer)
    await page.mouse.move(pointer.clientX, pointer.clientY)
    await page.mouse.wheel(0, delta)
    await expect.poll(async () => ((await worldPoint(pointer)).scale - before.scale) * -Math.sign(delta)).toBeGreaterThan(0.01)
    const after = await worldPoint(pointer)
    expect(Math.abs(after.x - before.x) * after.scale).toBeLessThan(2)
    expect(Math.abs(after.y - before.y) * after.scale).toBeLessThan(2)
  }
  const scrollbar = await canvas.evaluate((element) => {
    const box = element.getBoundingClientRect()
    const thumbCenter = (element.scrollLeft + element.clientWidth / 2) * element.clientWidth / element.scrollWidth
    return { x: box.left + thumbCenter, y: box.top + (element.clientHeight + element.offsetHeight) / 2, left: element.scrollLeft, top: element.scrollTop, gutter: element.offsetHeight - element.clientHeight }
  })
  expect(scrollbar.gutter).toBeGreaterThan(0)
  await page.mouse.move(scrollbar.x, scrollbar.y)
  await page.mouse.down()
  await page.mouse.move(scrollbar.x + 40, scrollbar.y, { steps: 8 })
  await page.mouse.up()
  await expect.poll(() => canvas.evaluate((element) => element.scrollLeft)).toBeGreaterThan(scrollbar.left + 40)
  expect(await canvas.evaluate((element) => element.scrollTop)).toBe(scrollbar.top)
})

const tinySvg = '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="120"><rect width="160" height="120" fill="#eef8f5"/><circle cx="80" cy="60" r="34" fill="none" stroke="#087f68" stroke-width="10"/></svg>'

async function installDetailMocks(page: Page) {
  await page.route('**/api/mock-images/**', (route) => route.fulfill({ contentType: 'image/svg+xml', body: tinySvg }))
  await page.route(`**/api/quotes/${quote.businessId}`, (route) => route.fulfill({
    json: {
      ...uiAuditQuote,
      localId: quote.id,
      businessId: quote.businessId,
      sku: quote.sku,
      material: 'S925',
      style: '戒指',
      status: '审核通过',
      images: [{ id: 'img-1', name: '报价主图.svg', url: '/api/mock-images/quote-main.svg' }],
      cadImages: [],
      detailRows: [],
      recognitionDetails: [],
      canAccessForWorkflow: true,
    },
  }))
  await page.route(`**/api/quotes/${quote.businessId}/comments`, (route) => route.fulfill({ json: { comments: [] } }))
  await page.route(`**/api/quotes/${quote.businessId}/operation-records*`, (route) => route.fulfill({ json: { records: [], total: 0 } }))
  await page.route(`**/api/production-workspace/${production.id}`, (route) => route.fulfill({
    json: {
      id: production.id,
      businessId: production.businessId,
      sku: production.sku,
      orderType: '样品',
      status: '待跟单确认供应商',
      workflowStatus: '待跟单确认供应商',
      urgency: '普通',
      productionRequirements: '样品精细抛光',
      payload: { followerSku: production.sku, productionRequirements: '样品精细抛光', orderQuantity: '20' },
      productImages: [{ id: 'po-img-1', name: '生产产品图.svg', url: '/api/mock-images/prod-main.svg' }],
      cadImages: [],
      sampleImages: [],
      moldImages: [],
      finalConfirmationImages: [],
      actions: [],
      voided: false,
      complete: false,
      canEditSalesFields: false,
      canEditFollowerFields: false,
    },
  }))
  await page.route(`**/api/production-workspace/${production.id}/comments`, (route) => route.fulfill({ json: { comments: [] } }))
  await page.route(`**/api/labor-fee-confirmations/${labor.businessId}`, (route) => route.fulfill({
    json: {
      id: labor.id,
      businessId: labor.businessId,
      sku: labor.sku,
      material: 'S925',
      style: '戒指',
      customerName: '验收客户',
      supplierName: '尚达银厂',
      laborStatus: '报价处理',
      laborType: '普通工费',
      quantity: '50',
      quoteQuantity: '50',
      productionRequirements: '原生产要求',
      productImages: [{ id: 'l-img-1', name: '工费主图.svg', url: '/api/mock-images/labor-main.svg' }],
      packagingImages: [],
      logoImages: [],
      cadImages: [],
      finalConfirmationImages: [],
      recognitionDetails: [],
    },
  }))
  await page.route(`**/api/labor-fee-confirmations/${labor.businessId}/comments`, (route) => route.fulfill({ json: { comments: [] } }))
  await page.route(`**/api/labor-fee-confirmations/${labor.businessId}/operation-records*`, (route) => route.fulfill({ json: { records: [], total: 0 } }))
  await page.route(`**/api/supplier-contracts/${contract.businessId}`, (route) => route.fulfill({
    json: {
      id: contract.id,
      businessId: contract.businessId,
      sku: contract.sku,
      material: 'S925',
      style: '戒指',
      customerName: '验收客户',
      supplierName: '尚达银厂',
      laborStatus: '审核通过',
      contractStatus: '已下发',
      laborType: '普通工费',
      quantity: '50',
      quoteQuantity: '50',
      finalPrice: '12.500',
      finalPlateFee: '80.00',
      productionRequirements: '合同生产要求',
      productImages: [{ id: 'c-img-1', name: '合同主图.svg', url: '/api/mock-images/contract-main.svg' }],
      packagingImages: [],
      logoImages: [],
      cadImages: [],
      finalConfirmationImages: [],
      recognitionDetails: [],
    },
  }))
  await page.route(`**/api/supplier-contracts/${contract.businessId}/comments`, (route) => route.fulfill({ json: { comments: [] } }))
  await page.route(`**/api/supplier-contracts/${contract.businessId}/operation-records*`, (route) => route.fulfill({ json: { records: [], total: 0 } }))
}

test('opens document details in a layered modal from the relationship graph and returns cleanly to inspect other nodes', async ({ page }, info) => {
  await mockUiWorkspaces(page, '/api/production-workspace')
  await installRelationships(page)
  await installDetailMocks(page)
  await page.goto('/production-orders')
  const trigger = page.getByRole('button', { name: triggerLabels.production, exact: true })
  await expect(trigger).toBeVisible({ timeout: 25_000 })
  await trigger.click()
  const historyDialog = page.getByRole('dialog', { name: '历史', exact: true })
  await historyDialog.getByRole('button', { name: '单据关系', exact: true }).click()
  const graph = historyDialog.getByLabel('单据关系图')
  const canvas = graph.getByRole('region', { name: '关系画布' })
  await expect(canvas.locator(nodeSelector(production))).toHaveAttribute('data-relationship-center', 'true')
  const initialUrl = page.url()

  // Zoom in so we can verify canvas zoom & pan survive opening/closing detail modals.
  await graph.getByRole('button', { name: '定位', exact: true }).click()
  const zoomBefore = await graph.getByLabel('缩放比例').innerText()
  await historyDialog.screenshot({ path: info.outputPath('relationship-graph-desktop.png') })

  // 1) Open 报价单 detail in-page modal, open ImageViewer above it, press Escape step-by-step.
  await canvas.locator(nodeSelector(quote)).getByRole('button', { name: '详情', exact: true }).click()
  const quoteModal = page.locator(`[data-document-detail-dialog="quotation/${quote.id}"]`)
  await expect(quoteModal).toBeVisible()
  expect(page.url()).toBe(initialUrl)
  await expect(quoteModal.locator('[data-document-detail-sku]')).toContainText('UI-RING-001')
  const layerOrder = await page.evaluate(() => {
    const historyOverlay = document.querySelector('[role="dialog"]')?.parentElement
    const detailOverlay = document.querySelector('[data-document-detail-overlay]')
    return {
      historyZ: Number(getComputedStyle(historyOverlay!).zIndex),
      detailZ: Number(getComputedStyle(detailOverlay!).zIndex),
    }
  })
  expect(layerOrder.detailZ).toBeGreaterThan(layerOrder.historyZ)
  await expect(quoteModal.getByRole('img', { name: '报价主图.svg' })).toBeVisible()
  await page.screenshot({ path: info.outputPath('relationship-detail-modal-quote.png') })

  // Open ImageViewer above the detail modal and verify z-index + Escape closes only ImageViewer.
  await quoteModal.getByRole('button', { name: /放大查看/ }).click()
  const viewerDialog = page.getByRole('dialog', { name: '报价主图.svg' })
  await expect(viewerDialog).toBeVisible()
  const viewerZ = await viewerDialog.evaluate((el) => Number(getComputedStyle(el.parentElement!).zIndex))
  expect(viewerZ).toBeGreaterThan(layerOrder.detailZ)
  await page.keyboard.press('Escape')
  await expect(viewerDialog).toHaveCount(0)
  await expect(quoteModal).toBeVisible()

  // Return to relationship graph via button; verify graph state preserved.
  await quoteModal.getByRole('button', { name: '返回单据关系', exact: true }).click()
  await expect(quoteModal).toHaveCount(0)
  await expect(historyDialog).toBeVisible()
  expect(await graph.getByLabel('缩放比例').innerText()).toBe(zoomBefore)

  // 2) Open 生产单 detail on desktop (stays in modal instead of redirecting) and close with Escape.
  await canvas.locator(nodeSelector(production)).getByRole('button', { name: '详情', exact: true }).click()
  const prodModal = page.locator(`[data-document-detail-dialog="production/${production.id}"]`)
  await expect(prodModal).toBeVisible()
  expect(page.url()).toBe(initialUrl)
  await expect(prodModal.getByText('样品精细抛光')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(prodModal).toHaveCount(0)
  await expect(historyDialog).toBeVisible()

  // 3) Open 工费单 detail, make an unsaved edit, verify ConfirmDialog stacks above detail modal.
  await canvas.locator(nodeSelector(labor)).getByRole('button', { name: '详情', exact: true }).click()
  const laborModal = page.locator(`[data-document-detail-dialog="labor/${labor.id}"]`)
  await expect(laborModal).toBeVisible()
  await expect(laborModal.getByText('尚达银厂')).toBeVisible()
  await laborModal.getByRole('button', { name: '编辑', exact: true }).click()
  const reqInput = laborModal.getByLabel('生产要求')
  await expect(reqInput).toBeEditable()
  await reqInput.fill('修改后的生产要求')
  await laborModal.getByRole('button', { name: '返回单据关系', exact: true }).click()
  const confirmDialog = page.getByRole('dialog', { name: '有未保存的修改' })
  await expect(confirmDialog).toBeVisible()
  const confirmZ = await confirmDialog.evaluate((el) => Number(getComputedStyle(el.parentElement!).zIndex))
  expect(confirmZ).toBeGreaterThan(layerOrder.detailZ)
  await confirmDialog.getByRole('button', { name: '继续编辑', exact: true }).click()
  await expect(confirmDialog).toHaveCount(0)
  await expect(laborModal).toBeVisible()
  await laborModal.getByRole('button', { name: '返回单据关系', exact: true }).click()
  await page.getByRole('dialog', { name: '有未保存的修改' }).getByRole('button', { name: '仍要返回', exact: true }).click()
  await expect(laborModal).toHaveCount(0)
  await expect(historyDialog).toBeVisible()

  // 4) Open 合同 detail and close by clicking detail modal backdrop (history dialog stays open).
  await canvas.locator(nodeSelector(contract)).getByRole('button', { name: '详情', exact: true }).click()
  const contractModal = page.locator(`[data-document-detail-dialog="contract/${contract.id}"]`)
  await expect(contractModal).toBeVisible()
  await expect(contractModal.getByText('合同生产要求')).toBeVisible()
  await page.locator('[data-document-detail-overlay]').click({ position: { x: 4, y: 4 } })
  await expect(contractModal).toHaveCount(0)
  await expect(historyDialog).toBeVisible()
  expect(page.url()).toBe(initialUrl)

  // Final Escape closes the relationship dialog cleanly.
  await page.keyboard.press('Escape')
  await expect(historyDialog).toHaveCount(0)
})
