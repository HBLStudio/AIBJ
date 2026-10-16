import '../shared/load-env.js'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { Client } from 'pg'

if (process.env.AIBJ_ALLOW_MIGRATION_SAFETY_PROBE !== '1') {
  throw new Error('Set AIBJ_ALLOW_MIGRATION_SAFETY_PROBE=1 to run the isolated migration safety probe.')
}
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required.')

const root = path.resolve(import.meta.dirname, '..')
const schema = `aibj_migration_safety_${randomUUID().replaceAll('-', '')}`
const holder = new Client({ connectionString: process.env.DATABASE_URL })
const migrateEntry = path.join(root, 'scripts', 'migrate.ts')

function runMigration() {
  return new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
    const child = spawn(process.execPath, ['node_modules/tsx/dist/cli.mjs', migrateEntry], {
      cwd: root,
      env: { ...process.env, AIBJ_MIGRATION_SCHEMA: schema, NODE_ENV: 'test' },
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
  await holder.query(`CREATE SCHEMA "${schema}"`)
  await holder.query(`SET search_path TO "${schema}", public`)
  await holder.query('CREATE TABLE users (id integer PRIMARY KEY)')
  const result = await runMigration()
  const output = `${result.stdout}\n${result.stderr}`
  if (result.code === 0 || !output.includes('Migration ledger is empty but business tables already exist: users.')) {
    throw new Error(`Migration did not fail closed on ledger/schema mismatch: ${JSON.stringify(result)}`)
  }
  console.info(JSON.stringify({ ok: true, schema, exitCode: result.code }))
} finally {
  await holder.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`).catch(() => undefined)
  await holder.end().catch(() => undefined)
}
