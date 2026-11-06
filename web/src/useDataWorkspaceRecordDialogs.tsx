import { useEffect, useRef, useState } from 'react'
import { requestJson } from './apiClient'
import { DataWorkspaceDeleteConfirm } from './DataWorkspaceDeleteConfirm'
import { DataWorkspaceCreateDialog } from './DataWorkspaceCreateDialog'
import type { DataWorkspaceCreatePayload, DataWorkspaceCreateResult } from './dataWorkspaceCreate'
import type { DataWorkspaceRow } from './dataWorkspaceRecords'
import { readableApiError } from './errorMessages'
import type { ReferenceTableFilterField } from './ReferenceTableFilters'

function DeleteRecordDialog({ category, record, idField, onDeleted, onClose }: {
  category: string; record: DataWorkspaceRow; idField: string; onDeleted: () => void; onClose: () => void
}) {
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  const [error, setError] = useState<string | null>(null)
  const remove = async () => {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    setError(null)
    try {
      await requestJson(`/api/data/tables/${encodeURIComponent(category)}/records/${record.id}`, { method: 'DELETE' })
      onDeleted()
    } catch (reason) {
      setError(readableApiError(reason, '删除失败，请稍后重试。'))
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }
  return <DataWorkspaceDeleteConfirm
    record={record}
    idField={idField}
    busy={busy}
    error={error}
    onConfirm={() => void remove()}
    onCancel={() => { if (!busyRef.current) onClose() }}
  />
}

type RecordDialog = { category: string; type: 'create' } | { category: string; type: 'delete'; record: DataWorkspaceRow }

export function useDataWorkspaceRecordDialogs({ category, canEdit, columns, idField, filterFields, createRecord, afterCreate, afterDelete }: {
  category: string | null
  canEdit: boolean
  columns: string[]
  idField: string
  filterFields: ReferenceTableFilterField[]
  createRecord: (values: Record<string, string>, images: Record<string, File[]>, createdRecord?: DataWorkspaceRow) => Promise<DataWorkspaceCreateResult>
  afterCreate: () => void
  afterDelete: () => void
}) {
  const [dialog, setDialog] = useState<RecordDialog | null>(null)
  const deleteTriggerRef = useRef<HTMLElement | null>(null)
  const active = dialog?.category === category && canEdit ? dialog : null
  const activeRef = useRef(active)
  activeRef.current = active
  useEffect(() => { setDialog(null) }, [category])
  const close = () => {
    if (activeRef.current !== active) return
    setDialog(null)
    if (active?.type === 'delete') {
      const trigger = deleteTriggerRef.current
      window.requestAnimationFrame(() => {
        if (!activeRef.current && trigger?.isConnected && !trigger.matches(':disabled')) trigger.focus({ preventScroll: true })
      })
    }
  }
  const create = async ({ values, images, createdRecord }: DataWorkspaceCreatePayload) => {
    const result = await createRecord(values, images, createdRecord)
    if (activeRef.current === active) afterCreate()
    return result
  }
  return {
    openCreate: () => { if (category && canEdit) setDialog({ type: 'create', category }) },
    openDelete: (record: DataWorkspaceRow) => {
      if (!category || !canEdit) return
      deleteTriggerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
      setDialog({ type: 'delete', category, record })
    },
    dialogs: active?.type === 'create'
      ? <DataWorkspaceCreateDialog key={active.category} category={active.category} columns={columns} idField={idField} filterFields={filterFields} onClose={close} onCreate={create} />
      : active?.type === 'delete'
        ? <DeleteRecordDialog key={`${active.category}-${active.record.id}`} category={active.category} record={active.record} idField={idField} onClose={close}
          onDeleted={() => { if (activeRef.current === active) { setDialog(null); afterDelete() } }} />
        : null,
  }
}
