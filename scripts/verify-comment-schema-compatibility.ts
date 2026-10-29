import '../shared/load-env.js'
import assert from 'node:assert/strict'
import { Client } from 'pg'
import { privateCommentVisibleSql } from '../api/src/comment-privacy.js'

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required.')
const client = new Client({ connectionString: process.env.DATABASE_URL })

async function visibleIds(withRecipientColumn: boolean, admin: boolean, viewer = 'viewer') {
  // VALUES provides both schema versions without creating tables or writing data.
  const recipient = (value: string) => withRecipientColumn ? `, ${value}` : ''
  const result = await client.query<{ id: string }>(`
    WITH comments (id, comment_type, author_union_id, source_key${withRecipientColumn ? ', visible_to_union_id' : ''}) AS (VALUES
      ('public', 'general', 'other', NULL${recipient('NULL')}),
      ('own', 'private', 'viewer', NULL${recipient('NULL')}),
      ('other', 'private', 'other', NULL${recipient('NULL')}),
      ('notice-own', 'private', 'system', 'notification:own'${recipient("'viewer'")}),
      ('notice-other', 'private', 'system', 'notification:other'${recipient("'other'")}),
      ('notice-missing', 'private', 'system', 'notification:missing'${recipient('NULL')}),
      ('notice-general', 'general', 'system', 'notification:general'${recipient('NULL')}),
      ('legacy', 'private', 'system', 'legacy_quote_details'${recipient('NULL')})
    )
    SELECT id FROM comments c WHERE ${privateCommentVisibleSql('c', '$1', '$2')} ORDER BY id
  `, [viewer, admin])
  return result.rows.map((row) => row.id)
}

try {
  await client.connect()
  await client.query('BEGIN READ ONLY')
  await client.query("SET LOCAL statement_timeout = '5s'")
  assert.deepEqual(await visibleIds(false, false), ['legacy', 'own', 'public'])
  assert.deepEqual(await visibleIds(false, true), ['legacy', 'other', 'own', 'public'])
  assert.deepEqual(await visibleIds(true, false), ['legacy', 'notice-own', 'own', 'public'])
  assert.deepEqual(await visibleIds(true, true), ['legacy', 'notice-own', 'other', 'own', 'public'])
  assert.deepEqual(await visibleIds(true, true, 'other'), ['legacy', 'notice-other', 'other', 'own', 'public'])
  for (const table of ['quote_comments', 'labor_comments', 'production_order_comments']) {
    await client.query(`SELECT count(*) FROM ${table} c WHERE ${privateCommentVisibleSql('c', '$1', '$2')}`, ['schema-compatibility-probe', false])
  }
  await client.query('ROLLBACK')
  console.log('Passed: legacy/new schema visibility, recipient isolation including admin, and 3 existing comment tables; read-only, no records changed.')
} catch (error) {
  await client.query('ROLLBACK').catch(() => undefined)
  const failure = error as { code?: string; message?: string }
  console.error('Comment schema compatibility failed:', failure.code ?? '', failure.message ?? 'unknown error')
  process.exitCode = 1
} finally {
  await client.end()
}
