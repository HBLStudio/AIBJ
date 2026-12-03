import assert from 'node:assert/strict'
import test from 'node:test'
import { createProductionPublicColumnsStore, normalizeProductionColumns, productionPublicColumnsKey, productionPublicViewBaseline, type ProductionColumns, type ProductionColumnsCache } from './productionPublicColumns'
import { normalizeProductionView } from './productionSavedViews'
import { RequestTimeoutError } from './apiClient'

const columns = (width = 240) => normalizeProductionColumns({ visible: ['sku'], frozen: [], widths: { sku: width } })
function fixture(options: { load?: () => Promise<unknown>; save?: (value: ProductionColumns) => Promise<unknown>; initial?: ProductionColumnsCache } = {}) {
  const saves: ProductionColumns[] = [], cache: ProductionColumnsCache[] = []
  const store = createProductionPublicColumnsStore({
    initial: options.initial ?? { columns: columns(), pending: false },
    load: options.load ?? (async () => columns()),
    save: async (value) => { saves.push(value); return options.save?.(value) },
    cache: (value) => cache.push(value), errorText: () => '自动保存失败',
  })
  return { store, saves, cache }
}
test('public layouts contain only column settings and use union-id scoped cache keys', () => {
  const normalized = normalizeProductionColumns({ ...columns(), query: 'private', filters: [{ field: 'sku', values: ['private'] }], status: 'done', selectedIds: ['secret'] })
  assert.deepEqual(Object.keys(normalized).sort(), ['frozen', 'order', 'requiredColumnsVersion', 'visible', 'widths'])
  assert.notEqual(productionPublicColumnsKey('one'), productionPublicColumnsKey('two'))
})
test('public baseline retains built-in filters and automatic columns but clears temporary filters', () => {
  const current = normalizeProductionView({ ...columns(), status: 'cad', category: 'bulk', query: 'temporary', filters: [{ field: 'sku', values: ['a'] }], sort: { field: 'sku', direction: 'asc' } })
  const baseline = productionPublicViewBaseline(current)
  assert.deepEqual(normalizeProductionColumns(baseline), columns())
  assert.equal(baseline.status, 'cad'); assert.equal(baseline.category, 'bulk')
  assert.equal(baseline.query, ''); assert.deepEqual(baseline.filters, []); assert.equal(baseline.sort, null)
})
test('server columns replace a clean browser cache without issuing a redundant write', async (t) => {
  const f = fixture({ load: async () => columns(320) }); t.after(() => f.store.stop())
  await f.store.start()
  assert.equal(f.store.getSnapshot().columns.widths.sku, 320)
  assert.equal(f.store.getSnapshot().status, 'saved'); assert.equal(f.saves.length, 0)
})
test('adjustments during initial loading win over the late server response', async (t) => {
  let release!: (value: ProductionColumns) => void
  const f = fixture({ load: () => new Promise((resolve) => { release = resolve }) }); t.after(() => f.store.stop())
  const load = f.store.start(); f.store.change(columns(400)); release(columns(320)); await load
  assert.equal(f.store.getSnapshot().columns.widths.sku, 400)
  assert.deepEqual(f.saves.map((value) => value.widths.sku), [400])
})
test('autosaves serialize and an earlier response cannot erase a newer adjustment', async (t) => {
  let release!: () => void
  let calls = 0
  const f = fixture({ save: async () => { if (++calls === 1) await new Promise<void>((resolve) => { release = resolve }) } }); t.after(() => f.store.stop())
  await f.store.start(); f.store.change(columns(320)); const saving = f.store.flush()
  f.store.change(columns(400)); release(); await saving
  assert.deepEqual(f.saves.map((value) => value.widths.sku), [320, 400])
  assert.equal(f.store.getSnapshot().columns.widths.sku, 400)
  assert.equal(f.cache.at(-1)!.pending, false)
})
test('failed autosave preserves the current cache and retries the latest layout', async (t) => {
  let fails = true
  const f = fixture({ save: async () => { if (fails) throw new Error('offline') } }); t.after(() => f.store.stop())
  await f.store.start(); f.store.change(columns(320)); await f.store.flush()
  assert.equal(f.store.getSnapshot().status, 'error'); assert.equal(f.cache.at(-1)!.pending, true)
  fails = false; f.store.change(columns(400)); await f.store.retry()
  assert.equal(f.store.getSnapshot().status, 'saved'); assert.equal(f.saves.at(-1)!.widths.sku, 400)
})
test('load failure does not blindly overwrite the server and retry recovers cached edits', async (t) => {
  let fails = true
  const f = fixture({ load: async () => { if (fails) throw new Error('offline'); return columns() } }); t.after(() => f.store.stop())
  await f.store.start(); f.store.change(columns(320)); await f.store.flush()
  assert.equal(f.saves.length, 0); assert.equal(f.store.getSnapshot().status, 'error')
  fails = false; await f.store.retry()
  assert.equal(f.saves[0].widths.sku, 320); assert.equal(f.store.getSnapshot().status, 'saved')
})
test('unsynced edits survive remount and stopped stores can restart under strict effects', async (t) => {
  const f = fixture(); await f.store.start(); f.store.change(columns(400)); f.store.stop()
  const recovered = fixture({ initial: f.cache.at(-1) }); t.after(() => recovered.store.stop())
  await recovered.store.start(); assert.equal(recovered.saves[0].widths.sku, 400)
  recovered.store.stop(); await recovered.store.start()
  assert.equal(recovered.store.getSnapshot().status, 'saved')
})

