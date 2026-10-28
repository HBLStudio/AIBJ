import { ConfirmDialog } from './ConfirmDialog'
import type { UnsavedChangesWarning } from './useUnsavedChangesWarning'

export function UnsavedChangesDialog({ warning, details, busy = false }: { warning: UnsavedChangesWarning; details?: string[]; busy?: boolean }) {
  return <ConfirmDialog title="有未保存的修改" message={warning.message} details={details} busy={busy}
    cancelLabel="继续编辑" confirmLabel={warning.kind === 'reload' ? '仍要刷新' : '仍要离开'} variant="danger"
    onCancel={warning.reset} onConfirm={warning.proceed} />
}
