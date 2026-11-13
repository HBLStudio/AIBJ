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

test('applies a test sync draft with its scope and preserves the draft on rejection for retry', async (t) => {
  const { context, state } = fixture({ scope: 'test' })
  let attempts = 0
  t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
    const url = new URL(input, 'https://local.invalid')
    if (url.pathname.endsWith('/sync-drafts/apply')) {
      attempts++
      if (url.searchParams.get('scope') !== 'test') return Response.json({ error: 'test_record_scope_forbidden' }, { status: 403 })
      assert.equal(new Headers(init.headers).get('Idempotency-Key'), 'sync-draft')
      return attempts === 1
        ? Response.json({ error: 'sync_draft_apply_failed' }, { status: 400 })
        : Response.json({ applied: true })
    }
    return Response.json(quote)
  })
  await assert.rejects(saveQuoteDetailChanges(context))
  assert.equal(state.draftId, 'sync-draft')
  assert.equal(await saveQuoteDetailChanges(context), true)
  assert.equal(state.draftId, null)
  assert.equal(attempts, 2)
})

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

for (const sync of [false, true]) {
  test(`saves corrected weight before pending pricing${sync ? ' and sync' : ''} without refreshing away gold draft`, async (t) => {
    const writes: Array<string | Record<string, string>> = []
    let persistedWeight = '2.0g以内'
    const { context, state } = fixture({
      syncDraftId: sync ? 'sync-draft' : null,
      productDirty: true, changedProductFields: { castingWeight: '2.0', customer: '新客户' },
      saveProductFields: async fields => { writes.push(fields); persistedWeight = fields.castingWeight ?? persistedWeight },
      detailSave: { canSave: true, saving: false, save: async () => { writes.push('detail'); return true } },
    })
    context.productDraft.castingWeight = '2.0'
    context.productDraft.customer = '新客户'
    context.pricingSave = { canSave: true, saving: false, save: async () => {
      writes.push('pricing')
      assert.equal(state.pricingRefreshes, 0, 'gold draft must not be reloaded before its save')
      if (persistedWeight !== '2.0') throw new ApiError('quote_casting_weight_invalid', 400, 'quote_casting_weight_invalid', null)
      return true
    } }
    t.mock.method(globalThis, 'fetch', async (url: string) => {
      if (url.endsWith('/sync-drafts/apply')) { writes.push('sync'); return Response.json({ applied: true }) }
      return Response.json({ ...quote, castingWeight: persistedWeight })
    })
    assert.equal(await saveQuoteDetailChanges(context), true)
    assert.deepEqual(writes, [{ castingWeight: '2.0' }, 'pricing', ...(sync ? ['sync'] : []), { customer: '新客户' }, 'detail'])
    assert.equal(state.pricingRefreshes, sync ? 1 : 0)
    assert.deepEqual(context.changedProductFields, { castingWeight: '2.0', customer: '新客户' })
    assert.equal(state.saving, false)
  })
}

test('corrected weight is saved before sync even without a pricing change', async (t) => {
  const writes: Array<string | Record<string, string>> = []
  const { context } = fixture({
    productDirty: true, changedProductFields: { castingWeight: '0' },
    saveProductFields: async fields => { writes.push(fields) },
  })
  context.productDraft.castingWeight = '0'
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (url.endsWith('/sync-drafts/apply')) { writes.push('sync'); return Response.json({ applied: true }) }
    return Response.json({ ...quote, castingWeight: '0' })
  })
  assert.equal(await saveQuoteDetailChanges(context), true)
  assert.deepEqual(writes, [{ castingWeight: '0' }, 'sync'])
})

test('failed weight prerequisite blocks pricing, sync and details without reporting partial success', async (t) => {
  const reason = new ApiError('quote_casting_weight_invalid', 400, 'quote_casting_weight_invalid', 'weight-failed')
  const writes: string[] = []
  const { context, state } = fixture({
    productDirty: true, changedProductFields: { castingWeight: '2.0' },
    saveProductFields: async () => { writes.push('weight'); throw reason },
    pricingSave: { canSave: true, saving: false, save: async () => { writes.push('pricing'); return true } },
    detailSave: { canSave: true, saving: false, save: async () => { writes.push('detail'); return true } },
  })
  t.mock.method(globalThis, 'fetch', async () => { writes.push('sync'); return Response.json({}) })
  await assert.rejects(saveQuoteDetailChanges(context), error => error === reason)
  assert.deepEqual(writes, ['weight'])
  assert.equal(state.pricingRefreshes, 0)
  assert.equal(state.recordRefreshes, 0)
  assert.equal(state.draftId, 'sync-draft')
  assert.equal(state.saving, false)
})

for (const throws of [false, true]) {
  test(`pricing ${throws ? 'exception' : 'failure'} after corrected weight reports partial success and keeps other edits`, async (t) => {
    const writes: Array<string | Record<string, string>> = []
    const { context, state } = fixture({
      productDirty: true, changedProductFields: { castingWeight: '2.0', customer: '新客户' },
      saveProductFields: async fields => { writes.push(fields) },
      pricingSave: { canSave: true, saving: false, save: async () => {
        writes.push('pricing')
        if (throws) throw new ApiError('unauthorized', 401, 'unauthorized', 'pricing-failed')
        return false
      } },
      detailSave: { canSave: true, saving: false, save: async () => assert.fail('detail must wait') },
    })
    t.mock.method(globalThis, 'fetch', async () => assert.fail('sync must wait'))
    await assert.rejects(saveQuoteDetailChanges(context), /部分内容保存失败/)
    assert.deepEqual(writes, [{ castingWeight: '2.0' }, 'pricing'])
    assert.deepEqual(context.changedProductFields, { castingWeight: '2.0', customer: '新客户' })
    assert.equal(state.pricingRefreshes, 0)
    assert.equal(state.recordRefreshes, 1)
    assert.equal(state.draftId, 'sync-draft')
    assert.equal(state.saving, false)
  })
}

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
