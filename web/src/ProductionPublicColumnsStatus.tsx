import { useEffect } from 'react'
import { useOperationFeedback } from './OperationCenter'
import type { ProductionColumnsSnapshot } from './productionPublicColumns'

export function ProductionPublicColumnsStatus({ preference, onRetry }: { preference: ProductionColumnsSnapshot; onRetry: () => Promise<void> }) {
  const feedback = useOperationFeedback()
  useEffect(() => {
    if (preference.status !== 'error') return
    return feedback({ tone: 'failure', title: '字段配置同步失败', detail: preference.error, action: { label: '重试字段配置保存', onClick: () => void onRetry() } })
  }, [feedback, preference.status, preference.error, onRetry])
  if (preference.status === 'error') return null
  return <p role="status" className={preference.status === 'saved' ? 'sr-only' : 'mt-2 text-xs text-muted'}>{preference.status === 'loading' ? '正在同步个人字段配置…' : preference.status === 'saving' ? '正在自动保存字段配置…' : '字段配置已自动保存'}</p>
}
