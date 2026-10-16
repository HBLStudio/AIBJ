import { ConfirmDialog } from './ConfirmDialog'
import type { DataWorkspaceRow } from './dataWorkspaceRecords'

export function DataWorkspaceDeleteConfirm({ record, idField, busy, onConfirm, onCancel }: {
  record: DataWorkspaceRow
  idField: string
  busy: boolean
  onConfirm: () => void
  onCancel: () => void
}) {
  return <ConfirmDialog
    title="删除参考记录"
    message={`将软删除「${record.values?.[idField] || record.businessId || '未命名记录'}」。报价里已选用的历史快照不会改。飞书侧会异步删除对应记录。`}
    confirmLabel="删除"
    variant="danger"
    busy={busy}
    onConfirm={onConfirm}
    onCancel={onCancel}
  />
}
