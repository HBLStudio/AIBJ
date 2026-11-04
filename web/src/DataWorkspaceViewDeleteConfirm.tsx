import { ConfirmDialog } from './ConfirmDialog'
import type { DataWorkspaceNamedView } from './dataWorkspaceViewStore'

export function DataWorkspaceViewDeleteConfirm({ view, busy, error, onCancel, onConfirm }: {
  view: DataWorkspaceNamedView
  busy: boolean
  error: string | null
  onCancel: () => void
  onConfirm: () => void
}) {
  return <ConfirmDialog
    title="删除公共视图"
    message={`确认删除「${view.name}」？所有有权限查看此表的人都将无法再使用该视图。仅删除视图配置，供应商和采购员等业务数据不受影响。`}
    error={error}
    confirmLabel="删除视图"
    variant="danger"
    busy={busy}
    onCancel={onCancel}
    onConfirm={onConfirm}
  />
}
