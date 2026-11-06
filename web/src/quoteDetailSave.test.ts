import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiError } from './apiClient'
import { saveQuoteDetailChanges } from './quoteDetailSave'
import type { QuoteRow } from './quoteTypes'

const quote: QuoteRow = {
  feishuRecordId: 'target-quote', localId: 'local-quote', item: '测试耳钉',
  material: '14K', style: '耳钉', customer: 'Cha Diamonds', amount: '',
  status: '报价审核', image: null, submittedAt: '', description: '测试产品描述',
}
type SaveContext = Parameters<typeof saveQuoteDetailChanges>[0]

function fixture(overrides: Partial<SaveContext> = {}) {
  const state = { saving: false, draftId: 'sync-draft' as string | null, pricingRefreshes: 0, recordRefreshes: 0 }
  const noop = () => {}
  const context: SaveContext = {
    globalSaving: false, globalCanSave: true,
    setGlobalSaving: (value) => { state.saving = typeof value === 'function' ? value(state.saving) : value },
    productDirty: false, catalogDirty: false, changedProductFields: {}, catalogPick: null,
    syncDraftId: state.draftId, titleId: 'target-quote',
    setSyncDraftId: (value) => { state.draftId = typeof value === 'function' ? value(state.draftId) : value },
    setSyncPreview: noop,
    setPricingRefreshKey: () => { state.pricingRefreshes += 1 },
    setQuote: noop, setPersistedMaterialStyle: noop,
    productDraft: {
      material: quote.material, style: quote.style, customer: quote.customer,
      specification: '', qualityRequirement: '高品质', castingWeight: '', sku: '', description: quote.description,
    },
    pricingSave: null, detailSave: null, saveProductFields: async () => {},
    setCatalogPick: noop,
    setOperationRecordsRefreshKey: () => { state.recordRefreshes += 1 },
    ...overrides,
  }
  return { context, state }
}

test('persists pending gold price before applying sync and saving product/detail changes', async (t) => {
  const writes: string[] = []
  const { context, state } = fixture({
    pricingSave: { canSave: true, saving: false, save: async () => { writes.push('pricing'); return true } },
    saveProductFields: async () => { writes.push('product') },
    detailSave: { canSave: true, saving: false, save: async () => { writes.push('detail'); return true } },
  })
  context.productDraft.customer = '新客户'
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (url.endsWith('/sync-drafts/apply')) {
      writes.push('sync')
      assert.equal(new Headers(init.headers).get('Idempotency-Key'), 'sync-draft')
      assert.deepEqual(JSON.parse(String(init.body)), { draftId: 'sync-draft' })
      return Response.json({ applied: true })
    }
    return Response.json(quote)
  })

  assert.equal(await saveQuoteDetailChanges(context), true)
  assert.deepEqual(writes, ['pricing', 'sync', 'product', 'detail'])
  assert.equal(state.draftId, null)
  assert.equal(state.saving, false)
  assert.equal(state.recordRefreshes, 1)
})

test('sync refresh compares the draft against the latest saved product weight', async (t) => {
  const { context } = fixture({ saveProductFields: async () => assert.fail('synced weight must not be saved again') })
  context.productDraft.castingWeight = '23.5'
  t.mock.method(globalThis, 'fetch', async (url: string) => url.endsWith('/sync-drafts/apply')
    ? Response.json({ applied: true })
    : Response.json({ ...quote, castingWeight: '23.5', recognitionResult: '{"倒模重量":"20"}' }))
  assert.equal(await saveQuoteDetailChanges(context), true)
})

test('sync refresh compares unit-suffixed saved weight with the numeric product draft', async (t) => {
  const { context } = fixture({ saveProductFields: async () => assert.fail('normalizing weight units must not create a product write') })
  context.productDraft.castingWeight = '3'
  t.mock.method(globalThis, 'fetch', async (url: string) => url.endsWith('/sync-drafts/apply')
    ? Response.json({ applied: true })
    : Response.json({ ...quote, castingWeight: '3g', recognitionResult: '{"倒模重量":"3g"}' }))
  assert.equal(await saveQuoteDetailChanges(context), true)
})

test('failed pricing save stops dependent writes and retains the sync draft for retry', async (t) => {
  const { context, state } = fixture({
    productDirty: true, changedProductFields: { customer: '新客户' },
    pricingSave: { canSave: true, saving: false, save: async () => false },
    saveProductFields: async () => assert.fail('product must wait for pricing'),
    detailSave: { canSave: true, saving: false, save: async () => assert.fail('detail must wait for pricing') },
  })
  const fetch = t.mock.method(globalThis, 'fetch', async () => assert.fail('sync must wait for pricing'))

  await assert.rejects(saveQuoteDetailChanges(context), /保存报价输入失败/)
  assert.equal(fetch.mock.callCount(), 0)
  assert.equal(state.draftId, 'sync-draft')
  assert.equal(state.pricingRefreshes, 0)
  assert.equal(state.recordRefreshes, 0)
  assert.equal(state.saving, false)
})

test('pricing exception preserves the original error and stops sync', async (t) => {
  const reason = new ApiError('登录失效', 401, 'unauthorized', 'request-pricing-failed')
  const { context, state } = fixture({
    pricingSave: { canSave: true, saving: false, save: async () => { throw reason } },
  })
  const fetch = t.mock.method(globalThis, 'fetch', async () => assert.fail('sync must wait for pricing'))

  await assert.rejects(saveQuoteDetailChanges(context), (error) => error === reason)
  assert.equal(fetch.mock.callCount(), 0)
  assert.equal(state.draftId, 'sync-draft')
  assert.equal(state.saving, false)
})

test('sync failure reports partial save and retries the same draft without rewriting saved pricing', async (t) => {
  const writes: string[] = []
  let attempts = 0
  const { context, state } = fixture()
  context.pricingSave = {
    canSave: true, saving: false,
    save: async () => { writes.push('pricing'); context.pricingSave!.canSave = false; return true },
  }
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (url.endsWith('/sync-drafts/apply')) {
      attempts += 1
      writes.push('sync')
      assert.equal(new Headers(init.headers).get('Idempotency-Key'), 'sync-draft')
      if (attempts === 1) return Response.json({ error: 'sync_draft_apply_failed' }, { status: 400 })
      return Response.json({ applied: true })
    }
    return Response.json(quote)
  })

  await assert.rejects(saveQuoteDetailChanges(context), /部分内容保存失败：保存同步内容失败，请稍后重试/)
  assert.equal(state.draftId, 'sync-draft')
  assert.equal(state.pricingRefreshes, 0)
  assert.equal(state.recordRefreshes, 1)
  assert.equal(state.saving, false)
  assert.equal(await saveQuoteDetailChanges(context), true)
  assert.deepEqual(writes, ['pricing', 'sync', 'sync'])
  assert.equal(state.draftId, null)
  assert.equal(state.recordRefreshes, 2)
})
