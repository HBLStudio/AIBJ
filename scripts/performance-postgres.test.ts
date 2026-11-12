import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

test('isolated list database requires a matching nonce, local endpoint and owned cluster', async () => {
  const { validateIsolatedDatabase, intervalUnionMs } = await import('./performance/postgres-workload.js')
  const nonce = 'a'.repeat(24)
  const env = {
    NODE_ENV: 'test', AIBJ_TEST_MODE: '1', AIBJ_PERFORMANCE_NONCE: nonce,
    AIBJ_PERFORMANCE_CLUSTER: path.resolve(os.tmpdir(), 'aibj-perf-pg-example', 'cluster'),
    DATABASE_URL: `postgresql://perf_${nonce}:once@127.0.0.1:59999/aibj_perf_${nonce}`,
  }
  assert.equal(validateIsolatedDatabase(env).nonce, nonce)
  for (const patch of [
    { DATABASE_URL: 'postgresql://formal:private@127.0.0.1:5432/formal' },
    { AIBJ_PERFORMANCE_NONCE: '' }, { NODE_ENV: 'production' },
    { AIBJ_PERFORMANCE_CLUSTER: path.resolve('deploy') },
    { DATABASE_URL: `postgresql://perf_${nonce}:once@external.invalid:59999/aibj_perf_${nonce}` },
  ]) assert.throws(() => validateIsolatedDatabase({ ...env, ...patch }))
  assert.equal(intervalUnionMs([[0, 4], [2, 7], [9, 10]]), 8)
  assert.equal(intervalUnionMs([]), 0)
})

test('isolated database startup failure never migrates or runs query measurements and cleans its own directory', async (t) => {
  const { runIsolatedListMeasurement } = await import('./measure-list-performance.mjs')
  const reportRoot = await mkdtemp(path.join(os.tmpdir(), 'aibj-perf-pg-test-'))
  t.after(() => rm(reportRoot, { recursive: true, force: true }))
  const calls: string[][] = []
  const report = await runIsolatedListMeasurement({
    reportRoot, sourceEnv: { DATABASE_URL: 'postgresql://formal:private/db', NODE_OPTIONS: '--import private' },
    execute: async (_command: unknown, argsInput: unknown, optionsInput?: unknown) => {
      const args = argsInput as string[]
      const options = optionsInput as { env: Record<string, string> }
      calls.push(args)
      assert.equal(Object.values(options.env).some(value => value.includes('formal:private')), false)
      assert.equal(options.env.NODE_OPTIONS, undefined)
      return { ok: !args.includes('start'), status: args.includes('start') ? 1 : 0, output: '' }
    },
  })
  assert.equal(report.ok, false)
  assert.equal(report.cleanup.ok, true)
  assert.equal(calls.some(args => args.some(arg => /migrate\.ts|run-list\.ts/.test(arg))), false)
  assert.equal(calls.filter(args => args.includes('stop')).length, 1)
  assert.equal(JSON.stringify(report).includes('private'), false)
  assert.equal(JSON.parse(await readFile(path.join(report.reportDir, 'cluster.json'), 'utf8')).ok, false)
})
