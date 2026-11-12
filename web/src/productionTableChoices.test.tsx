import assert from 'node:assert/strict'
import test, { after } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { register } from 'tsx/esm/api'

const ssr = register({ namespace: 'production-choice-errors', tsconfig: fileURLToPath(new URL('../tsconfig.app.json', import.meta.url)) })
after(() => ssr.unregister())
const { useProductionTableChoices } = await ssr.import('./useProductionTableChoices.ts', import.meta.url) as typeof import('./useProductionTableChoices')
const { QueryClient, QueryClientProvider } = await ssr.import('@tanstack/react-query', import.meta.url) as typeof import('@tanstack/react-query')
type Access = Parameters<typeof useProductionTableChoices>[0]

const sales: Access = { unionId: 'owner', roleCodes: ['sales'], permissions: { createManual: true, editSalesFields: true, editFollowerFields: false, canUseSameOwnerFields: false, actions: ['confirm_order'] } }

async function renderChoices(access: Access, failed: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryOnMount: false, gcTime: Infinity } } })
  await client.fetchQuery({ queryKey: [failed, access.unionId, access.roleCodes], queryFn: async () => { throw new Error('旧选项失败') } }).catch(() => undefined)
  function Probe() { const result = useProductionTableChoices(access); return h('div', null, result.error ?? '无错误') }
  try { return renderToStaticMarkup(h(QueryClientProvider, { client }, h(Probe))) } finally { client.clear() }
}

test('disabled supplier and quoter queries do not keep stale errors on the sales list', async () => {
  for (const key of ['production-table-suppliers', 'production-table-quoters']) {
    assert.match(await renderChoices(sales, key), /无错误/)
  }
})

test('disabled handler query does not keep an old error after editing rights are removed', async () => {
  const access = { ...sales, permissions: { ...sales.permissions!, editSalesFields: false, actions: [] } }
  assert.match(await renderChoices(access, 'production-table-handlers'), /无错误/)
})

test('enabled handler errors remain visible', async () => {
  assert.match(await renderChoices(sales, 'production-table-handlers'), /旧选项失败/)
})

test('same-person supplier errors remain visible while those options are needed', async () => {
  const access = { ...sales, permissions: { ...sales.permissions!, canUseSameOwnerFields: true } }
  assert.match(await renderChoices(access, 'production-table-suppliers'), /旧选项失败/)
})
