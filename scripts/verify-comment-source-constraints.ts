import '../shared/load-env.js'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { Client } from 'pg'
import { copySyncNotes, loadSyncNotes } from '../api/src/quote-sync-notes.js'
import { EXCEL_SUPPLIER_NOTE_SOURCE_KEY, insertDesignDevSupplierNote } from '../api/src/design-dev-inbound.js'

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required.')
const client = new Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000 })
const passed: string[] = []

async function expectDatabaseError(name: string, action: () => Promise<unknown>, code: string) {
  await client.query('SAVEPOINT expected_error')
  try {
    await assert.rejects(action, (error: unknown) => error instanceof Error && 'code' in error && error.code === code)
    passed.push(name)
  } finally {
    await client.query('ROLLBACK TO SAVEPOINT expected_error')
    await client.query('RELEASE SAVEPOINT expected_error')
  }
}

async function insertStatements(file: string, table: string, count: number) {
  const source = await readFile(new URL(file, import.meta.url), 'utf8')
  const statements = source.split(String.fromCharCode(96)).filter((part) => part.startsWith('INSERT INTO ' + table + ' '))
  assert.equal(statements.length, count, file)
  return statements
}

try {
  await client.connect()
  await client.query('BEGIN')
  // All unqualified objects resolve only to this session's temporary namespace.
  await client.query('SET LOCAL search_path TO pg_temp, pg_catalog')
  await client.query("SET LOCAL statement_timeout = '10s'")
  await client.query("SET LOCAL lock_timeout = '2s'")
  const targets = [
    { type: 'quote' as const, table: 'quote_comments', column: 'quote_id', id: randomUUID() },
    { type: 'labor' as const, table: 'labor_comments', column: 'labor_fee_confirmation_id', id: randomUUID() },
  ]
  for (const target of [...targets, { table: 'production_order_comments', column: 'production_order_id' }]) {
    const originalUnique = target.table === 'production_order_comments' ? '' : ', UNIQUE (' + target.column + ', source_key)'
    await client.query('CREATE TEMP TABLE ' + target.table + ' (' +
      'id uuid PRIMARY KEY DEFAULT gen_random_uuid(), ' + target.column + ' uuid NOT NULL, ' +
      'author_union_id text NOT NULL, author_name text NOT NULL, body text NOT NULL, comment_type text NOT NULL, ' +
      'source_key text, approval_action text, withdrawn_at timestamptz, created_at timestamptz NOT NULL DEFAULT now()' + originalUnique + ') ON COMMIT DROP')
  }
  await client.query('CREATE TEMP TABLE quotes (id uuid PRIMARY KEY, feishu_record_id text, deleted_at timestamptz) ON COMMIT DROP')
  await client.query('CREATE TEMP TABLE production_quotes (id uuid PRIMARY KEY, payload jsonb) ON COMMIT DROP')
  await client.query('CREATE TEMP TABLE labor_fee_confirmations (id uuid PRIMARY KEY, production_quote_id uuid) ON COMMIT DROP')
  await client.query('CREATE TEMP TABLE users (feishu_union_id text PRIMARY KEY, name text) ON COMMIT DROP')
  await client.query('CREATE TEMP TABLE file_assets (id uuid PRIMARY KEY, deleted_at timestamptz, created_at timestamptz NOT NULL DEFAULT now()) ON COMMIT DROP')
  for (const type of ['quote', 'labor']) {
    await client.query('CREATE TEMP TABLE ' + type + '_comment_attachments (comment_id uuid, asset_id uuid, PRIMARY KEY (comment_id, asset_id)) ON COMMIT DROP')
  }
  const namespaces = await client.query<{ temporary: boolean }>(
    "SELECT relnamespace = pg_my_temp_schema() AS temporary FROM pg_class WHERE oid = ANY(ARRAY['quote_comments'::regclass, 'labor_comments'::regclass, 'production_order_comments'::regclass])",
  )
  assert.equal(namespaces.rowCount, 3)
  assert.ok(namespaces.rows.every((row) => row.temporary))
  const notificationMigration = await readFile(new URL('../db/migrations/110_notification_record_comments.sql', import.meta.url), 'utf8')
  const migrationPrefix = notificationMigration.split('CREATE OR REPLACE FUNCTION sync_notification_record_comment()')
  assert.equal(migrationPrefix.length, 2)
  await client.query(migrationPrefix[0]!)

  const note = { id: randomUUID(), origin_type: 'quote' as const, origin_id: randomUUID(), source_key: null,
    author_union_id: 'on_comment_probe', author_name: '隔离验证', body: '保留换行\n第二行',
    comment_type: 'private' as const, asset_ids: [randomUUID()] }
  await client.query('INSERT INTO file_assets (id) VALUES ($1)', [note.asset_ids[0]])
  await expectDatabaseError('110-only schema reproduces 42P10', () => copySyncNotes(client, targets[0]!, [note]), '42P10')
  await client.query(await readFile(new URL('../db/migrations/111_comment_source_compatibility.sql', import.meta.url), 'utf8'))

  for (const target of targets) {
    assert.equal(await copySyncNotes(client, target, [note]), 1)
    assert.equal(await copySyncNotes(client, target, [note]), 0)
    assert.equal(await copySyncNotes(client, target, [{ ...note, id: randomUUID(), source_key: 'quote_sync:quote:' + note.id }]), 0)
    const comments = await client.query('SELECT author_union_id, author_name, body, comment_type, visible_to_union_id FROM ' + target.table + ' WHERE ' + target.column + ' = $1', [target.id])
    assert.deepEqual(comments.rows, [{ author_union_id: note.author_union_id, author_name: note.author_name, body: note.body, comment_type: 'private', visible_to_union_id: null }])
    const attachments = await client.query('SELECT asset_id FROM ' + target.type + '_comment_attachments')
    assert.deepEqual(attachments.rows, [{ asset_id: note.asset_ids[0] }])
    passed.push(target.type + ' sync preserves authors, privacy, attachments and retry idempotency')

    for (const recipient of ['on_recipient_a', 'on_recipient_b', 'on_recipient_a']) {
      await client.query('INSERT INTO ' + target.table + ' (' + target.column + ', author_union_id, author_name, body, comment_type, source_key, visible_to_union_id) ' +
        "VALUES ($1, 'system', '系统', $3, 'private', 'notification:probe', $2) " +
        'ON CONFLICT (' + target.column + ', source_key, visible_to_union_id) WHERE source_key IS NOT NULL DO UPDATE SET body = EXCLUDED.body',
      [target.id, recipient, '仅当前收信人'])
    }
    const recipients = await client.query('SELECT visible_to_union_id FROM ' + target.table + " WHERE source_key = 'notification:probe' ORDER BY visible_to_union_id")
    assert.deepEqual(recipients.rows, [{ visible_to_union_id: 'on_recipient_a' }, { visible_to_union_id: 'on_recipient_b' }])
    passed.push(target.type + ' recipient-specific notifications remain separately idempotent')
  }
  await client.query('INSERT INTO quotes (id) VALUES ($1)', [targets[0]!.id])
  const syncable = await loadSyncNotes(client, targets[0]!, { unionId: 'on_recipient_a', canReadAllPrivate: true, isBoss: false })
  assert.equal(syncable.length, 1)
  assert.equal(syncable[0]!.body, note.body)
  assert.ok(syncable.every((item) => !item.source_key?.startsWith('notification:')))
  passed.push('recipient-visible system notifications are excluded from business note copying')
  assert.equal(await copySyncNotes(client, { type: 'quote', id: note.origin_id }, [note]), 0)
  await expectDatabaseError('ordinary source duplicates are rejected by the database', () => client.query(
    "INSERT INTO quote_comments (quote_id, author_union_id, author_name, body, comment_type, source_key) VALUES ($1, 'on_probe', '验证', '重复', 'private', $2)",
    [targets[0]!.id, 'quote_sync:quote:' + note.id]), '23505')
  await client.query("INSERT INTO quote_comments (quote_id, author_union_id, author_name, body, comment_type) VALUES ($1, 'on_probe', '验证', '无来源一', 'general'), ($1, 'on_probe', '验证', '无来源二', 'general')", [targets[0]!.id])
  passed.push('native comments are skipped and unkeyed comments remain unrestricted')

  const inboundSql = (await insertStatements('../api/src/new-quote-sync.ts', 'labor_comments', 1))[0]!
  for (const body of ['首次业务备注', '更新后的业务备注']) {
    await client.query(inboundSql, [targets[1]!.id, 'on_sales', '业务员', body, 'business_note', 'business_note'])
  }
  const inbound = await client.query("SELECT body FROM labor_comments WHERE source_key = 'business_note'")
  assert.deepEqual(inbound.rows, [{ body: '更新后的业务备注' }])
  passed.push('inbound labor notes update one ordinary comment')

  const seed = { origin: 'design_dev' as const, gramWeight: null, castingWeight: null, unitPrice: null, material: null, style: null, remark: '设计开发备注', handlerUnionId: null }
  await insertDesignDevSupplierNote(client, targets[1]!.id, seed)
  await insertDesignDevSupplierNote(client, targets[1]!.id, seed)
  const designNotes = await client.query('SELECT body FROM labor_comments WHERE source_key = $1', [EXCEL_SUPPLIER_NOTE_SOURCE_KEY])
  assert.deepEqual(designNotes.rows, [{ body: seed.remark }])
  passed.push('design-dev supplier note is inserted once')

  const imports = await insertStatements('./import-legacy-quotes.ts', 'quote_comments', 2)
  for (const [index, sql] of imports.entries()) {
    const id = randomUUID()
    for (const body of ['原明细', '更新明细']) await client.query(sql, [randomUUID(), id, 'on_quoter', '报价员', body, 'legacy_quote_details', null])
    const result = await client.query('SELECT body FROM quote_comments WHERE quote_id = $1', [id])
    assert.deepEqual(result.rows, [{ body: '更新明细' }])
    passed.push('legacy import writer ' + (index + 1) + ' updates one comment')
  }
  const backfillSql = (await insertStatements('./backfill-legacy-quote-export-comments.ts', 'quote_comments', 1))[0]!
  const backfillQuote = randomUUID()
  for (const expected of [1, 0]) {
    const result = await client.query(backfillSql, [JSON.stringify([{ id: randomUUID(), quoteId: backfillQuote, authorUnionId: 'on_quoter', authorName: '报价员', body: '旧导出内容' }]), 'legacy_export_probe'])
    assert.equal(result.rowCount, expected)
  }
  passed.push('legacy export backfill is idempotent')
} finally {
  try {
    await client.query('ROLLBACK')
  } finally {
    await client.end()
  }
}
console.log(JSON.stringify({ ok: true, cases: passed.length, passed, scope: 'pg_temp only; transaction rolled back' }, null, 2))
