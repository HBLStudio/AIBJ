import { loadProductionListColumnPreferences } from './productionListColumnPreferences'
import { loadProductionColumnWidths, productionColumnWidthKey } from './productionColumnWidths'
import { normalizeProductionView, productionViewStateKey, type ProductionViewState } from './productionSavedViews'
import { RequestTimeoutError } from './apiClient'

export type ProductionColumns = Pick<ProductionViewState, 'order' | 'visible' | 'frozen' | 'widths' | 'requiredColumnsVersion'>
export type ProductionColumnsCache = { columns: ProductionColumns; pending: boolean; retryRequired?: boolean }
export type ProductionColumnsErrorPhase = 'load' | 'save'
export type ProductionColumnsSnapshot = { columns: ProductionColumns; status: 'loading' | 'saving' | 'saved' | 'error'; error: string; errorPhase: ProductionColumnsErrorPhase | null }
export const productionPublicColumnsKey = (unionId?: string | null) => 'aibj.production-public-columns.v1.' + encodeURIComponent(unionId || 'anonymous')
export function normalizeProductionColumns(raw: unknown): ProductionColumns {
  const { order, visible, frozen, widths, requiredColumnsVersion } = normalizeProductionView(raw)
  return { order, visible, frozen, widths, requiredColumnsVersion }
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
      if (cached?.columns && typeof cached.columns === 'object') return { columns: normalizeProductionColumns(cached.columns), pending: cached.pending === true, retryRequired: cached.pending === true && cached.retryRequired === true }
    }
  } catch { /* Invalid or unavailable cache falls back to existing local column preferences. */ }
  return { columns: normalizeProductionColumns({ ...loadProductionListColumnPreferences(), widths: loadProductionColumnWidths(productionColumnWidthKey(unionId)) }), pending: false }
}

type SyncOptions = {
  initial: ProductionColumnsCache
  load: (signal: AbortSignal) => Promise<unknown | null>
  save: (columns: ProductionColumns, signal: AbortSignal) => Promise<unknown>
  cache: (entry: ProductionColumnsCache) => void
  errorText: (reason: unknown, phase: ProductionColumnsErrorPhase) => string
}

export function createProductionPublicColumnsStore(options: SyncOptions) {
  let snapshot: ProductionColumnsSnapshot = { columns: options.initial.columns, status: 'loading', error: '', errorPhase: null }
  let pending = options.initial.pending, loaded = false, stopped = false
  let retryRequired = pending && options.initial.retryRequired === true
  let controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  let loading: Promise<void> | null = null, saving: Promise<void> | null = null
  const listeners = new Set<() => void>()
  const publish = (patch: Partial<ProductionColumnsSnapshot>) => { snapshot = { ...snapshot, ...patch }; listeners.forEach((listener) => listener()) }
  const cache = () => { try { options.cache({ columns: snapshot.columns, pending, retryRequired }) } catch { /* The server remains authoritative if the browser cache is unavailable. */ } }
  const flush = (): Promise<void> => {
    clearTimeout(timer)
    if (stopped || !loaded || !pending) return Promise.resolve()
    if (saving) return saving
    if (retryRequired) return Promise.resolve()
    const signal = controller.signal
    saving = (async () => {
      while (pending && !signal.aborted && !stopped) {
        const sent = snapshot.columns
        publish({ status: 'saving', error: '', errorPhase: null })
        retryRequired = true; cache()
        try {
          await options.save(sent, signal)
          if (signal.aborted || stopped) return
          pending = productionColumnsStateKey(sent) !== productionColumnsStateKey(snapshot.columns)
          retryRequired = false
          cache()
          if (!pending) publish({ status: 'saved', error: '' })
        } catch (reason) {
          if (signal.aborted || stopped) return
          pending = true; retryRequired = true; cache(); publish({ status: 'error', error: options.errorText(reason, 'save'), errorPhase: 'save' }); return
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
    publish({ status: 'loading', error: '', errorPhase: null })
    loading = (async () => {
      try {
        let remote: unknown | null
        try { remote = await options.load(signal) }
        catch (reason) {
          // Reading a layout is safe to repeat; an ambiguous save must remain pending.
          if (!(reason instanceof RequestTimeoutError) || signal.aborted || stopped) throw reason
          remote = await options.load(signal)
        }
        if (signal.aborted || stopped) return
        loaded = true
        if (!pending && remote != null) publish({ columns: normalizeProductionColumns(remote) })
        pending = remote == null || productionColumnsStateKey(normalizeProductionColumns(remote)) !== productionColumnsStateKey(snapshot.columns)
        if (!pending) retryRequired = false
        cache()
        if (pending && retryRequired) publish({ status: 'error', error: '上次字段配置保存未确认，当前布局仍保留在此页面。请重试保存。', errorPhase: 'save' })
        else if (pending) await flush()
        else publish({ status: 'saved', error: '' })
      } catch (reason) { if (!signal.aborted && !stopped) publish({ status: 'error', error: options.errorText(reason, 'load'), errorPhase: 'load' }) }
    })().finally(() => { if (controller.signal === signal) loading = null })
    return loading
  }
  return {
    getSnapshot: () => snapshot,
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    start, flush, retry: () => { if (!loaded) return start(); retryRequired = false; return flush() },
    change(columns: ProductionColumns) {
      const normalized = normalizeProductionColumns(columns)
      if (productionColumnsStateKey(normalized) === productionColumnsStateKey(snapshot.columns)) return
      pending = true; retryRequired = saving !== null; publish({ columns: normalized, status: loaded ? 'saving' : snapshot.status, error: loaded ? '' : snapshot.error, errorPhase: loaded ? null : snapshot.errorPhase }); cache()
      clearTimeout(timer); timer = setTimeout(() => { void flush() }, 250)
    },
    stop() { stopped = true; clearTimeout(timer); controller.abort() },
  }
}
