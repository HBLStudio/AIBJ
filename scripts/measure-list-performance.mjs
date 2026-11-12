import { randomBytes } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { appendFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath, URL } from 'node:url'
import { childEnvironment, executeCommand } from './isolated-db-special.mjs'
import { parseOptions } from './measure-performance.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const defaultBin = process.platform === 'win32' ? 'C:/Program Files/PostgreSQL/17/bin' : ''

async function unusedPort() {
  const server = net.createServer()
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const port = server.address().port
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
  return port
}

export async function runIsolatedListMeasurement({
  pgBin = defaultBin, reportRoot = path.join(root, '.tmp/optimization-performance-20261112'),
  sourceEnv = process.env, execute = executeCommand, args = [], signal,
} = {}) {
  const options = parseOptions(args)
  if (options.scenario !== 'baseline') throw new Error('invalid_options')
  await mkdir(reportRoot, { recursive: true })
  const reportDir = await mkdtemp(path.join(reportRoot, 'list-run-'))
  const report = { ok: false, reportDir, options, steps: [], cleanup: { ok: false } }
  let owned
  let cluster
  let env
  let startAttempted = false
  const nonce = randomBytes(12).toString('hex')
  const password = randomBytes(24).toString('hex')
  const executable = name => path.join(pgBin, `${name}${process.platform === 'win32' ? '.exe' : ''}`)
  async function step(name, command, commandArgs, extraEnv = {}, cleanup = false) {
    const start = Date.now()
    const result = await execute(command, commandArgs, {
      env: { ...env, ...extraEnv }, secrets: [password], signal: cleanup ? undefined : signal,
      timeoutMs: name === 'measure' ? 180000 : 60000,
    })
    report.steps.push({ name, ok: result.ok, durationMs: Date.now() - start, status: result.status })
    if (!result.ok) throw new Error(name)
  }
  async function cleanupOwned() {
    if (startAttempted) {
      try { await step('stop', executable('pg_ctl'), ['-D', cluster, '-w', '-t', '30', '-m', 'fast', 'stop'], {}, true) }
      catch {
        const status = await execute(executable('pg_ctl'), ['-D', cluster, 'status'], { env, secrets: [password], timeoutMs: 10000 })
        if (status.status !== 3) throw new Error('shutdown_unconfirmed')
      }
    }
    if (owned) {
      const relative = path.relative(os.tmpdir(), owned)
      if (relative.includes(path.sep) || !relative.startsWith('aibj-perf-pg-')) throw new Error('unsafe_cleanup')
      await rm(owned, { recursive: true, force: true })
    }
  }
  try {
    owned = await mkdtemp(path.join(os.tmpdir(), 'aibj-perf-pg-'))
    cluster = path.join(owned, 'cluster')
    await mkdir(cluster)
    const database = `aibj_perf_${nonce}`
    const user = `perf_${nonce}`
    const port = await unusedPort()
    env = childEnvironment(sourceEnv, {
      databaseUrl: `postgresql://${user}:${password}@127.0.0.1:${port}/${database}`,
      dataDir: path.join(owned, 'business-data'),
    })
    Object.assign(env, {
      AIBJ_PERFORMANCE_NONCE: nonce, AIBJ_PERFORMANCE_CLUSTER: cluster,
      AIBJ_PERFORMANCE_REPORT: path.join(reportDir, 'report.json'),
    })
    const passwordFile = path.join(owned, 'password')
    await writeFile(passwordFile, password, { mode: 0o600 })
    await step('initdb', executable('initdb'), [
      '-D', cluster, '-U', user, '--pwfile', passwordFile,
      '--auth=scram-sha-256', '--encoding=UTF8', '--locale=C',
    ])
    await rm(passwordFile)
    await appendFile(path.join(cluster, 'postgresql.conf'),
      `\nport=${port}\nlisten_addresses='127.0.0.1'\nunix_socket_directories=''\nmax_connections=24\n`)
    startAttempted = true
    await step('start', executable('pg_ctl'), ['-D', cluster, '-l', path.join(owned, 'postgres.log'), '-w', '-t', '30', 'start'])
    await step('createdb', executable('createdb'), [
      '-h', '127.0.0.1', '-p', String(port), '-U', user, '--maintenance-db=postgres', database,
    ], { PGPASSWORD: password })
    await step('migrate', process.execPath, ['--import', 'tsx', path.join(root, 'scripts/migrate.ts')])
    await step('measure', process.execPath, ['--import', 'tsx', path.join(root, 'scripts/performance/run-list.ts'), ...args])
    report.ok = true
  } catch {
    report.error = report.steps.at(-1)?.ok === false ? report.steps.at(-1).name : 'setup'
  } finally {
    try {
      await cleanupOwned()
      report.cleanup.ok = true
    } catch {
      report.ok = false
      report.cleanup = { ok: false, retainedPath: owned }
    }
    await writeFile(path.join(reportDir, 'cluster.json'), JSON.stringify(report, null, 2), { flag: 'wx' })
  }
  return report
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const controller = new globalThis.AbortController()
  const interrupt = () => controller.abort()
  process.once('SIGINT', interrupt)
  process.once('SIGTERM', interrupt)
  try {
    const args = process.argv.slice(2)
    const bin = args.find(arg => arg.startsWith('--pg-bin='))
    if (args.filter(arg => arg.startsWith('--pg-bin=')).length > 1) throw new Error('invalid_options')
    const result = await runIsolatedListMeasurement({
      pgBin: bin ? bin.slice('--pg-bin='.length) : defaultBin,
      args: args.filter(arg => arg !== bin), signal: controller.signal,
    })
    process.stdout.write(`${path.join(result.reportDir, 'cluster.json')}\n`)
    process.exitCode = result.ok ? 0 : 1
  } catch {
    process.stderr.write('隔离列表测量未完成；仅支持样本参数和本机PostgreSQL程序目录。\n')
    process.exitCode = 1
  } finally {
    process.removeListener('SIGINT', interrupt)
    process.removeListener('SIGTERM', interrupt)
  }
}
