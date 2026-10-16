import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

test('orphaned quote reconciliation is dry-run by default and only enqueues local work after exact confirmation', async () => {
  const source = await readFile(path.join(path.dirname(fileURLToPath(import.meta.url)), 'reconcile-orphaned-pending-quote.ts'), 'utf8')
  assert.match(source, /--quote-id <uuid> \[--apply --confirm <uuid>\]/)
  assert.match(source, /confirmation_must_match_quote_id/)
  assert.match(source, /mode: apply \? 'apply' : 'dry_run'/)
  assert.match(source, /quote\.sync_status !== 'pending'/)
  assert.match(source, /sync_status = 'pending'/)
  assert.match(source, /quote.sync.repair_create_enqueue/)
  assert.match(source, /ON CONFLICT \(idempotency_key\)/)
  assert.match(source, /Worker will create the Feishu quote/)
  assert.doesNotMatch(source, /pushLocalQuoteToFeishu/)
  assert.doesNotMatch(source, /open\.feishu\.cn/)
  assert.doesNotMatch(source, /method:\s*'DELETE'/)
})
