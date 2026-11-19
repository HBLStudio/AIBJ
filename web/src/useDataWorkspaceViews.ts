import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError, requestJson, requestJsonWithIdempotency } from './apiClient'
import {
  cloneDataWorkspaceViewState, createDataWorkspaceView, dataWorkspaceViewStatesEqual,
  emptyDataWorkspaceViewState, uniqueDataWorkspaceViewName,
  type DataWorkspaceNamedView, type DataWorkspaceViewKind, type DataWorkspaceViewState,
} from './dataWorkspaceViewStore'

export const DATA_WORKSPACE_VIEWS_MAX = 40
const versionError = '当前服务尚未启用公共视图保存，请联系管理员更新服务后重试；当前调整仍保留。'
const fallback = (): DataWorkspaceNamedView => ({ id: 'public-default', name: '表格', kind: 'table', state: emptyDataWorkspaceViewState(), isDefault: true, revision: 0 })
const listOrder = (items: DataWorkspaceNamedView[]) => [...items].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
const viewError = (reason: unknown) => {
  if (reason instanceof Error && reason.message === versionError) return versionError
  if (reason instanceof ApiError) {
    if (reason.status === 401) return '登录状态已失效，请刷新后重试。'
    if (reason.status === 403) return '你没有维护该表公共视图的权限。'
    if (reason.code === 'data_workspace_view_duplicate_name') return '视图名称已存在，请换一个名称。'
    if (reason.status === 409 || reason.status === 404) return '公共视图已被其他人修改或删除，当前调整仍保留，请重新加载后再操作。'
    if (reason.code === 'data_workspace_views_too_many') return '公共视图最多 40 个，请先删除不再使用的视图。'
  }
  return '公共视图保存失败，当前调整仍保留，请重试。'
}

