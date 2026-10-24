import { useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { ApiError, requestJson } from './apiClient'
import { compressImageForUpload } from './compressImageForUpload'
import { buildDataWorkspaceImageForm, type DataWorkspaceImagePlanOk } from './dataWorkspaceImages'
import { type DataWorkspaceRow } from './dataWorkspaceRecords'
import { readableApiError } from './errorMessages'
import { createRecordSaveTracker, type RecordSaveState } from './recordSaveTracker'
import { EXCHANGE_RATE_CATEGORY } from '../../shared/exchange-rate-workspace'

type ListLike = {
  category: string
  records: DataWorkspaceRow[]
  total: number
}

type TableLike = { category: string; total: number; pending: number }

export function useDataWorkspaceCellSave<TList extends ListLike, TTable extends TableLike>({
  category,
  setList,
  setTables,
  reload,
}: {
  category: string | null
  setList: Dispatch<SetStateAction<TList | null>>
  setTables: Dispatch<SetStateAction<TTable[]>>
  reload: () => void
}) {
  const [saveError, setSaveError] = useState<string | null>(null)
  const [saveState, setSaveState] = useState<RecordSaveState>({ recordIds: new Set(), bulkCount: 0 })
  const tracker = useRef<ReturnType<typeof createRecordSaveTracker> | null>(null)
  if (!tracker.current) tracker.current = createRecordSaveTracker(setSaveState)
  const listRef = useRef<TList | null>(null)

  const startSaving = (ids: string[], bulk = false) => {
    try {
      return tracker.current!.begin(ids, bulk)
    } catch (reason) {
      setSaveError('记录正在保存，请稍后重试。')
      throw reason
    }
  }

  const bindList = (list: TList | null) => {
    listRef.current = list
  }

  const patchRecord = (record: DataWorkspaceRow) => {
    setList((current) => {
      if (!current || current.category !== category) return current
      return { ...current, records: current.records.map((item) => item.id === record.id ? record : item) } as TList
    })
  }

  const prependRecord = (record: DataWorkspaceRow) => {
    setList((currentList) => {
      if (!currentList || currentList.category !== category) return currentList
      return {
        ...currentList,
        records: [record, ...currentList.records.filter((item) => item.id !== record.id)],
        total: currentList.total + 1,
      } as TList
    })
    setTables((currentTables) => currentTables.map((item) => (
      item.category === category ? { ...item, total: item.total + 1, pending: item.pending + 1 } : item
    )) as TTable[])
  }

  const createRecord = async (values: Record<string, string>, imagesByColumn: Record<string, File[]>) => {
    if (!category) throw new Error('reference_save_failed')
    const fields = Object.fromEntries(Object.entries(values).filter(([, value]) => value.trim()))
    setSaveError(null)
    const payload = await requestJson<{ record: DataWorkspaceRow }>(
      `/api/data/tables/${encodeURIComponent(category)}/records`,
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ fields }) },
    )
    if (category === EXCHANGE_RATE_CATEGORY) reload()
    else prependRecord(payload.record)
    let record = payload.record
    try {
      for (const [column, files] of Object.entries(imagesByColumn)) {
        if (!files.length) continue
        const compressed = await Promise.all(files.map((file) => compressImageForUpload(file)))
        const imagePayload = await requestJson<{ record: DataWorkspaceRow }>(
          `/api/data/tables/${encodeURIComponent(category)}/records/${record.id}/images`,
          {
            method: 'PUT',
            body: buildDataWorkspaceImageForm(
              column,
              record.sourceVersion,
              [],
              compressed,
              compressed.map((_, index) => index),
            ),
          },
        )
        record = imagePayload.record
        patchRecord(record)
      }
    } catch (reason) {
      setSaveError(readableApiError(reason, '记录已保存，但图片未上传成功，请在表格中重试。'))
    }
    return record
  }

  const saveCell = async (record: DataWorkspaceRow, column: string, value: string): Promise<DataWorkspaceRow | null> => {
    if (!category) return null
    const latest = listRef.current?.records.find((item) => item.id === record.id) ?? record
    if ((latest.values[column] ?? '') === value) return latest
    const finishSaving = startSaving([latest.id])
    const previous = latest
    patchRecord({ ...latest, values: { ...latest.values, [column]: value }, syncStatus: 'pending' })
    setSaveError(null)
    try {
      const payload = await requestJson<{ record: DataWorkspaceRow }>(
        `/api/data/tables/${encodeURIComponent(category)}/records/${latest.id}`,
        {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ fields: { [column]: value }, sourceVersion: latest.sourceVersion }),
        },
      )
      patchRecord(payload.record)
      if (previous.syncStatus !== 'pending') {
        setTables((current) => current.map((item) => (
          item.category === category ? { ...item, pending: item.pending + 1 } : item
        )) as TTable[])
      }
      return payload.record
    } catch (reason) {
      patchRecord(previous)
      setSaveError(readableApiError(reason, '保存失败，请检查后重试。'))
      if (reason instanceof ApiError && reason.code === 'reference_version_conflict') reload()
      throw reason
    } finally {
      finishSaving()
    }
  }

  const saveFill = async (records: DataWorkspaceRow[], column: string, value: string) => {
    if (!category || !records.length) return
    const finishSaving = startSaving(records.map((record) => record.id), true)
    const previousById = new Map(records.map((item) => [item.id, item]))
    const targetIds = new Set(records.map((item) => item.id))
    setList((current) => {
      if (!current) return current
      return {
        ...current,
        records: current.records.map((item) => (
          targetIds.has(item.id)
            ? { ...item, values: { ...item.values, [column]: value }, syncStatus: 'pending' }
            : item
        )),
      } as TList
    })
    setSaveError(null)
    try {
      const payload = await requestJson<{ records: DataWorkspaceRow[]; failed?: Array<{ id: string; error: string }> }>(
        `/api/data/tables/${encodeURIComponent(category)}/records/batch`,
        {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            column,
            value,
            items: records.map((item) => ({ id: item.id, sourceVersion: item.sourceVersion })),
          }),
        },
      )
      for (const record of payload.records) patchRecord(record)
      for (const failed of payload.failed ?? []) {
        const previous = previousById.get(failed.id)
        if (previous) patchRecord(previous)
      }
      const newlyPending = payload.records.filter((item) => previousById.get(item.id)?.syncStatus !== 'pending').length
      if (newlyPending) {
        setTables((current) => current.map((item) => (
          item.category === category ? { ...item, pending: item.pending + newlyPending } : item
        )) as TTable[])
      }
      if (payload.failed?.length) {
        setSaveError(`已更新 ${payload.records.length} 条，${payload.failed.length} 条未保存，请刷新后重试。`)
        if (payload.failed.some((item) => item.error === 'reference_version_conflict')) reload()
      }
    } catch (reason) {
      for (const record of records) {
        const previous = previousById.get(record.id)
        if (previous) patchRecord(previous)
      }
      setSaveError(readableApiError(reason, '保存失败，请检查后重试。'))
      if (reason instanceof ApiError && reason.code === 'reference_version_conflict') reload()
      throw reason
    } finally {
      finishSaving()
    }
  }

  const savePaste = async (updates: Array<{ id: string; fields: Record<string, string> }>) => {
    if (!category || !updates.length) return { ok: true, notice: null }
    const currentRecords = listRef.current?.records ?? []
    const previousById = new Map<string, DataWorkspaceRow>()
    const items: Array<{ id: string; sourceVersion: number; fields: Record<string, string> }> = []
    for (const update of updates) {
      const record = currentRecords.find((item) => item.id === update.id)
      if (!record) continue
      previousById.set(record.id, record)
      items.push({ id: record.id, sourceVersion: record.sourceVersion, fields: update.fields })
    }
    if (!items.length) return { ok: false, notice: null }
    const finishSaving = startSaving(items.map((item) => item.id), true)
    const targetIds = new Set(items.map((item) => item.id))
    setList((current) => {
      if (!current) return current
      return {
        ...current,
        records: current.records.map((item) => {
          if (!targetIds.has(item.id)) return item
          const update = items.find((entry) => entry.id === item.id)
          if (!update) return item
          return { ...item, values: { ...item.values, ...update.fields }, syncStatus: 'pending' }
        }),
      } as TList
    })
    setSaveError(null)
    try {
      const payload = await requestJson<{ records: DataWorkspaceRow[]; failed?: Array<{ id: string; error: string }> }>(
        `/api/data/tables/${encodeURIComponent(category)}/records/paste`,
        {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ items }),
        },
      )
      for (const record of payload.records) patchRecord(record)
      for (const failed of payload.failed ?? []) {
        const previous = previousById.get(failed.id)
        if (previous) patchRecord(previous)
      }
      const newlyPending = payload.records.filter((item) => previousById.get(item.id)?.syncStatus !== 'pending').length
      if (newlyPending) {
        setTables((current) => current.map((item) => (
          item.category === category ? { ...item, pending: item.pending + newlyPending } : item
        )) as TTable[])
      }
      if (payload.failed?.some((item) => item.error === 'reference_version_conflict')) reload()
      const notice = payload.failed?.length
        ? `已更新 ${payload.records.length} 条，${payload.failed.length} 条未保存，请刷新后重试。`
        : null
      return { ok: true, notice }
    } catch (reason) {
      for (const previous of previousById.values()) patchRecord(previous)
      setSaveError(readableApiError(reason, '保存失败，请检查后重试。'))
      if (reason instanceof ApiError && reason.code === 'reference_version_conflict') reload()
      return { ok: false, notice: null }
    } finally {
      finishSaving()
    }
  }

  const saveImages = async (
    record: DataWorkspaceRow,
    column: string,
    plan: DataWorkspaceImagePlanOk,
  ): Promise<DataWorkspaceRow | null> => {
    if (!category) return null
    const finishSaving = startSaving([record.id])
    setSaveError(null)
    try {
      const files = await Promise.all(plan.files.map((file) => compressImageForUpload(file)))
      const payload = await requestJson<{ record: DataWorkspaceRow }>(
        `/api/data/tables/${encodeURIComponent(category)}/records/${record.id}/images`,
        { method: 'PUT', body: buildDataWorkspaceImageForm(column, record.sourceVersion, plan.keepIds, files, plan.insertAt) },
      )
      patchRecord(payload.record)
      if (record.syncStatus !== 'pending') {
        setTables((current) => current.map((item) => (
          item.category === category ? { ...item, pending: item.pending + 1 } : item
        )) as TTable[])
      }
      return payload.record
    } catch (reason) {
      setSaveError(readableApiError(reason, '保存失败，请检查后重试。'))
      if (reason instanceof ApiError && reason.code === 'reference_version_conflict') reload()
      throw reason
    } finally {
      finishSaving()
    }
  }

  return { saveError, savingRecordIds: saveState.recordIds, filling: saveState.bulkCount > 0, bindList, createRecord, setSaveError, saveCell, saveFill, savePaste, saveImages }
}
