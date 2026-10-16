import { randomBytes } from 'node:crypto'
import { chmod, readFile, writeFile } from 'node:fs/promises'
import { parse } from 'dotenv'
import { Client } from 'pg'

const envPath = '.env'
const current = parse(await readFile(envPath, 'utf8'))
const adminUrl = current.AIBJ_ADMIN_DATABASE_URL
if (!adminUrl) throw new Error('AIBJ_ADMIN_DATABASE_URL is required.')

const appPassword = randomBytes(32).toString('base64url')
const adminPassword = randomBytes(32).toString('base64url')
const sqlLiteral = (value: string) => `'${value.replaceAll("'", "''")}'`
const client = new Client({ connectionString: adminUrl })
await client.connect()
try {
  await client.query(`ALTER ROLE aibj_app LOGIN PASSWORD ${sqlLiteral(appPassword)}`)
  await client.query(`ALTER ROLE postgres LOGIN PASSWORD ${sqlLiteral(adminPassword)}`)
} finally {
  await client.end()
}

const port = new URL(current.DATABASE_URL ?? adminUrl).port || '55432'
const next = [
  'NODE_ENV=development',
  'API_HOST=127.0.0.1',
  'API_PORT=8791',
  `DATABASE_URL=postgresql://aibj_app:${appPassword}@127.0.0.1:${port}/aibj`,
  `AIBJ_ADMIN_DATABASE_URL=postgresql://postgres:${adminPassword}@127.0.0.1:${port}/postgres`,
  `PUBLIC_BASE_URL=${current.PUBLIC_BASE_URL ?? 'https://replace-with-your-frp-domain.example'}`,
  `BUSINESS_DATA_DIR=${current.BUSINESS_DATA_DIR ?? './data'}`,
  `WORKER_POLL_INTERVAL_MS=${current.WORKER_POLL_INTERVAL_MS ?? '2000'}`,
  `WORKER_CONCURRENCY=${current.WORKER_CONCURRENCY ?? '2'}`,
  '',
].join('\n')
await writeFile(envPath, next, { encoding: 'utf8' })
await chmod(envPath, 0o600)
console.info('Rotated local AIBJ database credentials.')
