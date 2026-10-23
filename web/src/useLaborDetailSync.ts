import { useCallback, useState, type Dispatch, type SetStateAction } from 'react'
import { requestJson } from './apiClient'
import { useOperationNotify } from './OperationCenter'
import { numericCastingWeight } from './quote-detail-format'
import type { DetailRow } from './quote-detail-model'

export function useLaborDetailSync(setDraft: Dispatch<SetStateAction<Record<string, string>>>) {
  const [rows, setRows] = useState<DetailRow[] | undefined>()
  const [sourceRecordId, setSourceRecordId] = useState<string | undefined>()
  const notify = useOperationNotify()
  const reset = useCallback(() => { setRows(undefined); setSourceRecordId(undefined) }, [])
  const loadPreview = async (recordId: string, source: string) => {
    const preview = await requestJson<{ castingWeight?: string | null; rows?: DetailRow[] }>(
      `/api/labor-fee-confirmations/${encodeURIComponent(recordId)}/sync-preview`,
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sourceRecordId: source }) },
    )
    const weight = numericCastingWeight(preview.castingWeight)
    if (weight) setDraft((current) => ({ ...current, 倒模重量: weight }))
    setRows(preview.rows ?? [])
    setSourceRecordId(source)
    notify('success', '已载入倒模重量、报价明细和备注，请点击保存')
  }
  return { rows, sourceRecordId, loadPreview, reset }
}
