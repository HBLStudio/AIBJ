import assert from 'node:assert/strict'
import test from 'node:test'
import { createProductionPublicColumnsStore, normalizeProductionColumns, productionPublicColumnsKey, productionPublicViewBaseline, type ProductionColumns, type ProductionColumnsCache } from './productionPublicColumns'
import { normalizeProductionView } from './productionSavedViews'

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
  assert.deepEqual(Object.keys(normalized).sort(), ['frozen', 'order', 'visible', 'widths'])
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
