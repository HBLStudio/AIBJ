import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

test('ordinary comment source indexes exclude recipient-specific notifications', () => {
  const sql = readFileSync(new URL('../db/migrations/111_comment_source_compatibility.sql', import.meta.url), 'utf8')
  assert.match(sql, /ON quote_comments \(quote_id, source_key\)\s+WHERE source_key IS NOT NULL AND visible_to_union_id IS NULL/)
  assert.match(sql, /ON labor_comments \(labor_fee_confirmation_id, source_key\)\s+WHERE source_key IS NOT NULL AND visible_to_union_id IS NULL/)
  assert.doesNotMatch(sql, /\b(?:DELETE|UPDATE|DROP|TRUNCATE)\b/i)
})

test('every ordinary comment upsert targets its non-recipient partial unique index', () => {
  const writers = [
    ['../api/src/design-dev-inbound.ts', 1],
    ['../api/src/new-quote-sync.ts', 1],
    ['./import-legacy-quotes.ts', 2],
    ['./backfill-legacy-quote-export-comments.ts', 1],
  ] as const
  for (const [file, count] of writers) {
    const source = readFileSync(new URL(file, import.meta.url), 'utf8')
    const clauses = [...source.matchAll(/ON CONFLICT \((?:quote_id|labor_fee_confirmation_id), source_key\)([\s\S]*?)DO (?:NOTHING|UPDATE)/g)]
    assert.equal(clauses.length, count, file)
    for (const clause of clauses) {
      assert.match(clause[1]!, /^\s+WHERE source_key IS NOT NULL AND visible_to_union_id IS NULL\s+$/, file)
    }
  }
})
