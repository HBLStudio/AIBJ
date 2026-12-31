import { spawn } from 'node:child_process'
import { Buffer } from 'node:buffer'
import console from 'node:console'
import { randomBytes } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { appendFile, copyFile, mkdir, mkdtemp, open, rm, writeFile } from 'node:fs/promises'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { clearTimeout, setTimeout } from 'node:timers'
import { fileURLToPath } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const checks = [
  ['migrate', 'migrate.ts'],
  ['schema', 'verify-db.ts'],
  ['migration-behavior', 'verify-migrations.ts'],
  ['quote-save-concurrency', 'verify-quote-save-concurrency.ts'],
  ['quote-copy-idempotency', 'verify-quote-copy-idempotency.ts'],
  ['inactive-session', 'verify-inactive-session.ts'],
  ['feishu-event-idempotency', 'verify-feishu-event-idempotency.ts'],
  ['quote-comment-withdrawal', '../api/src/quote-comment-withdrawal.postgres.test.ts'],
  ['project-owner-quote-cad', '../api/src/public-project-owner.postgres.test.ts'],
  ['document-relationships', '../api/src/document-relationship.postgres.test.ts'],
  ['production-sample-rework', '../api/src/production-order-bulk-mold.postgres.test.ts'],
  ['production-overview-kpi', '../api/src/business-overview-production-kpi.postgres.test.ts'],
  ['production-void-view', '../api/src/production-void-view.postgres.test.ts'],
  ['labor-void-and-export', '../api/src/labor-void.postgres.test.ts'],
  ['production-supplier-draft', '../api/src/production-supplier-draft.postgres.test.ts'],
]

// Deliberately do not import shared/load-env or copy the calling shell's environment.
export function childEnvironment(source, { databaseUrl, dataDir }) {
  const env = {}
  const allowed = new Set(['path', 'systemroot', 'windir', 'comspec', 'pathext', 'temp', 'tmp', 'tmpdir', 'lang', 'lc_all'])
  for (const [key, value] of Object.entries(source)) {
    if (allowed.has(key.toLowerCase()) && value !== undefined) env[key] = value
  }
  return {
    ...env,
    AIBJ_TEST_MODE: '1',
    NODE_ENV: 'test',
    DATABASE_URL: databaseUrl,
    BUSINESS_DATA_DIR: dataDir,
    VERIFY_DB_STRICT_SYNC: '1',
    VERIFY_DB_SUMMARY: '1',
  }
}

function redact(text, secrets) {
  let result = String(text)
  for (const secret of secrets ?? []) {
    if (secret) result = result.replaceAll(secret, '[redacted]')
  }
  return result
    .replace(/postgres(?:ql)?:\/\/[^\s"'<>]+/gi, '[redacted database URL]')
    .replace(/("?(?:cookie|set-cookie|token|authorization)"?\s*:\s*)("(?:\\.|[^"])*"|[^\s,}]+)/gi, '$1"[redacted]"')
}

export async function executeCommand(command, args, { env, timeoutMs = 180000, secrets = [], signal } = {}) {
  const outputDir = await mkdtemp(path.join(os.tmpdir(), 'aibj-db-command-'))
  const handle = await open(path.join(outputDir, 'output.log'), 'w+')
  try {
    // A launched PostgreSQL server can inherit pipes on Windows. File handles let
    // us wait for the launcher itself, without waiting for the server to exit.
    const result = await new Promise((resolve) => {
      const child = spawn(command, args, {
        cwd: repoRoot, env, windowsHide: true, stdio: ['ignore', handle.fd, handle.fd],
      })
      let timedOut = false
      let aborted = false
      let spawnError
      child.on('error', (error) => { spawnError = error.code ?? 'spawn failed' })
      const abort = () => { aborted = true; child.kill('SIGKILL') }
      signal?.addEventListener('abort', abort, { once: true })
      if (signal?.aborted) abort()
      const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL') }, timeoutMs)
      child.on('close', (status, exitSignal) => {
        clearTimeout(timer)
        signal?.removeEventListener('abort', abort)
        resolve({
          ok: status === 0 && !timedOut && !aborted && !spawnError,
          status, signal: exitSignal, timedOut, aborted, spawnError,
        })
      })
    })
    const { size } = await handle.stat()
    const buffer = Buffer.alloc(Math.min(size, 2 * 1024 * 1024))
    await handle.read(buffer, 0, buffer.length, Math.max(0, size - buffer.length))
    return { ...result, output: redact(`${buffer.toString()}${result.spawnError ? `\n${result.spawnError}\n` : ''}`, secrets) }
  } finally {
    await handle.close()
    await rm(outputDir, { recursive: true, force: true })
  }
}

async function unusedPort() {
  const server = net.createServer()
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const port = server.address().port
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))
  // A bind race causes pg_ctl start to fail; never connect after a failed start.
  return port
}

