import { expect, test, type Page } from '@playwright/test'
import { writeFile } from 'node:fs/promises'
import type { DocumentDirection, DocumentKind, DocumentNode, DocumentRelationship } from '../shared/document-relationships'
import { mockUiWorkspaces, uiWorkspaces } from './ui-workspace-fixtures'

test.setTimeout(60_000)

const quote: DocumentNode = { kind: 'quotation', id: 'ui-quote-001', businessId: 'BJ202611060001' }
const production: DocumentNode = { kind: 'production', id: 'ui-production-001', businessId: 'SC202611060001' }
const labor: DocumentNode = { kind: 'labor', id: 'ui-labor-001', businessId: 'GF202611060001' }
const contract: DocumentNode = { kind: 'contract', id: 'ui-contract-001', businessId: 'HT202611060001' }
const otherQuote: DocumentNode = { kind: 'quotation', id: 'other-quote', businessId: 'BJ202611060002' }
const otherOrder: DocumentNode = { kind: 'production', id: 'other-order', businessId: 'SC202611060002' }
const extraOrder: DocumentNode = { kind: 'production', id: 'extra-order', businessId: 'SC202611060003' }
const records = [quote, production, labor, contract, otherQuote, otherOrder, extraOrder]
const relationships: Record<string, Partial<Record<DocumentDirection, DocumentRelationship[]>>> = {
  [quote.id]: { downstream: [
    { node: otherQuote, relations: ['quote_copy', 'quote_sync'] },
    { node: production, relations: ['quote_order'] },
    { node: otherOrder, relations: ['quote_order'] },
  ] },
  [otherQuote.id]: { downstream: [{ node: quote, relations: ['quote_sync'] }] },
  [production.id]: { upstream: [{ node: quote, relations: ['quote_order'] }], downstream: [{ node: labor, relations: ['production_labor'] }] },
  [otherOrder.id]: { downstream: [{ node: labor, relations: ['production_labor'] }] },
  [labor.id]: { upstream: [{ node: production, relations: ['production_labor'] }], downstream: [{ node: contract, relations: ['labor_contract'] }] },
  [contract.id]: { upstream: [{ node: labor, relations: ['labor_contract'] }] },
}

const relationshipKey = (record: DocumentNode) => `${record.kind}/${record.id}`
const nodeSelector = (record: DocumentNode) => `[data-relationship-node="${relationshipKey(record)}"]`
const edgeSelector = (from: DocumentNode, to: DocumentNode) => `[data-relationship-edge="${relationshipKey(from)}>${relationshipKey(to)}"]`

async function installRelationships(page: Page) {
  await page.route('**/api/document-relationships/**', (route) => {
    const url = new URL(route.request().url())
    const id = url.pathname.split('/').at(-1)
    const root = records.find((node) => node.id === id)
    const direction = url.searchParams.get('direction') as DocumentDirection
    if (!root) return route.fulfill({ status: 404 })
    const firstQuotePage = id === quote.id && direction === 'downstream' && url.searchParams.get('page') === '1'
    const laterQuotePage = id === quote.id && direction === 'downstream' && !firstQuotePage
    return route.fulfill({ json: {
      root, hasMore: firstQuotePage,
      items: laterQuotePage ? [{ node: extraOrder, relations: ['quote_order'] }] : relationships[id!]?.[direction] ?? [],
    } })
  })
  await page.route('**/api/production-workspace/*/history?*', (route) => route.fulfill({ json: { entries: [], hasMore: false } }))
  await page.route('**/api/supplier-contracts/*/history', (route) => route.fulfill({ json: { approvals: [], exports: [], changes: [] } }))
  await page.route('**/api/**/operation-records?*', (route) => route.fulfill({ json: { records: [], total: 0 } }))
}

const triggerLabels: Record<DocumentKind, string> = {
  quotation: `历史与单据关系 ${quote.businessId}`, labor: `历史与单据关系 ${labor.businessId}`,
  production: `历史 ${production.businessId}`, contract: '查看合同历史 UI-RING-001',
}

