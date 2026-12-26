import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
// Keep the caller's spelling: this workspace may be reached through a Windows junction.
const runner = path.join(process.cwd(), 'scripts/isolated-db-special.mjs')

test('missing PostgreSQL tools fail closed and archive failure without using inherited database', async () => {
  const reportRoot = await mkdtemp(path.join(os.tmpdir(), 'aibj-special-test-'))
  try {
    const parentEnv = { ...process.env, DATABASE_URL: 'postgresql://production:secret@localhost:55432/aibj' }
    delete parentEnv.NODE_OPTIONS
    const result = spawnSync(process.execPath, [runner, '--pg-bin', path.join(reportRoot, 'missing'), '--report-dir', reportRoot], {
      cwd: root,
      encoding: 'utf8',
      env: parentEnv,
    })
    assert.notEqual(result.status, 0)
    assert.doesNotMatch(result.stdout + result.stderr, /production:secret|55432/)
    const { readdir } = await import('node:fs/promises')
    const dirs = await readdir(reportRoot)
    assert.equal(dirs.length, 1, 'must archive a failed run even before PostgreSQL starts')
    const report = JSON.parse(await readFile(path.join(reportRoot, dirs[0], 'summary.json'), 'utf8'))
    assert.equal(report.ok, false)
    assert.equal(report.cleanup.ok, true)
    assert.equal(report.steps[0].name, 'initdb')
    assert.equal(report.steps[0].ok, false)
    assert.ok(report.steps[0].log)
    assert.doesNotMatch(JSON.stringify(report), /production:secret|55432/)
  } finally {
    await rm(reportRoot, { recursive: true, force: true })
  }
})

test('child environment excludes inherited credentials, dotenv overrides and database options', async () => {
  const { childEnvironment } = await import('./isolated-db-special.mjs')
  const env = childEnvironment({
    PATH: process.env.PATH,
    SystemRoot: process.env.SystemRoot,
    DATABASE_URL: 'postgresql://formal/db',
    PGHOST: 'formal', PGOPTIONS: '-c search_path=formal',
    NODE_OPTIONS: '--import=./danger.mjs',
    AIBJ_PROCESS_OWNED_ENV: 'DATABASE_URL',
    FEISHU_APP_SECRET: 'formal-secret', PUBLIC_QUOTE_API_TOKENS: 'formal-token',
    HTTPS_PROXY: 'http://proxy', WORKER_STOP_FILE: 'formal-stop',
  }, { databaseUrl: 'postgresql://ci:once@127.0.0.1:59991/aibj_ci_test', dataDir: '/isolated/data' })
  assert.equal(env.DATABASE_URL, 'postgresql://ci:once@127.0.0.1:59991/aibj_ci_test')
  assert.equal(env.AIBJ_TEST_MODE, '1')
  assert.equal(env.NODE_ENV, 'test')
  assert.equal(env.BUSINESS_DATA_DIR, '/isolated/data')
  for (const key of ['PGHOST', 'PGOPTIONS', 'NODE_OPTIONS', 'FEISHU_APP_SECRET', 'PUBLIC_QUOTE_API_TOKENS', 'AIBJ_PROCESS_OWNED_ENV', 'HTTPS_PROXY', 'WORKER_STOP_FILE']) {
    assert.equal(env[key], undefined, key)
  }
})

test('a failed verifier stops later checks, archives evidence and shuts down only the owned cluster', async () => {
  const { runIsolatedSuite } = await import('./isolated-db-special.mjs')
  const reportRoot = await mkdtemp(path.join(os.tmpdir(), 'aibj-special-test-'))
  const calls = []
  try {
    const report = await runIsolatedSuite({
      pgBin: '/test-postgres', reportRoot, sourceEnv: {},
      execute: async (command, args, options) => {
        calls.push({ command, args, env: options.env })
        const failing = args.some((arg) => arg.endsWith('verify-quote-copy-idempotency.ts'))
        return { ok: !failing, status: failing ? 9 : 0, signal: null, timedOut: false, output: failing ? 'copy side effects duplicated' : 'ok' }
      },
    })
    assert.equal(report.ok, false)
    assert.equal(report.steps.at(-1).name, 'quote-copy-idempotency')
    assert.equal(report.steps.at(-1).status, 9)
    assert.equal(report.cleanup.ok, true)
    assert.equal(calls.at(-1).args.includes('stop'), true)
    assert.equal(calls.filter((call) => call.args.includes('stop')).length, 1)
    assert.equal(calls.some((call) => call.args.some((arg) => arg.endsWith('verify-inactive-session.ts'))), false)
    assert.match(await readFile(path.join(report.reportDir, report.steps.at(-1).log), 'utf8'), /copy side effects duplicated/)
    await assert.rejects(readFile(path.join(report.clusterDir, 'postgresql.conf')), { code: 'ENOENT' })
  } finally {
    await rm(reportRoot, { recursive: true, force: true })
  }
})

