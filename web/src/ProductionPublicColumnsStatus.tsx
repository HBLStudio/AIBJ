import { useEffect } from 'react'
import { useOperationFeedback } from './OperationCenter'
import type { ProductionColumnsSnapshot } from './productionPublicColumns'

export function ProductionPublicColumnsStatus({ preference, onRetry }: { preference: ProductionColumnsSnapshot; onRetry: () => Promise<void> }) {
  const feedback = useOperationFeedback()
  useEffect(() => {
    if (preference.status !== 'error') return
    const loading = preference.errorPhase === 'load'
    return feedback({ tone: 'failure', title: loading ? '字段配置未能加载' : '字段配置保存异常', detail: preference.error, action: { label: loading ? '重新加载' : '重试保存', onClick: () => void onRetry() } })
  }, [feedback, preference.status, preference.error, preference.errorPhase, onRetry])
  return null
}