for (const record of [quote, production, labor, contract]) {
  test(`opens and switches history and relationships from ${record.kind}`, async ({ page }, info) => {
    const workspace = uiWorkspaces.find((entry) => entry.id === record.businessId)!
    const state = await mockUiWorkspaces(page, workspace.api)
    await installRelationships(page)
    await page.goto(workspace.path)
    const trigger = page.getByRole('button', { name: triggerLabels[record.kind], exact: true })
    await expect(trigger).toBeVisible({ timeout: 25_000 })
    await expect(trigger.locator('xpath=ancestor::td[1]').getByRole('button', { name: /历史/ })).toHaveCount(1)
    await trigger.focus()
    await page.keyboard.press('Enter')
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: '单据关系', exact: true }).click()
    const graph = dialog.getByLabel('单据关系图')
    const canvas = graph.getByRole('region', { name: '关系画布' })
    await expect(canvas.locator(nodeSelector(record))).toHaveAttribute('data-relationship-level', '0')
    await expect(canvas.locator('svg path[data-relationship-edge]').first()).toHaveAttribute('marker-end', /^url\(#/)
    if (record.kind === 'quotation') {
      await expect(graph.getByText('复制报价、同步报价资料')).toBeVisible()
      await expect(canvas.locator(nodeSelector(otherOrder))).toHaveAttribute('data-relationship-level', '1')
      await expect(canvas.locator(nodeSelector(contract))).toHaveAttribute('data-relationship-level', '3')
      await expect(graph.locator(`a[href="/supplier-contracts/${contract.businessId}"]`)).toHaveText('详情')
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
      await graph.getByRole('button', { name: `收起${production.businessId}的下游` }).click()
      await expect(canvas.locator(edgeSelector(production, labor))).toHaveCount(0)
      await expect(canvas.locator(nodeSelector(contract))).toHaveCount(1)
      await graph.getByRole('button', { name: `收起${otherOrder.businessId}的下游` }).click()
      await expect(canvas.locator(nodeSelector(contract))).toHaveCount(0)
      await graph.getByRole('button', { name: `展开${production.businessId}的下游` }).click()
      await expect(canvas.locator(edgeSelector(labor, contract))).toHaveCount(1)
      await graph.getByRole('button', { name: '更多下游单据' }).click()
      await expect(canvas.locator(edgeSelector(quote, extraOrder))).toHaveCount(1)
    } else {
      await expect(canvas.locator('[data-relationship-level="-1"]').first()).toBeVisible()
      if (record.kind === 'production') {
        await graph.getByRole('button', { name: `以${quote.businessId}为中心` }).click()
        await expect(graph.getByText(otherOrder.businessId!)).toBeVisible()
        await graph.getByRole('button', { name: '返回上一单据' }).click()
        await expect(graph.getByRole('button', { name: `以${quote.businessId}为中心` })).toBeVisible()
      }
    }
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
  expect(await canvas.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true)
  await dialog.getByRole('button', { name: '定位', exact: true }).click()
  await expect(canvas.locator(nodeSelector(quote))).toBeInViewport()
  await dialog.screenshot({ path: info.outputPath('relationship-tree-phone-readable.png') })
  const boundary = await canvas.boundingBox()
  await page.mouse.move(boundary!.x + boundary!.width - 20, boundary!.y + 12)
  await page.mouse.down()
  await page.mouse.move(boundary!.x + 30, boundary!.y + 12, { steps: 5 })
  await page.mouse.up()
  expect(await canvas.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0)
  await dialog.getByRole('button', { name: '全图', exact: true }).click()
  expect(await canvas.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true)
  expect(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true)
  await dialog.screenshot({ path: info.outputPath('relationship-tree-phone.png') })
  await dialog.getByRole('button', { name: '放大', exact: true }).click()
  expect(await canvas.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true)
})
