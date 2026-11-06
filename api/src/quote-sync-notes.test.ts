import assert from 'node:assert/strict'
import test from 'node:test'
import { copySyncNotes, loadSyncNotes } from './quote-sync-notes.js'

const viewer = { unionId: 'author', canReadAllPrivate: false, isBoss: false }
const note = { id: 'note-1', origin_type: 'quote' as const, origin_id: 'source', source_key: null, author_union_id: 'author', author_name: '报价员', body: '保留换行\n第二行', comment_type: 'quoter_note' as const, asset_ids: ['asset-1'] }

test('source note query filters types, withdrawn comments and private visibility', async () => {
  const queries: Array<{ sql: string; values: unknown[] }> = []
  const client = { query: async (sql: string, values: unknown[]) => { queries.push({ sql, values }); return { rows: [note] } } } as never
  assert.deepEqual(await loadSyncNotes(client, { type: 'quote', id: 'source' }, viewer), [note])
  assert.match(queries[0]!.sql, /comment_type IN \('quoter_note', 'private'\)/)
  assert.match(queries[0]!.sql, /withdrawn_at IS NULL/)
  assert.match(queries[0]!.sql, /approval_action IS NULL/)
  assert.match(queries[0]!.sql, /c.source_key IS NULL OR c.source_key NOT LIKE 'notification:%'/)
  assert.match(queries[0]!.sql, /author_union_id = \$2/)
  assert.deepEqual(queries[0]!.values.slice(0, 3), ['source', 'author', false])
})

test('labor source visibility and note contents are read from the same database statement', async () => {
  const queries: Array<{ sql: string; values: unknown[] }> = []
  const client = { query: async (sql: string, values: unknown[]) => {
    queries.push({ sql, values })
    return { rows: [{ source_visible: true, notes: [note] }] }
  } } as never
  assert.deepEqual(await loadSyncNotes(client, { type: 'labor', id: 'source' }, viewer, new Set(['quoter'])), [note])
  assert.equal(queries.length, 1)
  assert.match(queries[0].sql, /pq\.effective_quoter_union_id = \$2/)
  assert.match(queries[0].sql, /WHERE EXISTS \(SELECT 1 FROM visible_labor_source\)/)
  assert.deepEqual(queries[0].values, ['source', 'author', false, false])
})

test('a labor source that is no longer visible aborts the enclosing save', async () => {
  const client = { query: async () => ({ rows: [{ source_visible: false, notes: [] }] }) } as never
  await assert.rejects(loadSyncNotes(client, { type: 'labor', id: 'source' }, viewer, new Set(['quoter'])),
    { message: 'labor_status_changed' })
})

test('copy preserves type, original author and attachments without notifications or duplicate inserts', async () => {
  const writes: Array<{ sql: string; values: unknown[] }> = []
  let inserted = false
  const client = { query: async (sql: string, values: unknown[]) => {
    writes.push({ sql, values })
    if (sql.startsWith('INSERT INTO quote_comments')) {
      if (inserted) return { rows: [] }
      inserted = true
      return { rows: [{ id: 'copied-note' }] }
    }
    return { rows: [] }
  } } as never
  const privateNote = { ...note, comment_type: 'private' as const }
  assert.equal(await copySyncNotes(client, { type: 'quote', id: 'target' }, [privateNote]), 1)
  assert.equal(await copySyncNotes(client, { type: 'quote', id: 'target' }, [privateNote]), 0)
  const insert = writes[0]!
  assert.match(insert.sql, /ON CONFLICT \(quote_id, source_key\)\s+WHERE source_key IS NOT NULL AND visible_to_union_id IS NULL DO NOTHING/)
  assert.ok(insert.values.includes('author'))
  assert.ok(insert.values.includes('private'))
  assert.ok(insert.values.includes(note.body))
  assert.ok(insert.values.includes('quote_sync:quote:note-1'))
  assert.equal(writes.filter((item) => item.sql.includes('quote_comment_attachments')).length, 1)
  assert.equal(writes.some((item) => /outbox|notification/.test(item.sql)), false)
})

test('copy skips notes already native to target and carries original key through repeated syncs', async () => {
  const writes: Array<{ sql: string; values: unknown[] }> = []
  const client = { query: async (sql: string, values: unknown[]) => { writes.push({ sql, values }); return { rows: [{ id: 'copy' }] } } } as never
  assert.equal(await copySyncNotes(client, { type: 'quote', id: 'source' }, [note]), 0)
  assert.equal(writes.length, 0)
  await copySyncNotes(client, { type: 'labor', id: 'target' }, [{ ...note, source_key: 'quote_sync:quote:root-note', asset_ids: [] }])
  assert.ok(writes[0]!.values.includes('quote_sync:quote:root-note'))
  assert.match(writes[0]!.sql, /ON CONFLICT \(labor_fee_confirmation_id, source_key\)\s+WHERE source_key IS NOT NULL AND visible_to_union_id IS NULL DO NOTHING/)
})