test('a timed out layout read retries once without saving over the remote layout', async (t) => {
  let reads = 0
  const f = fixture({ load: async () => { if (++reads === 1) throw new RequestTimeoutError('read-1'); return columns(360) } })
  t.after(() => f.store.stop())
  await f.store.start()
  assert.equal(reads, 2)
  assert.equal(f.store.getSnapshot().status, 'saved')
  assert.equal(f.store.getSnapshot().columns.widths.sku, 360)
  assert.equal(f.saves.length, 0)
})

test('repeated read timeouts stop after two attempts and identify a loading failure', async (t) => {
  let reads = 0
  const f = fixture({ load: async () => { reads++; throw new RequestTimeoutError('read-' + reads) } })
  t.after(() => f.store.stop())
  await f.store.start()
  assert.equal(reads, 2)
  assert.equal(f.store.getSnapshot().status, 'error')
  assert.equal(f.store.getSnapshot().errorPhase, 'load')
  assert.equal(f.saves.length, 0)
})

test('a layout save timeout stays pending without replay and identifies a saving failure', async (t) => {
  let fail = true
  const f = fixture({ save: async () => { if (fail) throw new RequestTimeoutError('save-1') } })
  t.after(() => f.store.stop())
  await f.store.start()
  f.store.change(columns(400))
  await f.store.flush()
  assert.equal(f.saves.length, 1)
  assert.equal(f.store.getSnapshot().errorPhase, 'save')
  assert.equal(f.cache.at(-1)?.pending, true)
  fail = false
  await f.store.retry()
  assert.equal(f.saves.length, 2)
  assert.equal(f.store.getSnapshot().errorPhase, null)
  assert.equal(f.cache.at(-1)?.pending, false)
})

test('stopping a timed out read prevents its automatic retry', async (t) => {
  let reject!: (reason: unknown) => void, reads = 0
  const f = fixture({ load: () => { reads++; return new Promise((_resolve, fail) => { reject = fail }) } })
  t.after(() => f.store.stop())
  const loading = f.store.start()
  f.store.stop()
  reject(new RequestTimeoutError('stopped-read'))
  await loading
  assert.equal(reads, 1)
  assert.equal(f.saves.length, 0)
})

test('automatic flush after a save timeout waits for an explicit retry', async (t) => {
  const f = fixture({ save: async () => { throw new RequestTimeoutError('save-1') } })
  t.after(() => f.store.stop())
  await f.store.start()
  f.store.change(columns(400))
  await f.store.flush()
  await f.store.flush() // pagehide uses this automatic path.
  assert.equal(f.saves.length, 1)
  assert.equal(f.store.getSnapshot().status, 'error')
  await f.store.retry()
  assert.equal(f.saves.length, 2)
})

test('a restored uncertain save reads the server before requiring an explicit retry', async (t) => {
  const first = fixture({ save: async () => { throw new RequestTimeoutError('save-1') } })
  await first.store.start()
  first.store.change(columns(400))
  await first.store.flush()
  first.store.stop()
  const restored = fixture({ initial: first.cache.at(-1), load: async () => columns(240) })
  t.after(() => restored.store.stop())
  await restored.store.start()
  assert.equal(restored.saves.length, 0)
  assert.equal(restored.store.getSnapshot().columns.widths.sku, 400)
  assert.equal(restored.store.getSnapshot().errorPhase, 'save')
  await restored.store.retry()
  assert.equal(restored.saves.length, 1)
  assert.equal(restored.cache.at(-1)?.pending, false)
})

test('a restored uncertain save that matches the server clears pending without a write', async (t) => {
  const f = fixture({ initial: { columns: columns(400), pending: true, retryRequired: true }, load: async () => columns(400) })
  t.after(() => f.store.stop())
  await f.store.start()
  assert.equal(f.saves.length, 0)
  assert.equal(f.store.getSnapshot().status, 'saved')
  assert.equal(f.cache.at(-1)?.pending, false)
})

test('reloading after a read failure does not authorize an uncertain cached save', async (t) => {
  let reads = 0
  const f = fixture({ initial: { columns: columns(400), pending: true, retryRequired: true }, load: async () => { if (++reads === 1) throw new Error('offline'); return columns(240) } })
  t.after(() => f.store.stop())
  await f.store.start()
  assert.equal(f.store.getSnapshot().errorPhase, 'load')
  await f.store.retry()
  assert.equal(reads, 2)
  assert.equal(f.saves.length, 0)
  assert.equal(f.store.getSnapshot().errorPhase, 'save')
  await f.store.retry()
  assert.equal(f.saves.length, 1)
})

test('leaving during a pending save preserves uncertainty even after a newer layout edit', async (t) => {
  let reject!: (reason: unknown) => void
  const first = fixture({ save: () => new Promise((_resolve, fail) => { reject = fail }) })
  t.after(() => first.store.stop())
  await first.store.start()
  first.store.change(columns(320))
  const saving = first.store.flush()
  assert.equal(first.cache.at(-1)?.retryRequired, true)
  first.store.change(columns(400))
  assert.equal(first.cache.at(-1)?.retryRequired, true)
  first.store.stop()
  reject(new DOMException('Aborted', 'AbortError'))
  await saving
  const restored = fixture({ initial: first.cache.at(-1), load: async () => columns(240) })
  t.after(() => restored.store.stop())
  await restored.store.start()
  assert.equal(restored.saves.length, 0)
  assert.equal(restored.store.getSnapshot().columns.widths.sku, 400)
  assert.equal(restored.store.getSnapshot().errorPhase, 'save')
})
