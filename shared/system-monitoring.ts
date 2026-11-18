export type MonitorState = 'ok' | 'attention' | 'problem' | 'unknown'
export type MonitorCheck = { key: string; label: string; state: MonitorState; detail: string }
export type MonitorHistoryPoint = {
  at: string
  cpuPercent: number | null
  memoryPercent: number
  requestP95Ms: number | null
  requestsPerMinute: number
  queueActive: number | null
}
export type SystemMonitoringSnapshot = {
  generatedAt: string
  refreshIntervalSeconds: number
  retentionMinutes: number
  status: { level: MonitorState; title: string; detail: string }
  checks: MonitorCheck[]
  runtime: { releaseId: string | null; nodeVersion: string; startedAt: string; uptimeSeconds: number }
  host: {
    cpuPercent: number | null
    logicalCpus: number
    memoryUsedBytes: number
    memoryTotalBytes: number
    disk: { totalBytes: number; availableBytes: number } | null
  }
  process: {
    cpuPercent: number | null
    memoryRssBytes: number
    heapUsedBytes: number
    heapTotalBytes: number
    eventLoopP95Ms: number | null
    eventLoopUtilizationPercent: number | null
  }
  http: {
    windowSeconds: number
    count: number
    errors5xx: number
    errors4xx: number
    requestsPerMinute: number
    averageMs: number | null
    p95Ms: number | null
    latencySampleCount: number
    active: number
    sseConnections: number
  }
  database: {
    state: MonitorState
    latencyMs: number | null
    poolTotal: number
    poolIdle: number
    poolWaiting: number
    poolMax: number
    totalConnections: number | null
    maxConnections: number | null
    lockWaiters: number | null
    sizeBytes: number | null
    waitP95Ms: number | null
    queryP95Ms: number | null
  }
  tasks: {
    active: number
    retrying: number
    running: number
    paused: number
    scheduled: number
    oldestActiveAgeSeconds: number | null
    completedLast5m: number
    deadLetter: number
    deadLetterLast24h: number
    lanes: Array<{ label: string; active: number; retrying: number; completedLast5m: number }>
  } | null
  history: MonitorHistoryPoint[]
}
