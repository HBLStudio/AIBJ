import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

test('pending quote recovery is dry-run by default and cannot delete or directly push Feishu records', async () => {
  const source = await readFile(path.join(path.dirname(fileURLToPath(import.meta.url)), 'retry-pending-quote.ts'), 'utf8')
  assert.match(source, /--quote-id <uuid> \[--apply --confirm <uuid>\]/)
  assert.match(source, /if \(!apply && confirmation\)/)
  assert.match(source, /confirmation_must_match_quote_id/)
  assert.match(source, /\$\{option\}_repeated/)
  assert.match(source, /apply_repeated/)
  assert.match(source, /mode: apply \? 'apply' : 'dry_run'/)
  assert.match(source, /const blockers: string\[\] = \[\]/)
  assert.match(source, /creation_job_count_invalid/)
  assert.match(source, /creation_outbox_count_invalid/)
  assert.match(source, /blockers,/)
  assert.doesNotMatch(source, /Promise\.all/)
  assert.match(source, /if \(!apply\) \{\s+console\.info/)
  assert.match(source, /sync_status === 'pending'/)
  assert.match(source, /feishu_record_id === null/)
  assert.match(source, /status = 'dead_letter'/)
  assert.match(source, /SELECT id FROM quotes[\s\S]+FOR UPDATE/)
  assert.match(source, /Worker will process the reset job asynchronously/)
  assert.doesNotMatch(source, /method:\s*'DELETE'/)
  assert.doesNotMatch(source, /pushLocalQuoteToFeishu/)
  assert.doesNotMatch(source, /open\.feishu\.cn/)
})
