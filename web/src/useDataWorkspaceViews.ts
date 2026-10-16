import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError, requestJson } from './apiClient'
import {
  cloneDataWorkspaceViewState,
  createDataWorkspaceView,
  dataWorkspaceViewStatesEqual,
  DEFAULT_DATA_WORKSPACE_VIEW_NAME,
  emptyDataWorkspaceViewState,
  ensureDataWorkspaceTableViews,
  readDataWorkspaceTableViews,
  uniqueDataWorkspaceViewName,
  writeDataWorkspaceTableViews,
  type DataWorkspaceNamedView,
  type DataWorkspaceViewKind,
  type DataWorkspaceViewState,
} from './dataWorkspaceViewStore'

type ServerView = {
  id: string
  name: string
  kind?: DataWorkspaceViewKind
  state?: DataWorkspaceViewState
}

const PERSIST_DEBOUNCE_MS = 400
export const DATA_WORKSPACE_VIEWS_MAX = 40

function asNamedView(view: ServerView): DataWorkspaceNamedView | null {
  if (!view.id || !view.name) return null
  return {
    id: view.id,
    name: view.name,
    kind: view.kind === 'kanban' ? 'kanban' : 'table',
    state: view.state ? cloneDataWorkspaceViewState(view.state) : emptyDataWorkspaceViewState(),
  }
}

function persistLocal(category: string, views: DataWorkspaceNamedView[], activeViewId: string, migrated: boolean) {
  writeDataWorkspaceTableViews(category, { views, activeViewId, migrated })
}

