export type BrowserResourceTimingSample = {
  category: 'image' | 'request' | 'script' | 'css' | 'link' | 'font' | 'other'
  waitingMs: number | null
  downloadMs: number | null
  totalMs: number
}

const measurementBoundary = '类别按浏览器发起类型记录，不推断文件格式。等待包含资源开始至首字节的排队、连接和服务响应；下载为首字节至完成。浏览器未开放的分段记为不可测；不测量图片解码或绘制时间。'
const round = (value: number) => Math.round(value * 10) / 10
const finite = (value: number) => Number.isFinite(value) && value >= 0

export function resourceTimingSample(entry: PerformanceResourceTiming): BrowserResourceTimingSample | null {
  if (entry.entryType !== 'resource' || !/^https?:\/\//i.test(entry.name) || !finite(entry.duration)) return null
  const type = entry.initiatorType
  const category = type === 'img' || type === 'image' ? 'image'
    : type === 'fetch' || type === 'xmlhttprequest' ? 'request'
      : type === 'script' ? 'script' : type === 'css' || type === 'link' ? type
        : type === 'font' ? 'font' : 'other'
  // Cross-origin resources without Timing-Allow-Origin hide these timestamps.
  const available = entry.requestStart > 0 && entry.responseStart > 0
    && finite(entry.startTime) && finite(entry.responseEnd)
    && entry.requestStart >= entry.startTime && entry.responseStart >= entry.requestStart
    && entry.responseEnd >= entry.responseStart
  return {
    category,
    waitingMs: available ? round(entry.responseStart - entry.startTime) : null,
    downloadMs: available ? round(entry.responseEnd - entry.responseStart) : null,
    totalMs: round(entry.duration),
  }
}

export function createBrowserResourceTimings(limit = 120) {
  const capacity = Number.isFinite(limit) ? Math.min(120, Math.max(1, Math.floor(limit))) : 120
  const samples: BrowserResourceTimingSample[] = []
  let observer: PerformanceObserver | null = null
  const record = (entry: PerformanceResourceTiming) => {
    const sample = resourceTimingSample(entry)
    if (!sample) return
    samples.push(sample)
    if (samples.length > capacity) samples.splice(0, samples.length - capacity)
  }
  return {
    record,
    snapshot: () => ({ measurementBoundary, samples: samples.map(sample => ({ ...sample })) }),
    clear: () => { samples.length = 0 },
    install(Observer: typeof PerformanceObserver | undefined) {
      if (observer || !Observer) return
      let candidate: PerformanceObserver | null = null
      try {
        candidate = new Observer(list => {
          // Do not retain entries, addresses, request IDs or payloads.
          for (const entry of list.getEntries()) record(entry as PerformanceResourceTiming)
        })
        candidate.observe({ type: 'resource', buffered: true })
        observer = candidate
      } catch { candidate?.disconnect() }
    },
  }
}

// In-memory diagnostics only: no persistence, console output or network transport.
export const browserResourceTimings = createBrowserResourceTimings()
export function installBrowserResourceTimings() {
  browserResourceTimings.install(typeof PerformanceObserver === 'undefined' ? undefined : PerformanceObserver)
}
