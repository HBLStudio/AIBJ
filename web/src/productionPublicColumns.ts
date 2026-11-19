import { loadProductionListColumnPreferences } from './productionListColumnPreferences'
import { loadProductionColumnWidths, productionColumnWidthKey } from './productionColumnWidths'
import { normalizeProductionView, productionViewStateKey, type ProductionViewState } from './productionSavedViews'

export type ProductionColumns = Pick<ProductionViewState, 'order' | 'visible' | 'frozen' | 'widths'>
export type ProductionColumnsCache = { columns: ProductionColumns; pending: boolean }
export type ProductionColumnsSnapshot = { columns: ProductionColumns; status: 'loading' | 'saving' | 'saved' | 'error'; error: string }
export const productionPublicColumnsKey = (unionId?: string | null) => 'aibj.production-public-columns.v1.' + encodeURIComponent(unionId || 'anonymous')
export function normalizeProductionColumns(raw: unknown): ProductionColumns {
  const { order, visible, frozen, widths } = normalizeProductionView(raw)
  return { order, visible, frozen, widths }
}
export const productionColumnsStateKey = (columns: ProductionColumns) => productionViewStateKey(columns)
export function productionPublicViewBaseline(current: ProductionViewState): ProductionViewState {
  return normalizeProductionView({ ...current, query: '', filters: [], filterLogic: 'and', sorts: [], sort: null })
}
export function loadProductionPublicColumns(unionId?: string | null): ProductionColumnsCache {
  try {
    const raw = localStorage.getItem(productionPublicColumnsKey(unionId))
    if (raw) {
      const cached = JSON.parse(raw) as Partial<ProductionColumnsCache> | null
      if (cached?.columns && typeof cached.columns === 'object') return { columns: normalizeProductionColumns(cached.columns), pending: cached.pending === true }
    }
  } catch { /* Invalid or unavailable cache falls back to existing local column preferences. */ }
  return { columns: normalizeProductionColumns({ ...loadProductionListColumnPreferences(), widths: loadProductionColumnWidths(productionColumnWidthKey(unionId)) }), pending: false }
}

type SyncOptions = {
  initial: ProductionColumnsCache
  load: (signal: AbortSignal) => Promise<unknown | null>
  save: (columns: ProductionColumns, signal: AbortSignal) => Promise<unknown>
  cache: (entry: ProductionColumnsCache) => void
  errorText: (reason: unknown) => string
}

export function createProductionPublicColumnsStore(options: SyncOptions) {
  let snapshot: ProductionColumnsSnapshot = { columns: options.initial.columns, status: 'loading', error: '' }
  let pending = options.initial.pending, loaded = false, stopped = false
  let controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  let loading: Promise<void> | null = null, saving: Promise<void> | null = null
  const listeners = new Set<() => void>()
  const publish = (patch: Partial<ProductionColumnsSnapshot>) => { snapshot = { ...snapshot, ...patch }; listeners.forEach((listener) => listener()) }
  const cache = () => { try { options.cache({ columns: snapshot.columns, pending }) } catch { /* The server remains authoritative if the browser cache is unavailable. */ } }
  const flush = (): Promise<void> => {
    clearTimeout(timer)
    if (stopped || !loaded || !pending) return Promise.resolve()
    if (saving) return saving
    const signal = controller.signal
    saving = (async () => {
      while (pending && !signal.aborted && !stopped) {
        const sent = snapshot.columns
        publish({ status: 'saving', error: '' })
        try {
          await options.save(sent, signal)
          if (signal.aborted || stopped) return
          pending = productionColumnsStateKey(sent) !== productionColumnsStateKey(snapshot.columns)
          cache()
          if (!pending) publish({ status: 'saved', error: '' })
        } catch (reason) {
          if (signal.aborted || stopped) return
          pending = true; cache(); publish({ status: 'error', error: options.errorText(reason) }); return
        }
      }
    })().finally(() => { if (controller.signal === signal) saving = null })
    return saving
  }
  const start = (): Promise<void> => {
    if (stopped) { stopped = false; loaded = false; controller = new AbortController(); loading = null; saving = null }
    if (loaded) return flush()
    if (loading) return loading
    const signal = controller.signal
    publish({ status: 'loading', error: '' })
    loading = (async () => {
      try {
        const remote = await options.load(signal)
        if (signal.aborted || stopped) return
        loaded = true
        if (!pending && remote != null) publish({ columns: normalizeProductionColumns(remote) })
        pending = remote == null || productionColumnsStateKey(normalizeProductionColumns(remote)) !== productionColumnsStateKey(snapshot.columns)
        cache()
        if (pending) await flush(); else publish({ status: 'saved', error: '' })
      } catch (reason) { if (!signal.aborted && !stopped) publish({ status: 'error', error: options.errorText(reason) }) }
    })().finally(() => { if (controller.signal === signal) loading = null })
    return loading
  }
  return {
    getSnapshot: () => snapshot,
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    start, flush, retry: () => loaded ? flush() : start(),
    change(columns: ProductionColumns) {
      const normalized = normalizeProductionColumns(columns)
      if (productionColumnsStateKey(normalized) === productionColumnsStateKey(snapshot.columns)) return
      pending = true; publish({ columns: normalized, status: loaded ? 'saving' : snapshot.status, error: loaded ? '' : snapshot.error }); cache()
      clearTimeout(timer); timer = setTimeout(() => { void flush() }, 250)
    },
    stop() { stopped = true; clearTimeout(timer); controller.abort() },
  }
}
