import { requestJson } from './apiClient'

export type WorkspaceSelectionProgress = { loaded: number; total: number }

export async function loadWorkspaceSelection(idsUrl: string, signal: AbortSignal, onProgress: (progress: WorkspaceSelectionProgress) => void) {
  const ids = new Set<string>()
  let afterId: string | null = null
  do {
    const url = new URL(idsUrl, window.location.origin)
    url.searchParams.set('idsPageSize', '1000')
    if (afterId) url.searchParams.set('afterId', afterId)
    const payload = await requestJson<{ ids?: unknown; total?: number; nextAfterId?: string | null }>(url, { signal })
    if (!Array.isArray(payload.ids) || typeof payload.total !== 'number') throw new Error('全选结果不完整，请刷新后重试。')
    for (const id of payload.ids) {
      if (typeof id !== 'string' || !id.trim()) throw new Error('全选结果不完整，请刷新后重试。')
      ids.add(id)
    }
    afterId = typeof payload.nextAfterId === 'string' && payload.nextAfterId ? payload.nextAfterId : null
    onProgress({ loaded: ids.size, total: payload.total })
  } while (afterId)
  return ids
}
