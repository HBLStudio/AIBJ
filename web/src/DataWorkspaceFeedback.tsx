import { RotateCcw } from 'lucide-react'

export function DataWorkspaceFeedback({ saveError, syncError, canEdit, viewHasChanges, viewBusy, setSaveError, saveView, reloadViews }: {
  saveError: string | null; syncError: string | null; canEdit: boolean; viewHasChanges: boolean; viewBusy: boolean
  setSaveError: (value: null) => void; saveView: () => Promise<boolean>; reloadViews: () => void
}) {
  return <>
        {saveError && (
          <div role="alert" className="mb-2 flex shrink-0 items-center justify-between gap-3 rounded-md border border-[#f4c8be] bg-danger-surface px-3 py-2 text-sm text-danger">
            <span>{saveError}</span>
            <button type="button" onClick={() => setSaveError(null)} className="text-[#1f5f46]">关闭</button>
          </div>
        )}
        {syncError && (
          <div role="status" className="mb-2 flex shrink-0 items-center justify-between gap-3 rounded-md border border-[#dce5e6] bg-[#f7faf9] px-3 py-2 text-sm text-[#52645c]">
            <span>{syncError}</span>
            <div className="flex shrink-0 items-center gap-3">
              {canEdit && viewHasChanges && <button type="button" disabled={viewBusy} onClick={() => void saveView()} className="inline-flex items-center gap-1 text-[#1f5f46]"><RotateCcw size={14} />重试保存视图</button>}
              <button type="button" disabled={viewBusy} onClick={reloadViews} title="重新加载公共配置，放弃当前临时调整" className="inline-flex items-center gap-1 text-[#1f5f46]"><RotateCcw size={14} />重新加载视图</button>
            </div>
          </div>
        )}
  </>
}
