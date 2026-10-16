import { Activity, AlertTriangle, CheckCircle2, Clock3 } from 'lucide-react'
import { formatAgeSeconds } from './OperationsFormat'
import {
  DeadLetterJobTable,
  DeadLetterOverview,
  type DeadLetterGroup,
  type DeadLetterJob,
} from './OperationsDeadLetters'

export type OperationsHealth = {
  level: 'ok' | 'attention' | 'problem'
  title: string
  detail: string
}

export type OperationsMetrics = {
  generatedAt: string
  health?: OperationsHealth
  queue?: {
    pending: number
    retrying: number
    running: number
    active: number
    oldestActiveAgeSeconds: number | null
    deadLetter: number
    deadLetterLast24h: number
    completed: number
    archived: number
  }
  inbound?: {
    pending: number
    livePending: number
    residual: number
    processed: number
    ignored: number
    failed: number
  }
  jobs: { byStatus: Record<string, number>; oldestPendingAgeSeconds: number | null }
  outbox: { byStatus: Record<string, number>; oldestPendingAgeSeconds: number | null }
  inboundEvents: { byStatus: Record<string, number>; oldestPendingAgeSeconds: number | null }
  deadLetterGroups?: DeadLetterGroup[]
}

const healthTone: Record<OperationsHealth['level'], string> = {
  ok: 'border-[#b9d8cf] bg-[#eef8f5] text-[#0f5c4c]',
  attention: 'border-[#f0d6ad] bg-[#fffaf2] text-[#825e2d]',
  problem: 'border-[#f4c8be] bg-[#fff7f5] text-[#a94a36]',
}

function HealthIcon({ level }: { level: OperationsHealth['level'] }) {
  if (level === 'ok') return <CheckCircle2 size={22} className="text-[#087f68]" />
  if (level === 'attention') return <Clock3 size={22} className="text-[#b7791f]" />
  return <AlertTriangle size={22} className="text-[#a94a36]" />
}

export function OperationsHealthTab({
  metrics,
  jobs,
  deadLetterTotal,
  deadLetterPage,
  deadLetterPageCount,
  loading,
  retryingJobId,
  onSelectJob,
  onPreviousPage,
  onNextPage,
}: {
  metrics: OperationsMetrics
  jobs: DeadLetterJob[]
  deadLetterTotal: number
  deadLetterPage: number
  deadLetterPageCount: number
  loading: boolean
  retryingJobId: string | null
  onSelectJob: (job: DeadLetterJob) => void
  onPreviousPage: () => void
  onNextPage: () => void
}) {
  const health = metrics.health ?? { level: 'ok' as const, title: '同步正常', detail: '当前没有排队任务，24 小时内没有新的失败。' }
  const queue = metrics.queue
  const inbound = metrics.inbound
  return <div className="space-y-5">
    <section className={`flex items-start gap-3 rounded-lg border px-4 py-4 ${healthTone[health.level]}`}>
      <HealthIcon level={health.level} />
      <div>
        <h2 className="text-base font-semibold">{health.title}</h2>
        <p className="mt-1 text-sm opacity-90">{health.detail}</p>
      </div>
    </section>
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <MetricCard label="当前排队" value={queue?.active ?? ((metrics.jobs.byStatus.pending ?? 0) + (metrics.jobs.byStatus.retrying ?? 0) + (metrics.jobs.byStatus.running ?? 0))} hint={`最早等待 ${formatAgeSeconds(queue?.oldestActiveAgeSeconds ?? metrics.jobs.oldestPendingAgeSeconds)}`} />
      <MetricCard label="近 24 小时新失败" value={queue?.deadLetterLast24h ?? 0} hint="计入健康判断" />
      <MetricCard label="入站同步排队" value={inbound?.livePending ?? 0} hint="有 eventId 的活任务" />
      <MetricCard label="历史失败待处理" value={queue?.deadLetter ?? metrics.jobs.byStatus.dead_letter ?? 0} hint="不自动删除，需人工判断" />
    </div>
    {(inbound?.residual ?? 0) > 0 && <p className="text-xs text-[#607078]">入站事件还有 {inbound?.residual} 条历史残留，不代表当前同步卡住，也不计入健康状态。</p>}
    <DeadLetterOverview groups={metrics.deadLetterGroups ?? []} />
    <DeadLetterJobTable jobs={jobs} total={deadLetterTotal} page={deadLetterPage} pageCount={deadLetterPageCount} loading={loading} generatedAt={metrics.generatedAt} retryingJobId={retryingJobId} onSelectJob={onSelectJob} onPreviousPage={onPreviousPage} onNextPage={onNextPage} />
  </div>
}

function MetricCard({ label, value, hint }: { label: string; value: number; hint: string }) {
  return <div className="rounded-lg border border-[#dce5e6] bg-white px-4 py-3 shadow-[0_1px_2px_rgba(15,23,42,0.035)]">
    <div className="flex items-center justify-between gap-2"><p className="text-xs text-[#607078]">{label}</p><Activity size={14} className="text-[#607078]" /></div>
    <p className="mt-1 text-2xl font-semibold tabular-nums text-[#263c43]">{value}</p>
    <p className="mt-1 text-[11px] text-[#607078]">{hint}</p>
  </div>
}
