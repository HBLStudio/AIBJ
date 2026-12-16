import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import test from 'node:test'

// These children load only the diagnostics module: no service, dotenv or database.
function run(body: string) {
  return spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', `
    import { EventEmitter } from 'node:events';
    import { installRuntimeLifecycle } from './shared/runtime-lifecycle.ts';
    const runtime = installRuntimeLifecycle('api');
    ${body}
  `], {
    cwd: new URL('..', import.meta.url),
    env: { SystemRoot: process.env.SystemRoot, PATH: process.env.PATH, AIBJ_RELEASE_ID: 'synthetic-release' },
    encoding: 'utf8', timeout: 10_000, windowsHide: true,
  })
}

function entries(result: ReturnType<typeof run>) {
  assert.equal(result.error, undefined)
  return result.stderr.trim().split('\n').filter(Boolean).map((line) => JSON.parse(line))
}

test('normal shutdown records one correlated startup, ready, stop and exit', () => {
  const result = run(`runtime.ready(); runtime.stopping('SIGTERM'); runtime.stopped();`)
  assert.equal(result.status, 0)
  const logs = entries(result)
  assert.deepEqual(logs.map((item) => item.event), ['starting', 'ready', 'stopping', 'stopped', 'exit'])
  assert.equal(new Set(logs.map((item) => item.runId)).size, 1)
  assert.ok(logs.every((item) => item.pid > 0 && item.releaseId === 'synthetic-release'))
  assert.equal(logs.at(-1).expected, true)
})

test('a lingering task is reported once without forcing an exit or logging task contents', () => {
  const result = run(`
    const pending = setInterval(() => console.log('synthetic-task-body'), 60_000);
    runtime.stopping('internal');
    runtime.stopped();
    setTimeout(() => clearInterval(pending), 5_200);
  `)
  const logs = entries(result)
  assert.equal(result.status, 0)
  assert.deepEqual(logs.map(entry => entry.event), ['starting', 'stopping', 'stopped', 'exit_pending', 'exit'])
  assert.ok(logs[3].resources.Timeout >= 1)
  assert.doesNotMatch(result.stderr, /synthetic-task-body/)
  assert.equal(logs.at(-1).expected, true)
})

for (const [name, body, origin] of [
  ['uncaught throw', `setImmediate(() => { throw new Error('password=synthetic-secret https://u:synthetic-pass@example.invalid/?token=synthetic-token') });`, 'uncaughtException'],
  ['unhandled rejection', `Promise.reject(new Error('Authorization: Bearer synthetic-token'));`, 'unhandledRejection'],
  ['idle pool error', `const pool = new EventEmitter(); runtime.watchPool(pool, 'business'); pool.emit('error', Object.assign(new Error('database disconnected password=synthetic-secret'), {code:'57P01', client: {password:'synthetic-client'}}));`, 'database_pool_error'],
] as const) {
  test(`${name} leaves redacted evidence and cannot continue a damaged process`, () => {
    const result = run(`runtime.ready(); ${body}; setTimeout(() => console.log('BAD_CONTINUE'), 30);`)
    assert.equal(result.status, 1)
    assert.doesNotMatch(result.stdout + result.stderr, /synthetic-(?:secret|pass|token|client)|BAD_CONTINUE/)
    const logs = entries(result)
    const fatal = logs.find((item) => item.event === 'fatal')
    assert.equal(fatal.origin, origin)
    assert.equal(fatal.phase, 'ready')
    if (origin === 'database_pool_error') assert.equal(fatal.error.code, '57P01')
    assert.equal(logs.at(-1).expected, false)
  })
}

test('startup failure and incomplete shutdown both exit unsuccessfully', () => {
  for (const body of [
    `runtime.phase('configuration'); runtime.startupFailed(new Error('password=synthetic-secret'));`,
    `runtime.ready(); runtime.stopping('internal'); runtime.cleanupFailed('database', new Error('password=synthetic-secret')); runtime.stopped();`,
    `runtime.ready();`,
  ]) {
    const result = run(body)
    assert.equal(result.status, 1)
    assert.doesNotMatch(result.stderr, /synthetic-secret/)
    assert.equal(entries(result).at(-1).exitCode, 1)
  }
})
