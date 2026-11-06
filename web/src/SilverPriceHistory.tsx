import { formatBeijingDateTime } from './dateTime'
import { LoadingStatus } from './LoadingStatus'
import { UiButton } from './UiButton'

export type SilverPricePeriod = { id: string; price: string; effective_at: string; ended_at: string | null; created_by_name?: string | null }

export function SilverPriceHistory({ periods, loading, error, notificationErrors, disabled, onRetry }: {
  periods: SilverPricePeriod[]; loading: boolean; error: string | null; notificationErrors: boolean
  disabled: boolean; onRetry: () => void
}) {
  return <section aria-label="银价历史" aria-busy={loading} className="max-h-72 overflow-y-auto rounded-md border border-border">
    {loading ? <div className="p-5 text-center text-sm"><LoadingStatus>正在读取银价历史…</LoadingStatus></div>
      : error ? <div className="space-y-3 p-4">
        {!notificationErrors && <p role="alert" className="text-sm text-danger">{error}</p>}
        <UiButton disabled={disabled} onClick={onRetry}>重试读取银价历史</UiButton>
      </div>
        : <table className="w-full text-left text-sm">
          <thead className="sticky top-0 bg-surface-muted text-xs text-muted"><tr>
            {['银价', '生效时间', '结束时间', '修改人'].map((label) => <th key={label} scope="col" className="px-3 py-2 font-medium">{label}</th>)}
          </tr></thead>
          <tbody>{periods.map((period) => <tr key={period.id} className="border-t border-border">
            <td className="px-3 py-2 text-ink">{period.price}</td>
            <td className="px-3 py-2 text-text">{formatBeijingDateTime(period.effective_at)}</td>
            <td className="px-3 py-2 text-text">{period.ended_at ? formatBeijingDateTime(period.ended_at) : '当前生效'}</td>
            <td className="px-3 py-2 text-text">{period.created_by_name?.trim() || ''}</td>
          </tr>)}
            {!periods.length && <tr><td colSpan={4} className="px-3 py-8 text-center text-sm text-muted">暂无银价记录</td></tr>}
          </tbody>
        </table>}
  </section>
}
