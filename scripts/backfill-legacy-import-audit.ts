import '../shared/load-env.js'
import { Pool } from 'pg'
import { backfillLegacyImportAudits, loadLegacyImportActor } from '../api/src/legacy-import-audit.js'

const args = process.argv.slice(2)
const apply = args.includes('--apply')
const unionIdIndex = args.indexOf('--actor-union-id')
const actorUnionId = unionIdIndex >= 0 ? args[unionIdIndex + 1] : undefined
if (unionIdIndex >= 0 && (!actorUnionId || actorUnionId.startsWith('--'))) {
  throw new Error('usage: npm.cmd run db:backfill-legacy-import-audit -- [--actor-union-id on_xxx] [--apply]')
}
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required.')

const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 })
try {
  const actor = await loadLegacyImportActor(pool, actorUnionId)
  const result = await backfillLegacyImportAudits(pool, actor, { dryRun: !apply })
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
  if (!apply) process.stdout.write('dry-run only; pass --apply to write quote.legacy_import audits.\n')
} finally {
  await pool.end()
}
