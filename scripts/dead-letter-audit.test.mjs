import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

test('dead-letter audit is bounded and read-only', async () => {
  const directory = path.dirname(fileURLToPath(import.meta.url))
  const source = await readFile(path.join(directory, 'audit-dead-letters.ts'), 'utf8')
  const classifier = await readFile(path.join(directory, '..', 'shared', 'dead-letter-recovery.ts'), 'utf8')
  assert.match(source, /const MAX_LIMIT = 5_000/)
  assert.match(source, /LIMIT \$1/)
  assert.match(source, /left\(j\.last_error, 160\)/)
  assert.match(source, /left\(j\.payload->>'recordId', 100\)/)
  assert.match(source, /record_present/)
  assert.match(source, /recoveryRecommendation/)
  assert.match(source, /archive_or_ignore/)
  assert.match(classifier, /reconcile_external_record/)
  assert.match(classifier, /retry_after_release/)
  assert.match(classifier, /reference_sync_revision_missing/)
  assert.match(classifier, /for_delete/)
  assert.match(classifier, /fix_bot_configuration/)
  assert.match(classifier, /fix_identity_data/)
  assert.match(classifier, /fix_base_field_mapping/)
  assert.match(source, /recommendation: recoveryRecommendation\(row\)/)
  assert.match(source, /db:archive-dead-letters/)
  assert.match(source, /MAX_GROUPS = 100/)
  assert.doesNotMatch(source, /\b(?:INSERT|UPDATE|DELETE)\b/)
})
