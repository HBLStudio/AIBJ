import { LoadingStatus } from './LoadingStatus'
import type { DeadLetterJob } from './OperationsDeadLetters'
import { OperationsHealthTab, type OperationsMetrics } from './OperationsHealthTab'
import type { OpsTasksSubTab } from './OperationsMonitoringNavigation'
import { OperationsScheduledTasksTab } from './OperationsScheduledTasksTab'
import { OperationsSupplierCollaborationTab } from './OperationsSupplierCollaborationTab'

export function OperationsTasksTab({
  subTab,
  onSubTabChange,
  metrics,
  jobs,
  deadLetterTotal,
  deadLetterPage,
  deadLetterPageCount,
  loading,
  retryingJobId,
  refreshSeq,
  onSelectJob,
  onPreviousPage,
  onNextPage,
}: {
  subTab: OpsTasksSubTab
  onSubTabChange: (next: OpsTasksSubTab) => void
  metrics: OperationsMetrics | null
  jobs: DeadLetterJob[]
  deadLetterTotal: number
  deadLetterPage: number
  deadLetterPageCount: number
  loading: boolean
  retryingJobId: string | null
  refreshSeq: number
  onSelectJob: (job: DeadLetterJob) => void
  onPreviousPage: () => void
  onNextPage: () => void
}) {
  const tabs: Array<{ id: OpsTasksSubTab; label: string; count?: number }> = [
    { id: 'queue', label: '后台队列与失败', count: deadLetterTotal > 0 ? deadLetterTotal : undefined },
    { id: 'collaboration', label: '供应商协作（SRM）' },
    { id: 'scheduled', label: '定时维护任务' },
  ]
  return <section className="space-y-4">
    <div className="flex flex-wrap gap-2" role="tablist" aria-label="任务与协作视图">
      {tabs.map((item) => {
        const active = subTab === item.id
        return <button
          key={item.id}
          type="button"
          role="tab"
          aria-selected={active}
          onClick={() => onSubTabChange(item.id)}
          className={`inline-flex h-9 items-center gap-1.5 rounded-md px-3 text-sm font-semibold ${active ? 'bg-[#087f68] text-white' : 'border border-[#dce5e6] bg-white text-[#607078] hover:border-[#8fbcb0] hover:text-[#087f68]'}`}
        >
          <span>{item.label}</span>
          {item.count ? <span className={`rounded-full px-1.5 py-0.5 text-[11px] tabular-nums leading-none ${active ? 'bg-white/20 text-white' : 'bg-[#fff2ee] text-[#a94a36]'}`}>{item.count}</span> : null}
        </button>
      })}
    </div>

    {subTab === 'queue' && (
      loading && !metrics
        ? <div className="rounded-lg border border-dashed border-[#cfdcdf] bg-white px-4 py-12 text-center text-sm text-[#607078]"><LoadingStatus>正在加载队列与失败任务...</LoadingStatus></div>
        : metrics && <OperationsHealthTab
          metrics={metrics}
          jobs={jobs}
          deadLetterTotal={deadLetterTotal}
          deadLetterPage={deadLetterPage}
          deadLetterPageCount={deadLetterPageCount}
          loading={loading}
          retryingJobId={retryingJobId}
          onSelectJob={onSelectJob}
          onPreviousPage={onPreviousPage}
          onNextPage={onNextPage}
        />
    )}
    {subTab === 'collaboration' && <OperationsSupplierCollaborationTab refreshSeq={refreshSeq} />}
    {subTab === 'scheduled' && <OperationsScheduledTasksTab refreshSeq={refreshSeq} />}
  </section>
}
