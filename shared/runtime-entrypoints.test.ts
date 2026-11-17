import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import test from 'node:test'

// Execute the actual entrypoint with import hooks replacing every I/O boundary.
// No dotenv, pg, Fastify server, worker handler, control file or real port loads.
function run(service: 'api' | 'worker', scenario: string) {
  const stubs = {
    '../../shared/load-env.js': '',
    '../../shared/config.js': `export function loadConfig() {
      if (${JSON.stringify(scenario)} === 'configuration-failure') throw new Error('password=synthetic-secret');
      return { DATABASE_URL: ${JSON.stringify(scenario)} === 'no-database' ? '' : 'synthetic-only',
        DB_POOL_MAX: ['budget-one', 'shared-pool-error'].includes(${JSON.stringify(scenario)}) ? 1 : 4,
        API_HOST:'synthetic-only', API_PORT:0,
        WORKER_CONCURRENCY:1, WORKER_POLL_INTERVAL_MS:10, JOB_LEASE_MS:1000 };
    }`,
    '../../shared/db.js': `import { EventEmitter } from 'node:events';
      let count = 0;
      export function createDbPool() {
        const n = ++count;
        const pool = new EventEmitter();
        pool.end = async () => {
          console.log('POOL_END_' + n);
          if (${JSON.stringify(scenario)} === 'listener-pool-end-failure' && n === 2) throw new Error('password=synthetic-secret');
        };
        pool.query = async (sql) => {
          if (sql === 'SELECT 1' && ${JSON.stringify(scenario)} === 'database-probe-failure')
            throw Object.assign(new Error('password=synthetic-secret'), {code:'57P01'});
          return { rows: [], rowCount:0 };
        };
        if (${JSON.stringify(scenario)} === 'pool-fatal' && n === ${service === 'worker' ? 2 : 1})
          setImmediate(() => pool.emit('error', Object.assign(new Error('password=synthetic-secret'), {code:'57P01'}), {password:'synthetic-client'}));
        if (${JSON.stringify(scenario)} === 'shared-pool-error' && n === 1)
          setImmediate(() => { console.log('SHARED_POOL_ERROR'); pool.emit('error', new Error('password=synthetic-secret')) });
        return pool;
      }
      export function createApiDbPools(_connection, max) {
        return { business: createDbPool(), listener: max > 1 ? createDbPool() : null };
      }`,
    './app.js': `export async function buildApp(_config, _pool, hooks) {
      if (${JSON.stringify(scenario)} === 'application-failure') throw new Error('password=synthetic-secret');
      hooks.registerDrain(() => console.log('DRAIN'));
      hooks.registerDrainWait(async () => console.log('DRAIN_WAIT'));
      return { log: {error() {}}, listen: async () => {
        if (${JSON.stringify(scenario)} === 'listen-failure') throw Object.assign(new Error('password=synthetic-secret'), {code:'EADDRINUSE'});
        if (${JSON.stringify(scenario)} === 'startup-stop') process.emit('SIGTERM');
        else if (['normal', 'no-database', 'budget-one', 'shared-pool-error', 'listener-pool-end-failure', 'listener-stop-failure'].includes(${JSON.stringify(scenario)})) setImmediate(() => process.emit('SIGTERM'));
      }, close: async () => { console.log('APP_CLOSE') } };
    }`,
    './design-dev-submission-recovery.js': 'export async function registerDesignDevSubmissionRecovery() {}',
    './feishu-events.js': 'export async function ensureFeishuQuoteEventSubscription() {}',
    './quote-events.js': `export async function listenForWorkspaceEvents() {
      if (${JSON.stringify(scenario)} === 'listener-start-failure') throw new Error('password=synthetic-secret');
      return async () => {
      console.log("WORKSPACE_STOP");
      if (${JSON.stringify(scenario)} === 'listener-stop-failure') throw new Error('password=synthetic-secret');
    } }`,
    './pre-recognition-events.js': 'export async function listenForPreRecognitionEvents() { return async () => console.log("PRE_STOP") }',
    '../../shared/logger.js': 'export function createLogger() { return { info() {}, warn() {}, error() {} } }',
    './job-failure.js': 'export async function persistJobFailure() {}',
    './job-lease.js': 'export async function releaseUnstartedJobLease() {}',
    './job-execution-lock.js': 'export async function withJobExecutionLock() {}',
    './job-lease-heartbeat.js': 'export function startJobLeaseHeartbeat() {}',
    './retry-lifecycle.js': 'export async function notifyRetrySucceeded() {}',
    './job-priority.js': 'export function jobLeasePrioritySql() { return "synthetic" }',
    './job-handlers.js': 'export async function handleJob() { throw new Error("Real jobs must never execute") }',
    '../../api/src/feishu-sync-events.js': 'export async function finalizeInboundJobSyncRecord() {}',
    '../../api/src/contact-sync.js': 'export async function ensureContactSyncSchedule() {}',
    '../../api/src/supplier-roster-duplicates.js': `export async function ensureSupplierDuplicateSchedule() {
      if (${JSON.stringify(scenario)} === 'normal') setImmediate(() => process.emit('SIGTERM'));
    }`,
    '../../api/src/disk-retention.js': 'export async function ensureDiskRetentionSchedule() {}',
    './inbound-transient-retry.js': 'export const TRANSIENT_INBOUND_COOLDOWN_SQL = "true";',
    './inbound-transient-recovery.js': 'export async function recoverTransientInboundReads() { return [] }',
  }
  return spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', `
    import { registerHooks } from 'node:module';
    const stubs = ${JSON.stringify(stubs)};
    registerHooks({resolve(specifier, context, next) {
      if (/\\/(?:api|worker)\\/src\\/index\\.ts$/.test(context.parentURL ?? '') && Object.hasOwn(stubs, specifier))
        return { url: 'data:text/javascript,' + encodeURIComponent(stubs[specifier]), shortCircuit:true };
      return next(specifier, context);
    }});
    await import('./${service}/src/index.ts');
  `], {
    cwd: new URL('..', import.meta.url),
    env: { SystemRoot: process.env.SystemRoot, PATH: process.env.PATH },
    encoding: 'utf8', timeout: 10_000, windowsHide: true,
  })
}

for (const service of ['api', 'worker'] as const) {
  for (const scenario of ['normal', 'configuration-failure', 'pool-fatal',
    ...(service === 'api' ? ['application-failure', 'listen-failure', 'startup-stop', 'listener-stop-failure', 'listener-start-failure', 'no-database', 'budget-one', 'shared-pool-error', 'listener-pool-end-failure'] : ['database-probe-failure']),
  ]) test(`${service} entrypoint: ${scenario}, with synthetic boundaries only`, () => {
    const result = run(service, scenario)
    assert.equal(result.error, undefined)
    const normal = ['normal', 'startup-stop', 'no-database', 'budget-one', 'shared-pool-error'].includes(scenario)
    assert.equal(result.status, normal ? 0 : 1, result.stderr)
    assert.doesNotMatch(result.stdout + result.stderr, /synthetic-(?:secret|client)/)
    const logs = result.stderr.trim().split('\n').map((line) => JSON.parse(line))
    assert.equal(logs[0].event, 'starting')
    assert.equal(logs.at(-1).event, 'exit')
    if (normal) {
      assert.equal(logs.at(-1).expected, true)
      assert.ok(logs.some((item) => item.event === 'stopped'))
      if (scenario === 'no-database') {
        assert.doesNotMatch(result.stdout, /POOL_END|WORKSPACE_STOP/)
        assert.match(result.stdout, /DRAIN[\s\S]*DRAIN_WAIT[\s\S]*APP_CLOSE/)
      } else assert.ok(result.stdout.includes('POOL_END_1'))
      if (service === 'worker') assert.ok(result.stdout.includes('POOL_END_2'))
      if (service === 'api' && ['budget-one', 'shared-pool-error'].includes(scenario)) {
        assert.match(result.stdout, /DRAIN[\s\S]*DRAIN_WAIT[\s\S]*WORKSPACE_STOP[\s\S]*APP_CLOSE[\s\S]*POOL_END_1/)
        assert.doesNotMatch(result.stdout, /POOL_END_2/)
        if (scenario === 'shared-pool-error') assert.match(result.stdout, /SHARED_POOL_ERROR/)
      } else if (service === 'api' && scenario !== 'no-database') assert.match(result.stdout, /DRAIN[\s\S]*DRAIN_WAIT[\s\S]*WORKSPACE_STOP[\s\S]*POOL_END_2[\s\S]*APP_CLOSE[\s\S]*POOL_END_1/)
      if (scenario === 'startup-stop') assert.ok(!logs.some((item) => item.event === 'ready'))
    } else if (scenario === 'listener-stop-failure' || scenario === 'listener-pool-end-failure') {
      assert.match(result.stdout, /WORKSPACE_STOP[\s\S]*POOL_END_2[\s\S]*APP_CLOSE[\s\S]*POOL_END_1/)
      assert.ok(logs.some((item) => item.event === 'cleanup_failed'))
      assert.equal(logs.at(-1).expected, false)
    } else if (scenario === 'pool-fatal') {
      const fatal = logs.find((item) => item.event === 'fatal')
      assert.equal(fatal.origin, 'database_pool_error')
      assert.equal(fatal.pool, service === 'worker' ? 'notification-lock' : 'business')
    } else {
      assert.ok(logs.some((item) => item.event === 'startup_failed'))
      assert.ok(!logs.some((item) => item.event === 'ready'))
      if (scenario === 'database-probe-failure') {
        assert.match(result.stdout, /POOL_END_1[\s\S]*POOL_END_2/)
      }
      if (service === 'api' && ['application-failure', 'listen-failure', 'listener-start-failure'].includes(scenario)) {
        assert.match(result.stdout, /POOL_END_2[\s\S]*POOL_END_1/)
        assert.equal((result.stdout.match(/POOL_END_2/g) ?? []).length, 1)
        assert.equal((result.stdout.match(/POOL_END_1/g) ?? []).length, 1)
      }
    }
  })
}
