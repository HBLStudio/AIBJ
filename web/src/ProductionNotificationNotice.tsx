import { useLocation } from 'react-router'

export function ProductionNotificationNotice({ query, loading, error, total }: { query: string; loading: boolean; error: string | null; total: number }) {
  const location = useLocation()
  const target = new URLSearchParams(location.search).get('query')?.trim()
  if (!location.state?.notificationId || !target || target !== query.trim() || loading || error || total > 0) return null
  return <p role="status" className="mb-2 rounded-control border border-warning-border bg-warning-surface px-3 py-2 text-sm text-warning">
    当前身份下未找到生产单「{target}」。请核对编号，或联系负责人确认记录是否仍可查看。
  </p>
}
