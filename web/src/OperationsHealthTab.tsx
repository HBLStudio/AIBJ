import { useState } from 'react'
import { Activity, AlertTriangle, CheckCircle2, Clock3 } from 'lucide-react'
import { formatAgeSeconds } from './OperationsFormat'
import {
  DeadLetterJobTable,
  DeadLetterOverview,
  type DeadLetterFilter,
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
    affectedRecords?: number
    retrying?: number
    retryReasons?: Array<{ label: string; count: number }>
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
  const [groupFilter, setGroupFilter] = useState<DeadLetterFilter | null>(null)
  const health = metrics.health ?? { level: 'ok' as const, title: '同步正常', detail: '当前没有排队任务，24 小时内没有新的失败。' }
  const queue = metrics.queue
  const inbound = metrics.inbound
  return <div className="space-y-4">
    <section className={`flex items-start gap-3 rounded-lg border px-4 py-4 ${healthTone[health.level]}`}>
      <HealthIcon level={health.level} />
      <div>
        <h2 className="text-base font-semibold">{health.title}</h2>
        <p className="mt-1 text-sm opacity-90">{health.detail}</p>
      </div>
    </section>
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <MetricCard label="当前排队" value={queue?.active ?? ((metrics.jobs.byStatus.pending ?? 0) + (metrics.jobs.byStatus.retrying ?? 0) + (metrics.jobs.byStatus.running ?? 0))} hint={`最早等待 ${formatAgeSeconds(queue?.oldestActiveAgeSeconds ?? metrics.jobs.oldestPendingAgeSeconds)}`} />
      <MetricCard label="自动重试中" value={queue?.retrying ?? metrics.jobs.byStatus.retrying ?? 0} hint="失败任务仍在队列中，等待再次处理" />
      <MetricCard label="入站同步排队" value={inbound?.livePending ?? 0} hint={inbound?.affectedRecords == null ? '飞书变更等待同步到系统' : `涉及 ${inbound.affectedRecords} 条业务记录；同一记录可能有多次变更`} />
      <MetricCard label="需人工处理的失败" value={queue?.deadLetter ?? metrics.jobs.byStatus.dead_letter ?? 0} hint={`近 24 小时新增 ${queue?.deadLetterLast24h ?? 0} 条；不含自动重试`} />
    </div>
    {(inbound?.retrying ?? 0) > 0 && <section className="rounded-lg border border-[#f0d6ad] bg-[#fffaf2] px-4 py-3 text-sm text-[#825e2d]">
      <h3 className="font-semibold">入站同步等待重试：{inbound?.retrying} 条</h3>
      <p className="mt-1">{inbound?.retryReasons?.map((reason) => `${reason.label} ${reason.count} 条`).join('；') || '正在等待再次处理。'}</p>
      <p className="mt-1 text-xs">数量包含同一记录等待恢复的后续变更，不等于失败报价数。没有人工待办也可能存在同步积压。</p>
    </section>}
    <DeadLetterOverview groups={metrics.deadLetterGroups ?? []} activeFilter={groupFilter} onSelectFilter={setGroupFilter} />
    <DeadLetterJobTable
      jobs={jobs}
      total={deadLetterTotal}
      page={deadLetterPage}
      pageCount={deadLetterPageCount}
      loading={loading}
      generatedAt={metrics.generatedAt}
      retryingJobId={retryingJobId}
      activeFilter={groupFilter}
      onClearFilter={() => setGroupFilter(null)}
      onSelectJob={onSelectJob}
      onPreviousPage={onPreviousPage}
      onNextPage={onNextPage}
    />
    {(inbound?.residual ?? 0) > 0 && <details className="rounded-lg border border-[#e5ecee] bg-[#f8fafb] px-4 py-2.5 text-xs text-[#607078]">
      <summary className="cursor-pointer select-none font-medium text-[#40525b]">历史入站事件说明（{inbound?.residual} 条历史残留）</summary>
      <p className="mt-1.5 leading-5">这些属于早期已无活跃任务对应的入站事件残留记录，不代表当前同步卡住，也不计入队列健康状态。</p>
    </details>}
  </div>
}

function MetricCard({ label, value, hint }: { label: string; value: number; hint: string }) {
  return <div className="rounded-lg border border-[#dce5e6] bg-white px-4 py-3 shadow-[0_1px_2px_rgba(15,23,42,0.035)]">
    <div className="flex items-center justify-between gap-2"><p className="text-xs text-[#607078]">{label}</p><Activity size={14} className="text-[#607078]" /></div>
    <p className="mt-1 text-2xl font-semibold tabular-nums text-[#263c43]">{value}</p>
    <p className="mt-1 text-[11px] text-[#607078]">{hint}</p>
  </div>
}