export async function runIsolatedSuite({
  pgBin = '', reportRoot = path.join(repoRoot, '.tmp', 'isolated-db-special'),
  sourceEnv = process.env, execute = executeCommand, signal, additionalChecks = [],
} = {}) {
  const runId = `aibj-ci-${Date.now()}-${randomBytes(6).toString('hex')}`
  const reportDir = path.resolve(reportRoot, runId)
  await mkdir(reportDir, { recursive: true })
  const report = {
    runId, reportDir, startedAt: new Date().toISOString(),
    commit: sourceEnv.GITHUB_SHA ?? null, ok: false, steps: [],
    cleanup: { ok: false },
  }
  let ownedRoot
  let startAttempted = false
  let stopConfirmed = false
  let env
  const password = randomBytes(24).toString('hex')
  const executable = (name) => path.join(pgBin, `${name}${process.platform === 'win32' ? '.exe' : ''}`)
  async function step(name, command, args, { cleanup = false } = {}) {
    const started = Date.now()
    const result = await execute(command, args, {
      env: name === 'create-database' ? { ...env, PGPASSWORD: password } : env,
      timeoutMs: name === 'initdb' ? 60000 : 180000,
      secrets: [password], signal: cleanup ? undefined : signal,
    })
    const log = `${String(report.steps.length + 1).padStart(2, '0')}-${name}.log`
    await writeFile(path.join(reportDir, log), redact(result.output, [password]), 'utf8')
    const entry = { name, ok: result.ok, status: result.status, signal: result.signal, timedOut: result.timedOut, durationMs: Date.now() - started, log }
    if (!cleanup) report.steps.push(entry)
    if (!result.ok) throw new Error(`${name} failed; see ${log}`)
    return entry
  }
  async function cleanupOwnedCluster() {
    if (startAttempted) {
      try {
        await step('stop-postgres', executable('pg_ctl'), ['-D', report.clusterDir, '-w', '-t', '30', '-m', 'fast', 'stop'], { cleanup: true })
        stopConfirmed = true
      } catch (error) {
        // A failed startup may never have launched a server. Status 3 means not running.
        const status = await execute(executable('pg_ctl'), ['-D', report.clusterDir, 'status'], { env, timeoutMs: 10000, secrets: [password] })
        if (status.status !== 3) throw error
        stopConfirmed = true
      }
    }
    if (ownedRoot) {
      await copyFile(path.join(ownedRoot, 'postgres.log'), path.join(reportDir, 'postgres.log')).catch((error) => {
        if (error.code !== 'ENOENT') throw error
      })
      // Only the absolute directory returned by mkdtemp is eligible for removal.
      const relative = path.relative(os.tmpdir(), ownedRoot)
      if (relative.includes(path.sep) || !relative.startsWith('aibj-db-special-')) throw new Error('Unsafe cleanup path')
      if (startAttempted && !stopConfirmed) throw new Error('PostgreSQL shutdown not confirmed')
      await rm(ownedRoot, { recursive: true, force: true })
    }
  }
  try {
    ownedRoot = await mkdtemp(path.join(os.tmpdir(), 'aibj-db-special-'))
    report.clusterDir = path.join(ownedRoot, 'cluster')
    await mkdir(report.clusterDir)
    report.database = `aibj_ci_${randomBytes(8).toString('hex')}`
    const user = `ci_${randomBytes(8).toString('hex')}`
    const port = await unusedPort()
    report.port = port
    const databaseUrl = `postgresql://${user}:${password}@127.0.0.1:${port}/${report.database}`
    env = childEnvironment(sourceEnv, { databaseUrl, dataDir: path.join(ownedRoot, 'business-data') })
    env.VERIFY_DB_REPORT_PATH = path.join(reportDir, 'schema-report.json')
    env.VERIFY_DB_COMMIT_SHA = report.commit ?? ''
    if (sourceEnv.AIBJ_SRM_LINK_REPO) env.AIBJ_SRM_LINK_REPO = sourceEnv.AIBJ_SRM_LINK_REPO
    const passwordFile = path.join(ownedRoot, 'init-password')
    await writeFile(passwordFile, password, { mode: 0o600 })
    await step('initdb', executable('initdb'), ['-D', report.clusterDir, '-U', user, '--pwfile', passwordFile, '--auth=scram-sha-256', '--encoding=UTF8', '--locale=C'])
    await rm(passwordFile)
    await appendFile(path.join(report.clusterDir, 'postgresql.conf'),
      `\nport = ${port}\nlisten_addresses = '127.0.0.1'\nunix_socket_directories = ''\nmax_connections = 24\n`, 'utf8')
    startAttempted = true
    await step('start-postgres', executable('pg_ctl'), ['-D', report.clusterDir, '-l', path.join(ownedRoot, 'postgres.log'), '-w', '-t', '30', 'start'])
    // createdb authenticates only to the cluster we have just successfully started.
    await step('create-database', executable('createdb'), ['-h', '127.0.0.1', '-p', String(port), '-U', user, '--maintenance-db=postgres', report.database])
    for (const [name, file] of [...checks, ...additionalChecks]) {
      if (signal?.aborted) throw new Error('Interrupted before next verifier')
      await step(name, process.execPath, ['--import', 'tsx', path.join(repoRoot, 'scripts', file)])
    }
    report.ok = true
  } catch (error) {
    report.error = redact(error.message, [password])
  } finally {
    try {
      await cleanupOwnedCluster()
      report.cleanup = { ok: true }
    } catch (error) {
      report.ok = false
      report.cleanup = { ok: false, error: redact(error.message, [password]), retainedPath: ownedRoot }
    }
    report.finishedAt = new Date().toISOString()
    await writeFile(path.join(reportDir, 'summary.json'), `${JSON.stringify(report, null, 2)}\n`)
  }
  return report
}

async function main() {
  const args = process.argv.slice(2)
  const options = { pgBin: process.env.AIBJ_DB_SPECIAL_PG_BIN ?? '' }
  for (let i = 0; i < args.length; i += 2) {
    if (!['--pg-bin', '--report-dir'].includes(args[i]) || !args[i + 1] || args[i + 1].startsWith('--')) {
      throw new Error('Usage: node scripts/isolated-db-special.mjs [--pg-bin DIR] [--report-dir DIR]')
    }
    options[args[i] === '--pg-bin' ? 'pgBin' : 'reportRoot'] = args[i + 1]
  }
  const controller = new globalThis.AbortController()
  const interrupt = () => controller.abort()
  process.once('SIGINT', interrupt)
  process.once('SIGTERM', interrupt)
  try {
    const report = await runIsolatedSuite({ ...options, signal: controller.signal })
    console.info(JSON.stringify({ ok: report.ok, reportDir: report.reportDir, cleanup: report.cleanup, error: report.error }))
    process.exitCode = report.ok ? 0 : 1
  } finally {
    process.removeListener('SIGINT', interrupt)
    process.removeListener('SIGTERM', interrupt)
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main().catch((error) => { console.error(error.message); process.exitCode = 1 })
}
