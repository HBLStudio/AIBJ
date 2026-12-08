import { useEffect, useState } from 'react'
import { requestJson } from './apiClient'
import { CONTRACT_LIST_ENDPOINT, contractListErrorMessage, isContractListAccessDenied, requestContractList } from './contractListRequest'
import { readableApiError } from './errorMessages'
import { activeWorkspaceSearchScope, workspaceListSearchParams } from './workspaceListModel'

type MobileRecordKey = { businessId?: string | null; feishuRecordId?: string | null; localId?: string | null; id?: string | null }
const recordKey = (record: MobileRecordKey) => record.businessId || record.feishuRecordId || record.localId || record.id || ''

export function useMobileWorkspaceListData<T extends MobileRecordKey>({
  endpoint, title, quotation, page, query, searchScope = 'all', status, scope, reloadKey,
}: { endpoint: string; title: string; quotation: boolean; page: number; query: string; searchScope?: string; status: string; scope: string; reloadKey: number }) {
  const appliedScope = activeWorkspaceSearchScope(query, searchScope)
  const searchKey = JSON.stringify([endpoint, scope, query.trim(), appliedScope, status])
  const [data, setData] = useState<{ key: string; records: T[]; total: number } | null>(null)
  const [testTotal, setTestTotal] = useState<number | undefined>()
  const [pending, setPending] = useState(true)
  const [failure, setFailure] = useState<{ key: string; message: string } | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    setPending(true)
    setFailure(null)
    const params = workspaceListSearchParams({ page, pageSize: 20, query, searchScope: appliedScope, status, scope })
    const url = `${endpoint}?${params}`
    const contract = endpoint === CONTRACT_LIST_ENDPOINT
    const pendingRequest = contract
      ? requestContractList<Record<string, unknown>>(url, controller.signal)
      : requestJson<Record<string, unknown>>(url, { signal: controller.signal })
    void pendingRequest
      .then(payload => {
        if (controller.signal.aborted) return
        const raw = quotation ? payload.quotes : payload.records
        const records = Array.isArray(raw) ? raw as T[] : []
        const total = typeof payload.total === 'number' ? payload.total : records.length
        setData(current => ({
          key: searchKey, total,
          records: page === 1 || current?.key !== searchKey ? records : [
            ...current.records, ...records.filter(item => !current.records.some(existing => recordKey(existing) === recordKey(item))),
          ],
        }))
        setTestTotal(typeof payload.testTotal === 'number' ? payload.testTotal : undefined)
      })
      .catch(cause => {
        if (controller.signal.aborted) return
        if (contract && isContractListAccessDenied(cause)) {
          setData(null)
          setTestTotal(undefined)
        }
        const formatError = contract ? contractListErrorMessage : readableApiError
        setFailure({ key: searchKey, message: formatError(cause, `${title}加载失败，请稍后重试。`) })
      })
      .finally(() => { if (!controller.signal.aborted) setPending(false) })
    return () => { controller.abort() }
  }, [appliedScope, endpoint, page, query, quotation, reloadKey, scope, searchKey, status, title])
  const current = data?.key === searchKey ? data : null
  const error = failure?.key === searchKey ? failure.message : null
  return { records: current?.records ?? [], total: current?.total ?? 0, testTotal, error, loading: pending || (!current && !error) }
}