export function useDataWorkspaceViews({
  category,
  viewState,
  onHydrate,
}: {
  category: string | null
  viewState: DataWorkspaceViewState
  onHydrate: (view: DataWorkspaceNamedView) => void
}) {
  const [views, setViews] = useState<DataWorkspaceNamedView[]>([])
  const [activeViewId, setActiveViewId] = useState('')
  const [migrated, setMigrated] = useState(false)
  const [syncError, setSyncError] = useState<string | null>(null)
  const hydratingRef = useRef(false)
  const appliedCategoryRef = useRef<string | null>(null)
  const viewsRef = useRef(views)
  const activeViewIdRef = useRef(activeViewId)
  const migratedRef = useRef(migrated)
  viewsRef.current = views
  activeViewIdRef.current = activeViewId
  migratedRef.current = migrated
  const onHydrateRef = useRef(onHydrate)
  onHydrateRef.current = onHydrate

  const remember = useCallback((nextViews: DataWorkspaceNamedView[], nextActive: string, nextMigrated = migratedRef.current) => {
    if (!category) return
    setViews(nextViews)
    setActiveViewId(nextActive)
    setMigrated(nextMigrated)
    persistLocal(category, nextViews, nextActive, nextMigrated)
  }, [category])

  const hydrate = useCallback((nextViews: DataWorkspaceNamedView[], preferredId: string | null, nextMigrated: boolean) => {
    const ensured = ensureDataWorkspaceTableViews({ views: nextViews, activeViewId: preferredId, migrated: nextMigrated })
    const active = ensured.views.find((item) => item.id === ensured.activeViewId) ?? ensured.views[0]!
    hydratingRef.current = true
    remember(ensured.views, active.id, nextMigrated)
    onHydrateRef.current(active)
    queueMicrotask(() => { hydratingRef.current = false })
  }, [remember])

  useEffect(() => {
    if (!category || appliedCategoryRef.current === category) return
    appliedCategoryRef.current = category
    const local = readDataWorkspaceTableViews(category)
    const controller = new AbortController()
    void (async () => {
      try {
        const payload = await requestJson<{ views?: ServerView[] }>(
          `/api/data/tables/${encodeURIComponent(category)}/views`,
          { signal: controller.signal },
        )
        if (controller.signal.aborted) return
        const remote = (payload.views ?? []).flatMap((item) => {
          const view = asNamedView(item)
          return view ? [view] : []
        })
        if (remote.length > 0) {
          hydrate(remote, local.activeViewId, true)
          setSyncError(null)
          return
        }
        if (!local.migrated && local.views.length > 0) {
          try {
            const imported = await requestJson<{ views?: ServerView[] }>(
              `/api/data/tables/${encodeURIComponent(category)}/views/import`,
              {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({
                  views: local.views.slice(0, DATA_WORKSPACE_VIEWS_MAX).map((view) => ({
                    id: view.id,
                    name: view.name,
                    kind: view.kind,
                    state: view.state,
                  })),
                }),
                signal: controller.signal,
              },
            )
            if (controller.signal.aborted) return
            const next = (imported.views ?? []).flatMap((item) => {
              const view = asNamedView(item)
              return view ? [view] : []
            })
            hydrate(next.length ? next : local.views, local.activeViewId, true)
            setSyncError(null)
            return
          } catch (reason) {
            if (controller.signal.aborted) return
            if (reason instanceof ApiError && reason.code === 'data_workspace_views_import_not_empty') {
              const retry = await requestJson<{ views?: ServerView[] }>(
                `/api/data/tables/${encodeURIComponent(category)}/views`,
                { signal: controller.signal },
              )
              if (controller.signal.aborted) return
              const next = (retry.views ?? []).flatMap((item) => {
                const view = asNamedView(item)
                return view ? [view] : []
              })
              hydrate(next.length ? next : local.views, local.activeViewId, true)
              setSyncError(null)
              return
            }
          }
        }
        if (remote.length === 0) {
          const created = await requestJson<{ view?: ServerView }>(
            `/api/data/tables/${encodeURIComponent(category)}/views`,
            {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ name: DEFAULT_DATA_WORKSPACE_VIEW_NAME, kind: 'table', state: emptyDataWorkspaceViewState() }),
              signal: controller.signal,
            },
          )
          if (controller.signal.aborted) return
          const view = created.view ? asNamedView(created.view) : null
          hydrate(view ? [view] : [], view?.id ?? null, true)
          setSyncError(null)
          return
        }
      } catch (reason) {
        if (controller.signal.aborted) return
        const fallback = ensureDataWorkspaceTableViews(local)
        hydrate(fallback.views, fallback.activeViewId, local.migrated === true)
        if (!(reason instanceof ApiError && reason.status === 401)) {
          setSyncError('视图暂时不可用，已使用本机缓存。')
        }
      }
    })()
    return () => controller.abort()
  }, [category, hydrate])

  useEffect(() => {
    if (!category || hydratingRef.current || !activeViewId) return
    const active = views.find((item) => item.id === activeViewId)
    if (!active || dataWorkspaceViewStatesEqual(active.state, viewState)) return
    const nextViews = views.map((item) => item.id === active.id ? { ...item, state: viewState } : item)
    remember(nextViews, active.id)
    if (!migrated) return
    const timer = window.setTimeout(() => {
      void requestJson(`/api/data/tables/${encodeURIComponent(category)}/views/${encodeURIComponent(active.id)}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ state: viewState }),
      }).catch(() => undefined)
    }, PERSIST_DEBOUNCE_MS)
    return () => window.clearTimeout(timer)
  }, [category, activeViewId, viewState, views, remember, migrated])

  const applyView = (view: DataWorkspaceNamedView, nextViews = viewsRef.current) => {
    hydratingRef.current = true
    remember(nextViews, view.id)
    onHydrateRef.current(view)
    queueMicrotask(() => { hydratingRef.current = false })
  }

  const addView = async () => {
    if (!category || views.length >= DATA_WORKSPACE_VIEWS_MAX) return
    const name = uniqueDataWorkspaceViewName(views.map((item) => item.name), DEFAULT_DATA_WORKSPACE_VIEW_NAME)
    const local = createDataWorkspaceView(name, emptyDataWorkspaceViewState())
    if (!migrated) {
      applyView(local, [...views, local])
      return
    }
    try {
      const created = await requestJson<{ view?: ServerView }>(`/api/data/tables/${encodeURIComponent(category)}/views`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name, kind: 'table', state: emptyDataWorkspaceViewState() }),
      })
      const view = created.view ? asNamedView(created.view) : local
      if (view) applyView(view, [...views, view])
      setSyncError(null)
    } catch {
      applyView(local, [...views, local])
      setSyncError('视图暂时不可用，已使用本机缓存。')
    }
  }

  const renameView = async (viewId: string, name: string) => {
    const next = views.map((item) => item.id === viewId ? { ...item, name } : item)
    remember(next, activeViewId)
    if (!category || !migrated) return
    try {
      await requestJson(`/api/data/tables/${encodeURIComponent(category)}/views/${encodeURIComponent(viewId)}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name }),
      })
    } catch {
      setSyncError('视图暂时不可用，已使用本机缓存。')
    }
  }

  const duplicateView = async (viewId: string) => {
    const source = views.find((item) => item.id === viewId)
    if (!source || !category || views.length >= DATA_WORKSPACE_VIEWS_MAX) return
    const name = uniqueDataWorkspaceViewName(views.map((item) => item.name), `${source.name} 的副本`)
    const local = createDataWorkspaceView(name, source.state, source.kind)
    if (!migrated) {
      applyView(local, [...views, local])
      return
    }
    try {
      const created = await requestJson<{ view?: ServerView }>(`/api/data/tables/${encodeURIComponent(category)}/views`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name, kind: source.kind, state: source.state }),
      })
      const view = created.view ? asNamedView(created.view) : local
      if (view) applyView(view, [...views, view])
    } catch {
      applyView(local, [...views, local])
      setSyncError('视图暂时不可用，已使用本机缓存。')
    }
  }

  const deleteView = async (viewId: string) => {
    if (views.length <= 1) return
    const index = views.findIndex((item) => item.id === viewId)
    if (index < 0) return
    const next = views.filter((item) => item.id !== viewId)
    const nextActive = viewId === activeViewId
      ? next[Math.min(index, next.length - 1)]!
      : next.find((item) => item.id === activeViewId) ?? next[0]!
    if (category && migrated) {
      try {
        await requestJson(`/api/data/tables/${encodeURIComponent(category)}/views/${encodeURIComponent(viewId)}`, { method: 'DELETE' })
      } catch {
        setSyncError('视图暂时不可用，已使用本机缓存。')
      }
    }
    applyView(nextActive, next)
  }

  const setViewKind = async (viewId: string, kind: DataWorkspaceViewKind) => {
    const next = views.map((item) => item.id === viewId ? { ...item, kind } : item)
    remember(next, activeViewId)
    if (!category || !migrated) return
    try {
      await requestJson(`/api/data/tables/${encodeURIComponent(category)}/views/${encodeURIComponent(viewId)}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ kind }),
      })
    } catch {
      setSyncError('视图暂时不可用，已使用本机缓存。')
    }
  }

  const activeView = views.find((item) => item.id === activeViewId) ?? null
  return {
    views,
    activeViewId,
    activeView,
    syncError,
    applyView,
    addView,
    renameView,
    duplicateView,
    deleteView,
    setViewKind,
  }
}
