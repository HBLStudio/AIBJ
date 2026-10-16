import '../shared/load-env.js'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readdir } from 'node:fs/promises'
import path from 'node:path'
import { Client } from 'pg'

if (process.env.AIBJ_ALLOW_MIGRATION_CONCURRENCY_PROBE !== '1') {
  throw new Error('Set AIBJ_ALLOW_MIGRATION_CONCURRENCY_PROBE=1 to run the isolated migration concurrency probe.')
}
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required.')

const root = path.resolve(import.meta.dirname, '..')
const schema = `aibj_migration_concurrency_${randomUUID().replaceAll('-', '')}`
const migrationCount = (await readdir(path.join(root, 'db', 'migrations'))).filter((name) => name.endsWith('.sql')).length
const holder = new Client({ connectionString: process.env.DATABASE_URL })
const migrateEntry = path.join(root, 'scripts', 'migrate.ts')

function runMigration(timeoutMs: number) {
  return new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
    const child = spawn(process.execPath, ['node_modules/tsx/dist/cli.mjs', migrateEntry], {
      cwd: root,
      env: {
        ...process.env,
        AIBJ_MIGRATION_SCHEMA: schema,
        AIBJ_MIGRATION_LOCK_TIMEOUT_MS: String(timeoutMs),
        NODE_ENV: 'test',
      },
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk) => { stdout += chunk })
    child.stderr.on('data', (chunk) => { stderr += chunk })
    child.once('error', reject)
    child.once('close', (code) => resolve({ code, stdout, stderr }))
  })
}

try {
  await holder.connect()
  await holder.query("SELECT pg_advisory_lock(hashtextextended('aibj.schema_migrations', 0))")

  const blocked = await runMigration(1000)
  if (blocked.code === 0 || !`${blocked.stdout}\n${blocked.stderr}`.includes('Could not acquire migration advisory lock within 1000ms.')) {
    throw new Error(`Migration did not fail closed on lock contention: ${JSON.stringify(blocked)}`)
  }

  await holder.query("SELECT pg_advisory_unlock(hashtextextended('aibj.schema_migrations', 0))")
  const completed = await runMigration(5000)
  if (completed.code !== 0) {
    throw new Error(`Migration did not complete after lock release: ${completed.stdout}\n${completed.stderr}`)
  }

  const result = await holder.query<{ count: string }>(`SELECT count(*)::text AS count FROM "${schema}".schema_migrations`)
  if (Number(result.rows[0]?.count) !== migrationCount) {
    throw new Error(`Expected ${migrationCount} migrations, found ${result.rows[0]?.count ?? 'none'}.`)
  }
  console.info(JSON.stringify({ ok: true, schema, migrationCount, blockedExitCode: blocked.code, completedExitCode: completed.code }))
} finally {
  await holder.query("SELECT pg_advisory_unlock(hashtextextended('aibj.schema_migrations', 0))").catch(() => undefined)
  await holder.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`).catch(() => undefined)
  await holder.end().catch(() => undefined)
}