export function useDataWorkspaceViews({ category, viewState, canEdit, onHydrate, settingsReturn }: {
  category: string | null; viewState: DataWorkspaceViewState; canEdit: boolean
  onHydrate: (view: DataWorkspaceNamedView) => void
  settingsReturn?: { category: string; view: DataWorkspaceNamedView }
}) {
  const initialSettingsReturn = useRef(settingsReturn)
  const [views, setViews] = useState<DataWorkspaceNamedView[]>([])
  const [activeViewId, setActiveViewId] = useState('')
  const [readyCategory, setReadyCategory] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [syncError, setSyncError] = useState<string | null>(null)
  const [savedMessage, setSavedMessage] = useState<string | null>(null)
  const [loadVersion, setLoadVersion] = useState(0)
  const current = useRef({ category, viewState, views, activeViewId, canEdit, onHydrate })
  current.current = { category, viewState, views, activeViewId, canEdit, onHydrate }
  const pending = useRef(false)
  const generation = useRef(0)
  const mounted = useRef(true)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  const endpoint = '/api/data/tables/' + encodeURIComponent(category ?? '') + '/views'
  const activeView = views.find((item) => item.id === activeViewId) ?? null
  const loading = readyCategory !== category
  const hasChanges = !loading && !!activeView && !dataWorkspaceViewStatesEqual(activeView.state, viewState)
  const applyView = useCallback((view: DataWorkspaceNamedView) => {
    setSavedMessage(null)
    setActiveViewId(view.id); current.current.onHydrate({ ...view, state: cloneDataWorkspaceViewState(view.state) })
  }, [])
  const reload = useCallback(() => setLoadVersion((value) => value + 1), [])

  useEffect(() => {
    if (!category) return
    const controller = new AbortController(), token = ++generation.current
    setReadyCategory(null); setSyncError(null); setViews([]); setActiveViewId('')
    const restore = initialSettingsReturn.current?.category === category ? initialSettingsReturn.current.view : undefined
    current.current.onHydrate(restore ?? fallback())
    void requestJson<{ views: DataWorkspaceNamedView[] }>(endpoint, { signal: controller.signal }).then((response) => {
      if (controller.signal.aborted || token !== generation.current) return
      const items = listOrder(response.views.length ? response.views : [fallback()])
      const selected = (restore && items.find((item) => item.id === restore.id)) || items.find((item) => item.isDefault) || items[0]!
      setViews(items); applyView(restore && selected.id === restore.id ? { ...selected, state: restore.state } : selected); setReadyCategory(category)
      initialSettingsReturn.current = undefined
    }).catch((reason) => {
      if (!controller.signal.aborted) setSyncError(reason instanceof ApiError && reason.status === 401 ? '登录状态已失效，请刷新后重试。' : '公共视图加载失败，请重新加载。')
    })
    return () => controller.abort()
  }, [category, endpoint, loadVersion, applyView])

  // Refresh saved configurations for other viewers, but never replace a local unsaved adjustment.
  useEffect(() => {
    if (!category || readyCategory !== category) return
    let alive = true, refreshing = false
    const refresh = async () => {
      const before = current.current, active = before.views.find((item) => item.id === before.activeViewId)
      if (pending.current || refreshing || !active || !dataWorkspaceViewStatesEqual(active.state, before.viewState)) return
      refreshing = true
      try {
        const response = await requestJson<{ views: DataWorkspaceNamedView[] }>(endpoint)
        const now = current.current, selected = now.views.find((item) => item.id === now.activeViewId)
        if (!alive || pending.current || now.category !== category || now.activeViewId !== before.activeViewId || now.views !== before.views || !selected || !dataWorkspaceViewStatesEqual(selected.state, now.viewState)) return
        const items = listOrder(response.views.length ? response.views : [fallback()])
        if (JSON.stringify(items) === JSON.stringify(now.views)) return
        setViews(items); applyView(items.find((item) => item.id === now.activeViewId) ?? items.find((item) => item.isDefault) ?? items[0]!)
      } catch { if (alive) setSyncError('公共视图同步失败，当前显示保留，请重新加载。') }
      finally { refreshing = false }
    }
    const timer = setInterval(() => { if (document.visibilityState === 'visible') void refresh() }, 30_000)
    const focus = () => { void refresh() }
    window.addEventListener('focus', focus)
    return () => { alive = false; clearInterval(timer); window.removeEventListener('focus', focus) }
  }, [category, readyCategory, endpoint, applyView])

  const mutate = async (run: () => Promise<void>) => {
    if (pending.current || !canEdit || loading || !category) return false
    if (views.some((view) => view.revision !== 0 && (!Number.isInteger(view.revision) || (view.revision ?? 0) < 1))) { setSyncError(versionError); return false }
    pending.current = true; setBusy(true); setSyncError(null); setSavedMessage(null)
    const token = generation.current
    try { await run(); return true }
    catch (reason) { if (mounted.current && token === generation.current) setSyncError(viewError(reason)); return false }
    finally { pending.current = false; if (mounted.current) setBusy(false) }
  }
  const create = (name: string, state: DataWorkspaceViewState, kind: DataWorkspaceViewKind) => {
    const label = name.trim()
    if (!label || label.length > 40) { setSyncError('请输入 1–40 字的视图名称。'); return Promise.resolve(false) }
    if (views.some((view) => view.revision !== 0 && view.name.toLocaleLowerCase() === label.toLocaleLowerCase())) { setSyncError('视图名称已存在，请换一个名称。'); return Promise.resolve(false) }
    if (views.filter((view) => view.revision !== 0).length >= DATA_WORKSPACE_VIEWS_MAX) { setSyncError('公共视图最多 40 个，请先删除不再使用的视图。'); return Promise.resolve(false) }
    const draft = createDataWorkspaceView(label, state, kind), token = generation.current
    return mutate(async () => {
      const result = await requestJsonWithIdempotency<{ view: DataWorkspaceNamedView }>(endpoint, {
        method: 'POST', headers: { 'content-type': 'application/json', 'Idempotency-Key': 'data-public-view-' + draft.id }, body: JSON.stringify(draft),
      })
      if (!Number.isInteger(result.view.revision) || (result.view.revision ?? 0) < 1) throw new Error(versionError)
      if (!mounted.current || token !== generation.current) return
      setViews((items) => [...items.filter((item) => item.revision !== 0), result.view]); applyView(result.view)
    })
  }
  const update = (viewId: string, changes: { name?: string; state?: DataWorkspaceViewState; kind?: DataWorkspaceViewKind; isDefault?: true }) => {
    const view = views.find((item) => item.id === viewId), token = generation.current
    if (!view || !Number.isInteger(view.revision) || (view.revision ?? 0) < 1) { setSyncError(versionError); return Promise.resolve(false) }
    if (changes.name && views.some((item) => item.id !== viewId && item.name.toLocaleLowerCase() === changes.name!.toLocaleLowerCase())) { setSyncError('视图名称已存在，请换一个名称。'); return Promise.resolve(false) }
    return mutate(async () => {
      const response = await requestJson<{ view: DataWorkspaceNamedView; views: DataWorkspaceNamedView[] }>(endpoint + '/' + encodeURIComponent(viewId), {
        method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...changes, revision: view.revision }),
      })
      if (!mounted.current || token !== generation.current) return
      setViews(listOrder(response.views))
    })
  }
  const saveView = async () => {
    const token = generation.current, selectedId = activeView?.id
    setSavedMessage(null)
    const ok = activeView?.revision === 0
      ? await create(activeView.name, viewState, activeView.kind)
      : activeView ? await update(activeView.id, { state: cloneDataWorkspaceViewState(viewState) }) : false
    if (ok && mounted.current && token === generation.current && (activeView?.revision === 0 || current.current.activeViewId === selectedId)) setSavedMessage('视图已保存')
    return ok
  }
  const duplicateView = (id: string) => {
    const source = views.find((item) => item.id === id)
    return source ? create(uniqueDataWorkspaceViewName(views.map((item) => item.name), source.name.slice(0, 32) + ' 的副本'), source.state, source.kind) : Promise.resolve(false)
  }
  const renameView = (id: string, name: string) => {
    const label = name.trim()
    if (!label) { setSyncError('请输入视图名称。'); return Promise.resolve(false) }
    return update(id, { name: label })
  }
  const deleteView = (id: string) => {
    const view = views.find((item) => item.id === id), token = generation.current
    if (!view || views.length <= 1) return Promise.resolve(false)
    if (!Number.isInteger(view.revision) || !view.revision) { setSyncError(versionError); return Promise.resolve(false) }
    return mutate(async () => {
      const response = await requestJson<{ views: DataWorkspaceNamedView[] }>(endpoint + '/' + encodeURIComponent(id), {
        method: 'DELETE', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ revision: view.revision }),
      })
      if (!mounted.current || token !== generation.current) return
      const items = listOrder(response.views); setViews(items)
      if (current.current.activeViewId === id) applyView(items.find((item) => item.isDefault) ?? items[0]!)
    })
  }
  const reorderViews = (fromId: string, toId: string) => {
    if (fromId === toId) return Promise.resolve(false)
    const ordered = [...views], from = ordered.findIndex((item) => item.id === fromId), to = ordered.findIndex((item) => item.id === toId)
    if (from < 0 || to < 0) return Promise.resolve(false)
    if (views.some((item) => !Number.isInteger(item.revision) || !item.revision)) { setSyncError(versionError); return Promise.resolve(false) }
    ordered.splice(to, 0, ...ordered.splice(from, 1))
    const token = generation.current
    return mutate(async () => {
      const response = await requestJson<{ views: DataWorkspaceNamedView[] }>(endpoint + '/order', {
        method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ views: ordered.map((item) => ({ id: item.id, revision: item.revision })) }),
      })
      if (mounted.current && token === generation.current) setViews(listOrder(response.views))
    })
  }
  return {
    views, activeViewId, activeView, syncError, savedMessage, busy, loading, hasChanges, reload, applyView,
    addView: (name: string, kind: DataWorkspaceViewKind = 'table') => create(name, viewState, kind),
    renameView, duplicateView, deleteView, saveView, reorderViews,
    restoreView: () => { if (activeView) applyView(activeView) },
    setDefaultView: (id: string) => update(id, { isDefault: true }),
    setViewKind: (id: string, kind: DataWorkspaceViewKind) => update(id, { kind }),
  }
}
