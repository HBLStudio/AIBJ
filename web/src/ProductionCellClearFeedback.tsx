import type { useProductionCellClear } from './useProductionCellClear'

export function ProductionCellClearFeedback({ state }: { state: ReturnType<typeof useProductionCellClear> }) {
  if (!state.report) return null
  return <div className="mt-2 rounded-control border border-warning-border bg-warning-surface p-3 text-xs text-text" aria-label="清空处理结果">
    <div className="flex items-center justify-between gap-2"><span>本次清空：写入草稿 {state.report.staged} 个 · 跳过 {state.report.issues.length} 个 · 已为空 {state.report.unchanged} 个</span><button type="button" onClick={state.clearReport} className="shrink-0 underline" aria-label="关闭清空明细">关闭</button></div>
    <details className="mt-2"><summary className="cursor-pointer text-warning">查看清空跳过明细（{state.report.issues.length}）</summary><div className="mt-2 max-h-64 overflow-auto rounded-control border border-border"><table className="w-full text-left text-xs leading-5">
      <thead className="sticky top-0 bg-surface-muted text-muted"><tr><th className="p-2">目标记录 / 字段</th><th className="p-2">跳过原因</th></tr></thead>
      <tbody>{state.report.issues.map((issue, index) => <tr key={index} className="border-t border-border"><td className="p-2 align-top">第 {issue.row} 行 · {issue.recordLabel}<br />{issue.fieldLabel}</td><td className="p-2 align-top text-warning">{issue.reason}</td></tr>)}</tbody>
    </table></div></details>
  </div>
}
