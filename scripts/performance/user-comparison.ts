import { isDeepStrictEqual } from 'node:util'

type TimingReport = {
  schemaVersion: number
  ok: boolean
  settings: object
  scenarios: { name: string; timing: { count: number; p50Ms: number } }[]
}

export function compareTimings(previous: TimingReport, current: TimingReport) {
  if (!previous.ok || previous.schemaVersion !== current.schemaVersion || !isDeepStrictEqual(previous.settings, current.settings)
    || !Array.isArray(previous.scenarios) || previous.scenarios.length !== current.scenarios.length) {
    throw new Error('两次报告的样本、浏览器或运行环境不同，无法比较。')
  }
  return current.scenarios.map(scenario => {
    const before = previous.scenarios.filter(item => item?.name === scenario.name)
    const timing = before[0]?.timing
    if (before.length !== 1 || !timing || timing.count !== scenario.timing.count || !Number.isFinite(timing.p50Ms) || timing.p50Ms <= 0) {
      throw new Error('上次报告缺少有效的场景耗时。')
    }
    const delta = scenario.timing.p50Ms - timing.p50Ms
    const ratio = delta / timing.p50Ms
    return { name: scenario.name, deltaMs: Number(delta.toFixed(3)), changePercent: Number((ratio * 100).toFixed(1)), slower: delta >= 50 && ratio >= 0.2 }
  })
}
