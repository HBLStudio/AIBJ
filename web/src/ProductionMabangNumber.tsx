import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { requestJson } from './apiClient'
import { readableApiError } from './errorMessages'
import { productionPayloadText, type ProductionDetail } from './productionWorkspaceTypes'

export function ProductionMabangNumber({ detail, busy }: { detail: ProductionDetail; busy: boolean }) {
  const payload = detail.payload && typeof detail.payload === 'object' ? detail.payload as Record<string, unknown> : {}
  const current = Object.hasOwn(payload, 'mabangOrder') ? productionPayloadText(payload, 'mabangOrder') : detail.mabangOrder ?? productionPayloadText(payload.fields, '马帮订单')
  const [draft, setDraft] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const queryClient = useQueryClient()
  const save = useMutation({
    mutationFn: (mabangOrder: string) => requestJson(`/api/production-workspace/${encodeURIComponent(detail.id)}`, {
      method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mabangOrder }),
    }),
  })
  const value = draft ?? current
  const dirty = value.trim() !== current
  const submit = async () => {
    if (!dirty || busy || save.isPending) return
    setError('')
    try {
      const next = value.trim()
      await save.mutateAsync(next)
      queryClient.setQueriesData<ProductionDetail>({ queryKey: ['production-order-detail'], predicate: (query) => (query.state.data as ProductionDetail | undefined)?.id === detail.id }, (existing) => existing ? {
        ...existing, mabangOrder: next, payload: { ...payload, mabangOrder: next },
      } : existing)
      setDraft(null)
      setSaved(true)
      void queryClient.invalidateQueries({ queryKey: ['production-order-detail'] })
    } catch (cause) { setError(readableApiError(cause, '马帮单号保存失败，请重试。')) }
  }
  return <div className="min-w-0 text-sm text-text">
    <label className="block">马帮单号{detail.canEditMabangOrder ? <input aria-label="马帮单号" maxLength={200} value={value} disabled={busy || save.isPending} onChange={(event) => { setDraft(event.target.value); setError(''); setSaved(false) }} className="mt-1 h-11 w-full rounded-lg border border-brand-surface-hover bg-white px-3 text-ink outline-none focus:border-brand" />
      : <div className="mt-1 flex min-h-11 items-center rounded-lg border border-border bg-surface-muted px-3 text-ink">{current || '—'}</div>}</label>
    {detail.canEditMabangOrder && dirty && <button type="button" disabled={busy || save.isPending} onClick={() => { void submit() }} className="mt-2 rounded-control border border-brand-surface-hover px-3 py-1.5 text-brand disabled:opacity-50">{save.isPending ? '保存中…' : error ? '重试保存单号' : '保存单号'}</button>}
    {error && <p role="alert" className="mt-1 text-danger">{error}</p>}
    {saved && <p role="status" className="mt-1 text-brand">马帮单号已保存</p>}
  </div>
}
