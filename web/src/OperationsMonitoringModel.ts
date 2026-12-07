import type { MonitorHistoryPoint, MonitorState, SystemMonitoringSnapshot } from '../../shared/system-monitoring'

export const monitoringStates: Record<MonitorState, { label: string; tone: string }> = {
  ok: { label: '正常', tone: 'border-border-strong bg-brand-surface text-brand-hover' },
  attention: { label: '需关注', tone: 'border-warning-border bg-warning-surface text-warning' },
  problem: { label: '异常', tone: 'border-danger-border bg-danger-surface text-danger' },
  unknown: { label: '待核对', tone: 'border-border bg-surface-muted text-muted' },
}

export function monitoringNumber(value: number | null | undefined, suffix = '', digits = 1) {
  return typeof value === 'number' && Number.isFinite(value)
    ? `${value.toLocaleString('zh-CN', { maximumFractionDigits: digits })}${suffix}`
    : '暂不可用'
}

export function monitoringBytes(value: number | null | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return '暂不可用'
  if (value >= 1024 ** 3) return monitoringNumber(value / 1024 ** 3, ' GB')
  if (value >= 1024 ** 2) return monitoringNumber(value / 1024 ** 2, ' MB')
  return monitoringNumber(value / 1024, ' KB')
}

export function monitoringTime(value: string | null | undefined) {
  if (!value || !Number.isFinite(Date.parse(value))) return '尚未取得'
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  }).format(new Date(value))
}

export function monitoringDuration(seconds: number | null | undefined) {
  if (seconds == null || !Number.isFinite(seconds)) return '暂不可用'
  if (seconds < 60) return `${Math.floor(seconds)} 秒`
  if (seconds < 3600) return `${Math.floor(seconds / 60)} 分钟`
  return `${Math.floor(seconds / 3600)} 小时 ${Math.floor(seconds % 3600 / 60)} 分钟`
}

// Validate the boundary before rendering: a proxy HTML page or an older endpoint
// must never turn into a healthy dashboard or a component crash.
export function isMonitoringSnapshot(value: unknown): value is SystemMonitoringSnapshot {
  if (!value || typeof value !== 'object') return false
  const s = value as SystemMonitoringSnapshot
  const number = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0
  const nullable = (v: unknown) => v === null || number(v)
  const state = (v: unknown) => typeof v === 'string' && Object.hasOwn(monitoringStates, v)
  if (!Number.isFinite(Date.parse(s.generatedAt)) || !s.status || !state(s.status.level) || typeof s.status.title !== 'string' || typeof s.status.detail !== 'string') return false
  if (!Array.isArray(s.checks) || !s.checks.every(c => c && state(c.state) && typeof c.key === 'string' && typeof c.label === 'string' && typeof c.detail === 'string')) return false
  if (!s.runtime || !(s.runtime.releaseId === null || typeof s.runtime.releaseId === 'string') || !number(s.runtime.uptimeSeconds) || !Number.isFinite(Date.parse(s.runtime.startedAt)) || typeof s.runtime.nodeVersion !== 'string') return false
  if (!s.host || ![s.host.memoryUsedBytes, s.host.memoryTotalBytes, s.host.logicalCpus].every(number) || !nullable(s.host.cpuPercent)) return false
  if (s.host.disk !== null && (!s.host.disk || ![s.host.disk.totalBytes, s.host.disk.availableBytes].every(number))) return false
  if (!s.process || ![s.process.memoryRssBytes, s.process.heapUsedBytes, s.process.heapTotalBytes].every(number) || ![s.process.cpuPercent, s.process.eventLoopP95Ms, s.process.eventLoopUtilizationPercent].every(nullable)) return false
  if (!s.http || ![s.http.windowSeconds, s.http.count, s.http.errors5xx, s.http.errors4xx, s.http.requestsPerMinute, s.http.latencySampleCount, s.http.active, s.http.sseConnections].every(number) || ![s.http.averageMs, s.http.p95Ms].every(nullable)) return false
  if (!s.database || !state(s.database.state) || ![s.database.poolTotal, s.database.poolIdle, s.database.poolWaiting, s.database.poolMax].every(number) || ![s.database.latencyMs, s.database.totalConnections, s.database.maxConnections, s.database.lockWaiters, s.database.sizeBytes, s.database.waitP95Ms, s.database.queryP95Ms].every(nullable)) return false
  if (s.tasks !== null && (!s.tasks || ![s.tasks.active, s.tasks.retrying, s.tasks.running, s.tasks.paused, s.tasks.scheduled, s.tasks.completedLast5m, s.tasks.deadLetter, s.tasks.deadLetterLast24h].every(number) || !nullable(s.tasks.oldestActiveAgeSeconds) || !Array.isArray(s.tasks.lanes) || !s.tasks.lanes.every(l => l && typeof l.label === 'string' && [l.active, l.retrying, l.completedLast5m].every(number)))) return false
  return Array.isArray(s.history) && s.history.length <= 90 && s.history.every(p => p && Number.isFinite(Date.parse(p.at)) && [p.cpuPercent, p.requestP95Ms, p.queueActive].every(nullable) && [p.memoryPercent, p.requestsPerMinute].every(number))
}

export type TrendKey = Exclude<keyof MonitorHistoryPoint, 'at'>

export function monitoringHistory(history: MonitorHistoryPoint[], generatedAt: string) {
  const end = Date.parse(generatedAt)
  return history.filter(p => Date.parse(p.at) >= end - 15 * 60_000 && Date.parse(p.at) <= end)
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).slice(-90)
}

export function monitoringTrendSegments(points: MonitorHistoryPoint[], key: TrendKey, end: number) {
  const values = points.map(p => p[key]).filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
  const max = Math.max(key === 'cpuPercent' || key === 'memoryPercent' ? 100 : 1, ...values)
  const segments: Array<Array<{ x: number; y: number }>> = []
  let current: Array<{ x: number; y: number }> = []
  let previous = 0
  for (const point of points) {
    const time = Date.parse(point.at)
    const value = point[key]
    if (value == null || !Number.isFinite(value) || (previous && time - previous > 30_000)) {
      if (current.length) segments.push(current)
      current = []
    }
    if (value != null && Number.isFinite(value)) current.push({ x: 4 + Math.max(0, Math.min(1, (time - end + 900_000) / 900_000)) * 392, y: 76 - value / max * 68 })
    previous = time
  }
  if (current.length) segments.push(current)
  return { segments, count: values.length, max }
}
