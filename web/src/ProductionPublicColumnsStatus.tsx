import { useEffect } from 'react'
import { useOperationFeedback } from './OperationCenter'
import type { ProductionColumnsSnapshot } from './productionPublicColumns'

export function ProductionPublicColumnsStatus({ preference, onRetry }: { preference: ProductionColumnsSnapshot; onRetry: () => Promise<void> }) {
  const feedback = useOperationFeedback()
  useEffect(() => {
    if (preference.status !== 'error') return
    return feedback({ tone: 'failure', title: '字段配置同步失败', detail: preference.error, action: { label: '重试字段配置保存', onClick: () => void onRetry() } })
  }, [feedback, preference.status, preference.error, onRetry])
  return null
}
