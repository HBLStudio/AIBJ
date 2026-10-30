import type { ProductionPasteNormalization } from './productionTableClipboard'

export function ProductionPasteNormalizations({ values }: { values: ProductionPasteNormalization[] }) {
  if (!values.length) return null
  return <div className="space-y-2 text-xs text-muted" aria-label="剪贴板值规范化"><p>以下 {values.length} 格将按现有字段规则处理；显示前 {Math.min(20, values.length)} 格。</p><div className="max-h-48 overflow-auto rounded-control border border-border"><table className="w-full text-left"><thead className="sticky top-0 bg-surface-muted"><tr><th className="p-2">目标位置</th><th className="p-2">剪贴板显示值 → 写入值</th><th className="p-2">原因</th></tr></thead><tbody>{values.slice(0, 20).map((value, index) => <tr key={index} className="border-t border-border"><td className="p-2">第 {value.targetRow} 行 · {value.fieldLabel}</td><td className="whitespace-pre-wrap break-all p-2">{JSON.stringify(value.before)} → {JSON.stringify(value.after)}</td><td className="p-2">{value.reason}</td></tr>)}</tbody></table></div></div>
}
