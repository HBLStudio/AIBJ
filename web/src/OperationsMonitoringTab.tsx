import type { ReactNode } from 'react'
import { Activity, AlertTriangle, Clock3, Database, HardDrive, Pause, Play, RefreshCw, Server, ShieldCheck } from 'lucide-react'
import type { MonitorState, SystemMonitoringSnapshot } from '../../shared/system-monitoring'
import { useOperationsMonitoring } from './useOperationsMonitoring'
import { monitoringBytes as bytes, monitoringDuration as duration, monitoringHistory, monitoringNumber as number, monitoringStates, monitoringTime as time } from './OperationsMonitoringModel'
import { OperationsMonitoringTrend } from './OperationsMonitoringTrend'
import { UiButton } from './UiButton'

function StateBadge({ state }: { state: MonitorState }) {
  const style = monitoringStates[state]
  return <span className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-medium ${style.tone}`}><span aria-hidden="true" className="size-1.5 rounded-full bg-current" />{style.label}</span>
}

function Panel({ title, hint, icon, children }: { title: string; hint?: string; icon: ReactNode; children: ReactNode }) {
  return <section className="min-w-0 rounded-lg border border-[#dce5e6] bg-white p-4 sm:p-5">
    <div className="mb-4 flex items-start gap-2.5"><span aria-hidden="true" className="mt-0.5 text-[#087f68]">{icon}</span><div className="min-w-0"><h3 className="text-base font-semibold text-[#263c43]">{title}</h3>{hint && <p className="mt-1 text-xs leading-5 text-[#607078]">{hint}</p>}</div></div>
    {children}
  </section>
}

function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return <div className="min-w-0"><dt className="text-xs leading-5 text-[#607078]">{label}</dt><dd className="mt-1 break-words text-lg font-semibold tabular-nums text-[#263c43]">{value}</dd>{hint && <dd className="mt-1 text-xs leading-5 text-[#607078]">{hint}</dd>}</div>
}

function Meter({ label, percent, detail }: { label: string; percent: number | null; detail: string }) {
  const valid = percent !== null && Number.isFinite(percent)
  return <div className="min-w-0">
    <div className="flex items-center justify-between gap-2 text-sm"><span className="text-[#40525b]">{label}</span><strong className="tabular-nums text-[#263c43]">{valid ? number(percent, '%') : '暂不可用'}</strong></div>
    <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[#edf1f2]" role={valid ? 'meter' : undefined} aria-label={valid ? label : undefined} aria-valuenow={valid ? percent : undefined} aria-valuemin={valid ? 0 : undefined} aria-valuemax={valid ? 100 : undefined}>
      {valid && <div className={`h-full rounded-full ${percent >= 90 ? 'bg-[#b7791f]' : 'bg-[#087f68]'}`} style={{ width: `${Math.min(100, Math.max(0, percent))}%` }} />}
    </div>
    <p className="mt-2 text-xs leading-5 text-[#607078]">{detail}</p>
  </div>
}

function Resources({ data }: { data: SystemMonitoringSnapshot }) {
  const { host, process: service } = data
  const memoryPercent = host.memoryTotalBytes > 0 ? host.memoryUsedBytes / host.memoryTotalBytes * 100 : null
  const diskPercent = host.disk && host.disk.totalBytes > 0 ? (host.disk.totalBytes - host.disk.availableBytes) / host.disk.totalBytes * 100 : null
  return <Panel title="服务器资源" hint="处理器以整机总容量为100%；磁盘为业务资料所在磁盘。" icon={<Server size={19} />}>
    <div className="grid gap-5 sm:grid-cols-3">
      <Meter label="处理器使用率" percent={host.cpuPercent} detail={`${number(host.logicalCpus)} 个逻辑处理器`} />
      <Meter label="内存使用率" percent={memoryPercent} detail={`已用 ${bytes(host.memoryUsedBytes)} / ${bytes(host.memoryTotalBytes)}`} />
      <Meter label="磁盘使用率" percent={diskPercent} detail={host.disk ? `可用 ${bytes(host.disk.availableBytes)} / ${bytes(host.disk.totalBytes)}` : '暂不可用，尚未取得磁盘资料'} />
    </div>
    <div className="mt-5 border-t border-[#edf1f2] pt-4">
      <p className="mb-3 text-xs font-semibold text-[#40525b]">当前接口服务</p>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-4 sm:grid-cols-3 xl:grid-cols-6">
        <Stat label="处理器占用" value={number(service.cpuPercent, '%')} />
        <Stat label="服务内存" value={bytes(service.memoryRssBytes)} />
        <Stat label="堆内存已用 / 总量" value={`${bytes(service.heapUsedBytes)} / ${bytes(service.heapTotalBytes)}`} />
        <Stat label="事件循环95%分位" value={number(service.eventLoopP95Ms, ' 毫秒')} />
        <Stat label="事件循环利用率" value={number(service.eventLoopUtilizationPercent, '%')} />
        <Stat label="已运行" value={duration(data.runtime.uptimeSeconds)} />
      </dl>
    </div>
  </Panel>
}

function Requests({ data }: { data: SystemMonitoringSnapshot }) {
  const h = data.http
  return <Panel title="接口运行" hint={`最近${number(h.windowSeconds / 60)}分钟普通接口完成计数与平均完成耗时。`} icon={<Activity size={19} />}>
    <dl className="grid grid-cols-2 gap-x-4 gap-y-5 sm:grid-cols-3">
      <Stat label="完成请求" value={number(h.count)} hint={`每分钟 ${number(h.requestsPerMinute)} 次`} />
      <Stat label="平均完成耗时" value={number(h.averageMs, ' 毫秒')} />
      <Stat label="完成耗时95%分位" value={number(h.p95Ms, ' 毫秒')} />
      <Stat label="服务错误（5xx）" value={number(h.errors5xx)} />
      <Stat label="客户端错误（4xx）" value={number(h.errors4xx)} />
      <Stat label="处理中 / 实时长连接" value={`${number(h.active)} / ${number(h.sseConnections)}`} />
    </dl>
    <p className="mt-4 border-t border-[#edf1f2] pt-3 text-xs leading-5 text-[#607078]">普通接口统计不含运维请求、健康检查和实时长连接。完成耗时包含请求直至响应完成的时间。95%分位使用最近5分钟内最多2000次完成样本，本次 {number(h.latencySampleCount)} 个；请求总量及平均值按此时间窗内完整计数。</p>
  </Panel>
}

function DatabaseStatus({ data }: { data: SystemMonitoringSnapshot }) {
  const d = data.database
  return <Panel title="数据库与连接" hint="连接池为当前接口的业务查询池，不含专用通知监听池；数据库总连接为服务器物理总连接。" icon={<Database size={19} />}>
    <div className="mb-4 flex items-center justify-between text-sm text-[#40525b]"><span>数据库连接状态</span><StateBadge state={d.state} /></div>
    <dl className="grid grid-cols-2 gap-x-4 gap-y-4 sm:grid-cols-3">
      <Stat label="运行汇总读取耗时" value={number(d.latencyMs, ' 毫秒')} />
      <Stat label="连接使用 / 上限" value={`${number(Math.max(0, d.poolTotal - d.poolIdle))} / ${number(d.poolMax)}`} />
      <Stat label="空闲 / 等待连接" value={`${number(d.poolIdle)} / ${number(d.poolWaiting)}`} />
      <Stat label="连接等待95%分位" value={number(d.waitP95Ms, ' 毫秒')} />
      <Stat label="查询95%分位" value={number(d.queryP95Ms, ' 毫秒')} />
      <Stat label="数据库大小" value={bytes(d.sizeBytes)} />
      <Stat label="数据库总连接 / 上限" value={`${number(d.totalConnections)} / ${number(d.maxConnections)}`} />
      <Stat label="锁等待" value={number(d.lockWaiters)} />
    </dl>
    <p className="mt-4 border-t border-[#edf1f2] pt-3 text-xs leading-5 text-[#607078]">运行汇总读取耗时包含取得连接及完整两项只读汇总。连接等待与查询95%分位来自当前接口业务查询池最近最多100段计时，不代表近5分钟全部查询。</p>
  </Panel>
}

function TaskStatus({ data, onOpenTasks }: { data: SystemMonitoringSnapshot; onOpenTasks?: () => void }) {
  const t = data.database.state === 'problem' ? null : data.tasks
  return <Panel title="任务与读取链路" hint="物理运行总量包含测试任务；暂停任务单列展示，不是正式业务统计。" icon={<HardDrive size={19} />}>
    {!t ? <p className="rounded-md border border-dashed border-[#cfdcdf] p-6 text-sm text-[#607078]">任务资料暂不可用，请恢复数据库连接后重试。</p> : <>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-4 sm:grid-cols-3 xl:grid-cols-6">
        <Stat label="当前排队" value={number(t.active)} hint={t.active === 0 && t.oldestActiveAgeSeconds === null ? '无排队' : `最早等待 ${duration(t.oldestActiveAgeSeconds)}`} />
        <Stat label="自动重试 / 运行中" value={`${number(t.retrying)} / ${number(t.running)}`} />
        <Stat label="已暂停任务" value={number(t.paused)} />
        <Stat label="定时等待" value={number(t.scheduled)} />
        <Stat label="近5分钟完成" value={number(t.completedLast5m)} />
        <Stat label="历史失败" value={number(t.deadLetter)} hint={`近24小时新增 ${number(t.deadLetterLast24h)}`} />
      </dl>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs leading-5 text-[#607078]">当前排队含自动重试等待与运行中，不含暂停或未到期定时任务。</p>
        {onOpenTasks && <button type="button" onClick={onOpenTasks} className="text-xs font-semibold text-[#087f68] hover:underline">查看任务队列与失败处理 →</button>}
      </div>
      <div className="mt-5 grid gap-3 md:grid-cols-3">
        {t.lanes.map((lane, index) => <section key={`${lane.label}-${index}`} className="min-w-0 rounded-md border border-[#dce5e6] bg-[#f8fafb] p-3">
          <h4 className="text-sm font-semibold text-[#40525b]">{lane.label}</h4>
          <dl className="mt-3 grid grid-cols-3 gap-2"><Stat label="待处理" value={number(lane.active)} /><Stat label="重试" value={number(lane.retrying)} /><Stat label="5分钟完成" value={number(lane.completedLast5m)} /></dl>
        </section>)}
        {!t.lanes.length && <p className="text-sm text-[#607078]">读取链路暂未接入。</p>}
      </div>
    </>}
  </Panel>
}

export function OperationsMonitoringTab({ active, onOpenTasks }: { active: boolean; onOpenTasks?: () => void }) {
  const monitor = useOperationsMonitoring(active)
  const { snapshot: data, error, denied, stale, loading, paused } = monitor
  const history = data ? monitoringHistory(data.history, data.generatedAt) : []
  const interrupted = !!error || stale
  return <div className="min-w-0 space-y-4">
    <section className={`rounded-lg border p-4 sm:p-5 ${interrupted || denied ? monitoringStates.problem.tone : data ? monitoringStates[data.status.level].tone : monitoringStates.unknown.tone}`}>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 basis-full items-start gap-3 sm:basis-0 sm:flex-1">
          <span aria-hidden="true" className="mt-0.5 shrink-0">{interrupted || denied ? <AlertTriangle size={23} /> : <Activity size={23} />}</span>
          <div className="min-w-0" role={interrupted || denied ? 'alert' : 'status'} aria-live="polite">
            <h2 className="text-lg font-semibold">{denied ? '监控访问已停止' : error ? '连接中断 · 数据过期' : stale ? '数据过期' : data ? data.status.title : loading ? '正在连接系统监控' : '尚未取得监控资料'}</h2>
            <p className="mt-1 text-sm leading-6">{error ?? (stale ? '当前显示上次采样，请刷新后核对系统状态。' : data?.status.detail ?? '取得实时采样后才会显示运行状态。')}</p>
            <p className="mt-2 text-xs leading-5">上次成功采样（北京时间）：{time(data?.generatedAt)}{denied ? ' · 自动读取已停止' : paused ? ' · 已暂停自动刷新' : ' · 可见时每10秒刷新'}</p>
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">
          <UiButton icon={RefreshCw} onClick={monitor.refresh} disabled={loading} aria-label="刷新系统监控">{loading ? '读取中' : '立即刷新'}</UiButton>
          <UiButton icon={paused ? Play : Pause} onClick={monitor.togglePaused} disabled={denied} aria-label={paused ? '恢复自动刷新' : '暂停自动刷新'}>{paused ? '恢复' : '暂停'}</UiButton>
        </div>
      </div>
      {(error || stale) && <UiButton className="mt-3" onClick={monitor.refresh} disabled={loading} aria-label="重试监控连接">重试连接</UiButton>}
    </section>
    {data && !denied && <>
      <Resources data={data} />
      <div className="grid items-start gap-4 xl:grid-cols-2"><Requests data={data} /><DatabaseStatus data={data} /></div>
      <Panel title="后台服务与版本" hint="依据已接入的心跳、守护及版本检查结果展示。" icon={<ShieldCheck size={19} />}>
        <div className="grid gap-3 md:grid-cols-3">{data.checks.map((check, index) => <section key={`${check.key}-${index}`} className="min-w-0 rounded-md border border-[#dce5e6] p-3">
          <div className="flex items-start justify-between gap-2"><h4 className="text-sm font-semibold text-[#40525b]">{check.label}</h4><StateBadge state={check.state} /></div>
          <p className="mt-2 break-words text-sm leading-6 text-[#607078]">{check.detail}</p>
        </section>)}</div>
        {!data.checks.length && <p className="text-sm text-[#607078]">服务检查暂未接入。</p>}
        <dl className="mt-4 grid gap-4 border-t border-[#edf1f2] pt-4 sm:grid-cols-3">
          <Stat label="当前接口版本" value={data.runtime.releaseId || '未接入'} /><Stat label="运行环境版本" value={data.runtime.nodeVersion || '未接入'} /><Stat label="服务启动（北京时间）" value={time(data.runtime.startedAt)} />
        </dl>
      </Panel>
      <TaskStatus data={data} onOpenTasks={onOpenTasks} />
      <section aria-label="最近15分钟趋势" className="min-w-0">
        <div className="mb-3 flex items-start gap-2.5"><Clock3 size={19} className="mt-0.5 shrink-0 text-[#087f68]" aria-hidden="true" /><div><h3 className="text-base font-semibold text-[#263c43]">最近15分钟趋势</h3><p className="mt-1 text-xs leading-5 text-[#607078]">仅当前接口进程内存中的真实采样，最多90点，重启清空。无采样处留空，不补历史。</p></div></div>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          <OperationsMonitoringTrend title="处理器使用率" points={history} metric="cpuPercent" generatedAt={data.generatedAt} unit="%" />
          <OperationsMonitoringTrend title="内存使用率" points={history} metric="memoryPercent" generatedAt={data.generatedAt} unit="%" />
          <OperationsMonitoringTrend title="接口完成耗时" points={history} metric="requestP95Ms" generatedAt={data.generatedAt} unit=" 毫秒" />
          <OperationsMonitoringTrend title="每分钟完成请求" points={history} metric="requestsPerMinute" generatedAt={data.generatedAt} unit=" 次" />
          <OperationsMonitoringTrend title="排队与处理中" points={history} metric="queueActive" generatedAt={data.generatedAt} unit=" 条" />
        </div>
      </section>
    </>}
    {!data && !loading && <div className="rounded-lg border border-dashed border-[#cfdcdf] bg-white px-4 py-8 text-center text-sm text-[#607078]">{denied ? '运行数值与趋势已清除。恢复登录或权限后可重试。' : '尚无可展示的监控资料，请重试连接。'}</div>}
    <p className="text-xs leading-5 text-[#607078]">本页用于本机运行诊断，不保存网页地址或请求正文。公网可达性需独立验收，不能由本页正常状态推定。</p>
  </div>
}
