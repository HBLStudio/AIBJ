import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

test('inbound residual archive is dry-run by default and only ignores leftovers after exact confirmation', async () => {
  const source = await readFile(path.join(path.dirname(fileURLToPath(import.meta.url)), 'archive-inbound-residuals.ts'), 'utf8')
  assert.match(source, /\[--apply --confirm <selected-count>\]/)
  assert.match(source, /residualInboundEventSql\('e'\)/)
  assert.match(source, /confirm_requires_apply/)
  assert.match(source, /confirmation_must_match_selected_count/)
  assert.match(source, /apply_repeated/)
  assert.match(source, /mode: apply \? 'apply' : 'dry_run'/)
  assert.match(source, /FOR UPDATE OF e/)
  assert.match(source, /SET status = 'ignored'/)
  assert.match(source, /status = 'pending'/)
  assert.match(source, /if \(!apply\) \{\s+console\.info/)
  assert.match(source, /No matching residual inbound events/)
  assert.match(source, /Rows were kept for webhook idempotency/)
  assert.doesNotMatch(source, /\bDELETE\b/)
  assert.doesNotMatch(source, /method:\s*'DELETE'/)
  assert.doesNotMatch(source, /open\.feishu\.cn/)
  assert.doesNotMatch(source, /status = 'processed'/)
  assert.doesNotMatch(source, /status = 'completed'/)
})
