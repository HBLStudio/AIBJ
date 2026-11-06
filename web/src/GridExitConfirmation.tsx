import { ConfirmDialog } from './ConfirmDialog'
import type { GridExitSummary } from './gridExitSummary'

export function GridExitConfirmation({ summary, retainsTextDraft = false, onContinue, onExit }: {
  summary: GridExitSummary; retainsTextDraft?: boolean; onContinue: () => void; onExit: () => void
}) {
  const retention = retainsTextDraft
    ? '文字草稿在浏览器存储可用时可于当前标签页内保留 24 小时；附件不会保留，下次需重新选择。'
    : '退出后未提交的文字和附件不会保留。'
  return <div className="contents" onKeyDown={(event) => {
    if (event.key !== 'Escape') return
    // Consume Escape before the parent grid's window listener can reopen this dialog.
    event.preventDefault()
    event.stopPropagation()
    if (!event.nativeEvent.isComposing && !event.repeat) onContinue()
  }}><ConfirmDialog title="退出新建" variant="warning" cancelLabel="继续编辑"
    confirmLabel={retainsTextDraft ? '退出' : '放弃并退出'}
    message={`还有 ${summary.rowCount} 行未提交内容，包含 ${summary.attachmentCount} 个附件。${retention}已创建的记录不受影响。`}
    onCancel={onContinue} onConfirm={onExit} /></div>
}
