import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFile, readdir, mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { pathToFileURL } from 'node:url'

const coreUrl = new URL('./performance/measurement.ts', import.meta.url)
const launcher = new URL('./measure-performance.mjs', import.meta.url)

test('percentiles use nearest rank, preserve zero and reject invalid samples', async () => {
  const { summarize } = await import(coreUrl.href)
  assert.deepEqual(summarize([0, 1, 2, 3, 100]), {
    count: 5, minMs: 0, p50Ms: 2, p95Ms: 100, maxMs: 100, meanMs: 21.2,
  })
  assert.throws(() => summarize([]))
  assert.throws(() => summarize([NaN]))
  assert.throws(() => summarize([-1]))
})

test('runner excludes warmups, records failed attempts and never copies error messages', async () => {
  const { measure } = await import(coreUrl.href)
  let calls = 0
  const result = await measure(1, 4, async () => {
    if (++calls === 3) throw new Error('private-business-text-token')
  })
  assert.equal(calls, 5)
  assert.equal(result.attempts, 4)
  assert.equal(result.successes, 3)
  assert.equal(result.errors, 1)
  assert.equal(result.timing.count, 3)
  assert.equal(JSON.stringify(result).includes('private-business-text-token'), false)
  const warmup = await measure(1, 4, async () => { throw new Error('private'); })
  assert.equal(warmup.warmupErrors, 1)
  assert.equal(warmup.attempts, 0)
  assert.equal(warmup.timing, null)
})

test('launcher allows only bounded sample options and strips connection, loader and credential environment', async () => {
  const { parseOptions, measurementEnvironment } = await import(launcher.href)
  assert.equal(parseOptions([]).rows, 100)
  for (const args of [
    ['--url=https://example.invalid'], ['--database=private'], ['--rows=0'],
    ['--rows=501'], ['--runs=31'], ['--warmups=6'], ['--rows=2', '--rows=3'],
    ['--rows=1e2'], ['--scenario=other'], ['--output=..'],
  ]) assert.throws(() => parseOptions(args))
  const env = measurementEnvironment({
    PATH: 'runtime-path', SystemRoot: 'windows-path', DATABASE_URL: 'private',
    TEST_DATABASE_URL: 'private', PGHOST: 'private', NODE_OPTIONS: '--import private',
    FEISHU_APP_SECRET: 'private', HTTP_PROXY: 'private', BUSINESS_DATA_DIR: 'private',
  })
  assert.equal(env.PATH, 'runtime-path')
  assert.equal(env.NODE_ENV, 'test')
  assert.equal(Object.values(env).includes('private'), false)
})

test('real synthetic workload separates reads and workbook generation and verifies every image row', async (t) => {
  const { runWorkloads } = await import('./performance/workloads.js')
  const directory = await mkdtemp(path.join(os.tmpdir(), 'aibj-perf-unit-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const report = await runWorkloads({ rows: 4, runs: 2, warmups: 1, scenario: 'baseline' }, directory)
  assert.equal(report.ok, true)
  assert.equal(report.database.status, 'not_measured')
  assert.equal(report.database.simulatedDelayMs, 0)
  assert.equal(report.cases.length, 3)
  for (const item of report.cases) {
    assert.equal(item.measurement.attempts, 2)
    assert.equal(item.measurement.errors, 0)
    assert.ok(item.readback)
    assert.ok(item.phases.workbook)
    assert.ok(item.phases.imageRead)
    assert.ok(item.phases.readback)
    assert.equal(item.readback.rows, 4)
    assert.equal(item.readback.columns, 24)
    assert.equal(item.readback.imageRows, item.expectedImages)
    assert.equal(item.phases.workbook.count, 2)
    assert.equal(item.phases.imageRead.count, 2)
    assert.equal(item.phases.readback.count, 2)
  }
  assert.equal(report.cases[0].expectedImages, 0)
  assert.equal(report.cases[1].uniqueImages, 4)
  assert.equal(report.cases[2].uniqueImages, 4)
  for (const route of report.database.routes) {
    assert.ok(route.queryCount >= 5)
    assert.ok(route.maxInFlight > 1)
    assert.equal(route.responseStatus, 200)
    assert.equal('timing' in route, false)
  }
  assert.equal(JSON.stringify(report).includes('SELECT '), false)
})

test('corrupt image fails the real workbook workload and produces no successful sample', async (t) => {
  const { runWorkloads } = await import('./performance/workloads.js')
  const directory = await mkdtemp(path.join(os.tmpdir(), 'aibj-perf-fail-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const report = await runWorkloads({ rows: 2, runs: 1, warmups: 0, scenario: 'broken-image' }, directory)
  assert.equal(report.ok, false)
  assert.equal(report.cases[1].measurement.errors, 1)
  assert.equal(report.cases[1].measurement.successes, 0)
  assert.equal(report.cases[1].measurement.timing, null)
  assert.equal(report.cases[1].phases.workbook, null)
  assert.equal(report.cases[1].failures[0]?.phase, 'workbook')
  assert.equal(report.cases[1].failures[0]?.code, 'image_failed')
})

test('CLI rejects unsafe targets and propagates workload failure without leaking inherited secrets', async () => {
  // The launcher owns a fixed diagnostic directory; no arbitrary service or file target.
  const invalid = spawnSync(process.execPath, [launcher.pathname.replace(/^\/([A-Za-z]:)/, '$1'), '--url=private-business-text-token'], { encoding: 'utf8' })
  assert.notEqual(invalid.status, 0)
  assert.equal((invalid.stdout + invalid.stderr).includes('private-business-text-token'), false)
  const run = spawnSync(process.execPath, [launcher.pathname.replace(/^\/([A-Za-z]:)/, '$1'),
    '--rows=2', '--runs=1', '--warmups=0', '--scenario=broken-image'], {
    encoding: 'utf8', timeout: 60_000,
    env: { ...process.env, DATABASE_URL: 'private-business-text-token', NODE_OPTIONS: '' },
  })
  assert.equal(run.status, 1, run.stderr)
  assert.equal((run.stdout + run.stderr).includes('private-business-text-token'), false)
  const reportPath = run.stdout.trim()
  const report = JSON.parse(await readFile(reportPath, 'utf8'))
  assert.equal(report.ok, false)
  assert.equal(report.database.status, 'not_measured')
  const files = await readdir(path.dirname(reportPath))
  assert.ok(files.includes('report.json'))
  assert.equal(pathToFileURL(reportPath).protocol, 'file:')
})

test('CLI executes from the workspace junction path instead of silently succeeding', () => {
  const run = spawnSync(process.execPath, ['scripts/measure-performance.mjs', '--rows=0'], {
    cwd: process.cwd(), encoding: 'utf8',
  })
  assert.equal(run.status, 1)
  assert.match(run.stderr, /参数无效/)
})