test('cleanup failure changes success into failure and retains the owned path for recovery', async () => {
  const { runIsolatedSuite } = await import('./isolated-db-special.mjs')
  const reportRoot = await mkdtemp(path.join(os.tmpdir(), 'aibj-special-test-'))
  let clusterDir
  try {
    const report = await runIsolatedSuite({
      pgBin: '/test-postgres', reportRoot, sourceEnv: {},
      execute: async (_command, args) => ({
        ok: !args.includes('stop'), status: args.includes('stop') ? 1 : 0, signal: null, timedOut: false, output: 'fixture',
      }),
    })
    clusterDir = report.clusterDir
    assert.equal(report.ok, false)
    assert.equal(report.cleanup.ok, false)
    assert.equal(report.cleanup.retainedPath, path.dirname(clusterDir))
    assert.equal(report.steps.length, 17)
    assert.equal(report.steps.at(-4)?.name, 'production-sample-rework')
    assert.equal(report.steps.at(-3)?.name, 'production-overview-kpi')
    assert.equal(report.steps.at(-2)?.name, 'production-void-view')
    assert.equal(report.steps.at(-1)?.name, 'production-supplier-draft')
    assert.equal(report.steps.every((step) => step.ok), true)
  } finally {
    if (clusterDir) await rm(path.dirname(clusterDir), { recursive: true, force: true })
    await rm(reportRoot, { recursive: true, force: true })
  }
})

test('timed out child exits before its failure is returned and output is redacted', async () => {
  const { executeCommand } = await import('./isolated-db-special.mjs')
  const logged = await executeCommand(process.execPath, ['-e', "console.log('one-time-secret postgresql://user:password@127.0.0.1/db')"], {
    env: {}, secrets: ['one-time-secret'],
  })
  assert.equal(logged.ok, true)
  assert.match(logged.output, /\[redacted\]/)
  assert.doesNotMatch(logged.output, /one-time-secret|user:password/)
  const result = await executeCommand(process.execPath, ['-e', "console.log('one-time-secret'); setInterval(() => {}, 1000)"], {
    env: {}, timeoutMs: 250, secrets: ['one-time-secret'],
  })
  assert.equal(result.ok, false)
  assert.equal(result.timedOut, true)
  assert.doesNotMatch(result.output, /one-time-secret/)
})

test('successful launcher does not wait for a descendant to release inherited output handles', async () => {
  const { executeCommand } = await import('./isolated-db-special.mjs')
  const result = await executeCommand(process.execPath, ['-e',
    "const {spawn}=require('node:child_process'); const child=spawn(process.execPath,['-e','setTimeout(()=>{},10000)'],{stdio:'inherit',detached:true,windowsHide:true}); child.unref()",
  // Allow cold Node startup under concurrent checks. The descendant outlives
  // this deadline, so a regression that waits for its output still fails.
  ], { env: {}, timeoutMs: 5000 })
  assert.equal(result.ok, true)
  assert.equal(result.timedOut, false)
})

test('failed owned server startup never opens a database connection or runs migrations', async () => {
  const { runIsolatedSuite } = await import('./isolated-db-special.mjs')
  const reportRoot = await mkdtemp(path.join(os.tmpdir(), 'aibj-special-test-'))
  const calls = []
  try {
    const report = await runIsolatedSuite({
      reportRoot, sourceEnv: { DATABASE_URL: 'postgresql://formal/db' },
      execute: async (command, args) => {
        calls.push({ command, args })
        return { ok: !args.includes('start'), status: args.includes('start') ? 1 : 0, output: 'fixture', signal: null, timedOut: false }
      },
    })
    assert.equal(report.ok, false)
    assert.equal(report.cleanup.ok, true)
    assert.deepEqual(report.steps.map((step) => step.name), ['initdb', 'start-postgres'])
    assert.equal(calls.some((call) => /createdb/.test(call.command)), false)
    assert.equal(calls.some((call) => call.args.includes('--import')), false)
  } finally {
    await rm(reportRoot, { recursive: true, force: true })
  }
})
