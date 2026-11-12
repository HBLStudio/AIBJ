import { performance } from 'node:perf_hooks'

export function summarize(values: number[]) {
  if (!values.length || values.some(value => !Number.isFinite(value) || value < 0)) throw new Error('invalid_samples')
  const sorted = [...values].sort((a, b) => a - b)
  const round = (value: number) => Number(value.toFixed(3))
  return {
    count: sorted.length,
    minMs: round(sorted[0]!),
    p50Ms: round(sorted[Math.ceil(sorted.length * 0.5) - 1]!),
    p95Ms: round(sorted[Math.ceil(sorted.length * 0.95) - 1]!),
    maxMs: round(sorted.at(-1)!),
    meanMs: round(sorted.reduce((sum, value) => sum + value, 0) / sorted.length),
  }
}

export async function measure(warmups: number, runs: number, operation: () => Promise<void>) {
  const samplesMs: number[] = []
  let attempts = 0
  let errors = 0
  let warmupErrors = 0
  for (let i = 0; i < warmups; i++) {
    try { await operation() } catch { warmupErrors++; break }
  }
  if (!warmupErrors) {
    for (let i = 0; i < runs; i++) {
      attempts++
      const start = performance.now()
      try {
        await operation()
        samplesMs.push(performance.now() - start)
      } catch { errors++ }
    }
  }
  return {
    attempts, successes: samplesMs.length, errors, warmupErrors,
    samplesMs: samplesMs.map(value => Number(value.toFixed(3))),
    timing: samplesMs.length ? summarize(samplesMs) : null,
  }
}

export async function timed<T>(operation: () => Promise<T>) {
  const start = performance.now()
  const value = await operation()
  return { value, ms: performance.now() - start }
}
