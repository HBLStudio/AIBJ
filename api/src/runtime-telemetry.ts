import os from 'node:os'
import { monitorEventLoopDelay, performance } from 'node:perf_hooks'
import type { MonitorHistoryPoint } from '../../shared/system-monitoring.js'

type Bucket = { second: number; count: number; sum: number; errors4xx: number; errors5xx: number }
const WINDOW_MS = 300_000
const MAX_SAMPLES = 2000

export function percentile95(values: number[]) {
  if (!values.length) return null
  return [...values].sort((left, right) => left - right)[Math.ceil(values.length * 0.95) - 1]!
}

export function shouldMeasureRequest(url: string) {
  const path = url.split('?', 1)[0]!
  return path.startsWith('/api/') && !path.startsWith('/api/admin/') &&
    path !== '/api/quotes/events' && path !== '/api/notifications/events'
}

function cpuTotals() {
  return os.cpus().reduce((total, cpu) => {
    total.idle += cpu.times.idle
    total.total += Object.values(cpu.times).reduce((sum, value) => sum + value, 0)
    return total
  }, { idle: 0, total: 0 })
}

export function createRuntimeTelemetry(now = () => Date.now(), automatic = true) {
  const startedAt = now()
  const buckets = new Map<number, Bucket>()
  let samples: Array<{ at: number; ms: number }> = []
  let history: MonitorHistoryPoint[] = []
  let previousCpu = cpuTotals()
  let previousProcessCpu = process.cpuUsage()
  let previousAt = now()
  let previousElu = performance.eventLoopUtilization()
  let lastHostCpu: number | null = null
  let lastProcessCpu: number | null = null
  let lastDelay: number | null = null
  let lastUtilization: number | null = null
  let closed = false
  const delay = monitorEventLoopDelay({ resolution: 20 })
  delay.enable()

  const trim = (at: number) => {
    for (const [second] of buckets) if ((second + 1) * 1000 <= at - WINDOW_MS) buckets.delete(second)
    samples = samples.filter(sample => sample.at >= at - WINDOW_MS)
  }

  const recordResponse = (ms: number, status: number) => {
    if (closed || !Number.isFinite(ms) || ms < 0) return
    const at = now()
    trim(at)
    const second = Math.floor(at / 1000)
    const bucket = buckets.get(second) ?? { second, count: 0, sum: 0, errors4xx: 0, errors5xx: 0 }
    bucket.count++
    bucket.sum += ms
    if (status >= 400 && status < 500) bucket.errors4xx++
    if (status >= 500) bucket.errors5xx++
    buckets.set(second, bucket)
    if (samples.length >= MAX_SAMPLES) samples.shift()
    samples.push({ at, ms })
  }

  const snapshot = (active = 0, sseConnections = 0, queueActive?: number | null) => {
    const at = now()
    trim(at)
    const counts = [...buckets.values()].reduce((sum, row) => ({
      count: sum.count + row.count, sum: sum.sum + row.sum,
      errors4xx: sum.errors4xx + row.errors4xx, errors5xx: sum.errors5xx + row.errors5xx,
    }), { count: 0, sum: 0, errors4xx: 0, errors5xx: 0 })
    const seconds = Math.min(300, Math.max(1, (at - startedAt) / 1000))
    const http = {
      windowSeconds: seconds, count: counts.count, errors4xx: counts.errors4xx, errors5xx: counts.errors5xx,
      requestsPerMinute: Math.round(counts.count / seconds * 60 * 10) / 10,
      averageMs: counts.count ? counts.sum / counts.count : null,
      p95Ms: percentile95(samples.map(sample => sample.ms)), latencySampleCount: samples.length,
      active, sseConnections,
    }
    const currentCpu = cpuTotals()
    const currentProcessCpu = process.cpuUsage()
    const elapsed = at - previousAt
    const totalCpu = currentCpu.total - previousCpu.total
    const logicalCpus = Math.max(1, os.cpus().length)
    // Polls may coincide with the background tick. Retain the last meaningful
    // interval rather than replacing it with a nearly-zero CPU measurement.
    if (elapsed >= 1000) {
      lastHostCpu = totalCpu > 0 ? Math.max(0, Math.min(100, (1 - (currentCpu.idle - previousCpu.idle) / totalCpu) * 100)) : null
      lastProcessCpu = Math.max(0, Math.min(100, (currentProcessCpu.user + currentProcessCpu.system - previousProcessCpu.user - previousProcessCpu.system) / (elapsed * 1000 * logicalCpus) * 100))
      const elu = performance.eventLoopUtilization(previousElu)
      previousElu = performance.eventLoopUtilization()
      lastUtilization = elu.utilization * 100
      lastDelay = delay.count > 0 ? delay.percentile(95) / 1e6 : null
      delay.reset()
      previousAt = at
      previousCpu = currentCpu
      previousProcessCpu = currentProcessCpu
    }
    const memory = process.memoryUsage()
    const totalMemory = os.totalmem()
    const usedMemory = totalMemory - os.freemem()
    const processMetrics = {
      cpuPercent: lastProcessCpu, memoryRssBytes: memory.rss, heapUsedBytes: memory.heapUsed, heapTotalBytes: memory.heapTotal,
      eventLoopP95Ms: lastDelay, eventLoopUtilizationPercent: lastUtilization,
    }
    const point: MonitorHistoryPoint = {
      at: new Date(at).toISOString(), cpuPercent: lastHostCpu, memoryPercent: totalMemory > 0 ? usedMemory / totalMemory * 100 : 0,
      requestP95Ms: http.p95Ms, requestsPerMinute: http.requestsPerMinute, queueActive: queueActive ?? null,
    }
    history = history.filter(row => new Date(row.at).getTime() > at - 15 * 60_000)
    if (history.length && Math.floor(new Date(history.at(-1)!.at).getTime() / 10_000) === Math.floor(at / 10_000)) {
      if (queueActive === undefined) point.queueActive = history.at(-1)!.queueActive
      history[history.length - 1] = point
    } else history.push(point)
    if (history.length > 90) history.shift()
    return {
      runtime: { startedAt: new Date(at - process.uptime() * 1000).toISOString(), uptimeSeconds: Math.max(0, process.uptime()) },
      host: { cpuPercent: lastHostCpu, logicalCpus, memoryUsedBytes: usedMemory, memoryTotalBytes: totalMemory },
      process: processMetrics, http, history: history.map(row => ({ ...row })),
    }
  }
  const timer = automatic ? setInterval(() => {
    try { if (!closed) snapshot() } catch { /* a diagnostic tick must not stop the API; retry on the next tick */ }
  }, 10_000) : null
  timer?.unref()
  return {
    recordResponse, snapshot,
    close() { closed = true; if (timer) clearInterval(timer); delay.disable() },
  }
}

export type RuntimeTelemetry = ReturnType<typeof createRuntimeTelemetry>
