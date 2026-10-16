import { randomBytes } from 'node:crypto'
import { chmod, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { Client } from 'pg'

const host = '127.0.0.1'
const port = Number(process.env.AIBJ_BOOTSTRAP_PORT ?? '55432')
const databaseName = 'aibj'
const roleName = 'aibj_app'
const adminPassword = process.env.AIBJ_BOOTSTRAP_PASSWORD
const envPath = path.resolve('.env')

if (!adminPassword) throw new Error('AIBJ_BOOTSTRAP_PASSWORD is required.')

const appPassword = randomBytes(32).toString('base64url')

function sqlLiteral(value: string): string {
  return `'${value.replaceAll("'", "''")}'`
}

const admin = new Client({ host, port, user: 'postgres', password: adminPassword, database: 'postgres' })
await admin.connect()

try {
  const env = [
    'NODE_ENV=development',
    'API_HOST=127.0.0.1',
    'API_PORT=8791',
    `DATABASE_URL=postgresql://${roleName}:${appPassword}@${host}:${port}/${databaseName}`,
    `AIBJ_ADMIN_DATABASE_URL=postgresql://postgres:${adminPassword}@${host}:${port}/postgres`,
    'PUBLIC_BASE_URL=https://replace-with-your-frp-domain.example',
    'BUSINESS_DATA_DIR=./data',
    'WORKER_POLL_INTERVAL_MS=2000',
    'WORKER_CONCURRENCY=2',
    '',
  ].join('\n')
  await writeFile(envPath, env, { encoding: 'utf8', flag: 'wx' })
  await chmod(envPath, 0o600)

  const role = await admin.query<{ exists: boolean }>(
    'SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = $1) AS exists',
    [roleName],
  )
  const roleStatement = `${role.rows[0]?.exists ? 'ALTER ROLE' : 'CREATE ROLE'} ${roleName} LOGIN PASSWORD ${sqlLiteral(appPassword)}`
  await admin.query(roleStatement)

  const database = await admin.query<{ exists: boolean }>(
    'SELECT EXISTS (SELECT 1 FROM pg_database WHERE datname = $1) AS exists',
    [databaseName],
  )
  if (!database.rows[0]?.exists) {
    await admin.query(`CREATE DATABASE ${databaseName} OWNER ${roleName}`)
  }
} finally {
  await admin.end()
}

console.info('Created the new local AIBJ database and ignored .env configuration.')
