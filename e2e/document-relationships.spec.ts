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
  [labor.id]: { upstream: [{ node: production, relations: ['production_labor'] }], downstream: [{ node: contract, relations: ['labor_contract'] }] },
  [contract.id]: { upstream: [{ node: labor, relations: ['labor_contract'] }] },
}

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
    await expect(graph).toContainText(record.businessId!)
    if (record.kind === 'quotation') {
      await expect(graph.getByText('复制报价、同步报价资料')).toBeVisible()
      await expect(graph.getByText(otherOrder.businessId!)).toBeVisible()
      await graph.getByRole('button', { name: `展开${production.businessId}的下游` }).click()
      await graph.getByRole('button', { name: `展开${labor.businessId}的下游` }).click()
      await expect(graph.getByText(contract.businessId!)).toBeVisible()
      await expect(graph.locator(`a[href="/supplier-contracts/${contract.businessId}"]`)).toHaveText('详情')
      await graph.getByRole('button', { name: `展开${otherQuote.businessId}的下游` }).click()
      await expect(graph.getByText('本分支已出现')).toBeVisible()
      await dialog.screenshot({ path: info.outputPath('relationship-tree.png') })
      await writeFile(info.outputPath('relationship-tree.txt'), await graph.innerText(), 'utf8')
      await graph.getByRole('button', { name: '查看更多关联单据' }).click()
      await expect(graph.getByText(extraOrder.businessId!)).toBeVisible()
    } else {
      await expect(graph.getByRole('list', { name: '上游单据' }).first()).toBeVisible()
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

test('relationship branches stay readable in the 320 pixel phone dialog', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop')
  await page.setViewportSize({ width: 320, height: 690 })
  await mockUiWorkspaces(page, '/api/quotes')
  await installRelationships(page)
  await page.goto('/quotes')
  await page.getByRole('button', { name: triggerLabels.quotation }).click()
  const dialog = page.getByRole('dialog', { name: '报价单历史与关系' })
  await dialog.getByRole('button', { name: `展开${production.businessId}的下游` }).click()
  await dialog.getByRole('button', { name: `展开${labor.businessId}的下游` }).click()
  await expect(dialog.getByText(contract.businessId!)).toBeVisible()
  expect(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true)
  await dialog.screenshot({ path: info.outputPath('relationship-tree-phone.png') })
})
