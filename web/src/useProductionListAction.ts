import { useId, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { requestJson } from './apiClient'
import { readableProductionOrderError } from './productionOrderErrors'
import { assertProductionListAction, productionFollowerValue, validateProductionListAction, type ProductionListActionInput } from './productionListAction'
import type { ProductionDetail, ProductionListRecord } from './productionWorkspaceTypes'

export function useProductionListAction(record: ProductionListRecord, action: string, mobile: boolean, onDone: () => Promise<unknown>, onSaved: () => Promise<unknown>) {
  const url = '/api/production-workspace/' + encodeURIComponent(record.id)
  const invocationId = useId()
  // Each opening must initialize the form from a new read, never an old cache.
  const query = useQuery({ queryKey: ['production-list-action', record.id, invocationId], queryFn: () => requestJson<ProductionDetail>(url), staleTime: 0, gcTime: 0, retry: false, refetchOnWindowFocus: false })
  const [files, setFiles] = useState<File[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState<ProductionListActionInput | null>(null)
  const lock = useRef(false)
  const savedFollower = useRef('')
  const savedAttachments = useRef(false)
  const readLatest = async () => {
    const result = await query.refetch()
    if (result.error || !result.data) throw result.error ?? new Error('读取生产单失败，请重试。')
    assertProductionListAction(result.data, action, record.status)
    return result.data
  }
  const prepare = async (input: ProductionListActionInput, follower: { followerSku: string; followerRequirements: string }) => {
    if (lock.current) return
    lock.current = true; setBusy(true); setError(null)
    try {
      const latest = await readLatest()
      const message = validateProductionListAction(latest, input, follower, files, mobile)
      if (message) throw new Error(message)
      setPending(input)
    } catch (cause) { setError(readableProductionOrderError(cause, '校验失败，请重试。')) }
    finally { lock.current = false; setBusy(false) }
  }
  const submit = async (follower: { followerSku: string; followerRequirements: string }) => {
    if (!pending || lock.current) return
    lock.current = true; setBusy(true); setError(null)
    let saved = false
    try {
      const latest = await readLatest()
      const message = validateProductionListAction(latest, pending, follower, files, mobile)
      if (message) throw new Error(message)
      const followerJson = JSON.stringify(follower)
      const fieldChanged = action === 'confirm_supplier' && (productionFollowerValue(latest, 'followerSku') !== follower.followerSku || productionFollowerValue(latest, 'followerRequirements') !== follower.followerRequirements)
      if (fieldChanged || files.length) {
        const body = new FormData()
        body.append('payload', fieldChanged ? followerJson : '{}')
        const slot = action === 'submit_cad' ? 'cadImages' : action === 'submit_mold_photos' ? 'moldImages' : 'sampleImages'
        for (const file of files) body.append(slot, file)
        await requestJson(url, { method: 'PATCH', body })
        // The save and workflow action are separate commits. Never replay saved files.
        saved = true
        savedFollower.current = fieldChanged ? followerJson : savedFollower.current
        if (files.length) savedAttachments.current = true
        setFiles([])
      }
      await requestJson(url + '/actions', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(mobile ? { 'x-aibj-mobile-production': '1' } : {}) }, body: JSON.stringify(pending) })
    } catch (cause) {
      setError((saved || savedAttachments.current || savedFollower.current ? '资料已保存，流程尚未确认成功；可重试办理。' : '') + readableProductionOrderError(cause, '操作失败，请稍后重试。'))
      setPending(null)
      // Refresh the list even if the workflow action failed after saving fields.
      if (saved) void Promise.allSettled([query.refetch(), onSaved()])
      lock.current = false; setBusy(false)
      return
    }
    // Once POST succeeded, a list refresh failure must never invite resubmission.
    await onDone()
  }
  return { query, files, setFiles, busy, error, pending, setPending, prepare, submit }
}
