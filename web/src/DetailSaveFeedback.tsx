import { AlertTriangle, Check, CircleDot, LoaderCircle } from 'lucide-react'
import type { DetailSaveOutcome } from './useDetailSaveFeedback'

export function DetailSaveFeedback({ dirty, saving, outcome, autoSave = false }: {
  dirty: boolean
  saving: boolean
  outcome: DetailSaveOutcome
  autoSave?: boolean
}) {
  const failed = !saving && outcome === 'failed'
  const Icon = saving ? LoaderCircle : failed ? AlertTriangle : dirty ? CircleDot : outcome === 'saved' ? Check : CircleDot
  const label = saving ? '保存中…'
    : failed ? dirty ? '保存未完成，请重试' : '保存后状态待确认，请刷新核对'
      : dirty ? `有未保存修改${autoSave ? ' · 自动保存已开启' : ''}`
        : outcome === 'saved' ? '已保存到系统' : '无未保存修改'
  const help = failed ? '错误详情见操作通知；重试时仍使用原保存按钮。'
    : outcome === 'saved' && !dirty ? '已写入系统；飞书同步另行处理，此提示不代表飞书已同步。'
      : dirty ? '保存完成前请保留当前页面。' : undefined
  return <span role="status" aria-label="保存状态" aria-live="polite" aria-atomic="true" title={help}
    className={`inline-flex items-center gap-1.5 text-xs ${failed ? 'text-danger' : dirty ? 'text-warning' : saving || outcome === 'saved' ? 'text-brand' : 'text-muted'}`}>
    <Icon aria-hidden="true" size={14} className={saving ? 'shrink-0 animate-spin motion-reduce:animate-none' : 'shrink-0'} />
    {label}
  </span>
}
