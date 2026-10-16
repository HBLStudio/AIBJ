import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

test('sync draft concurrency probe asserts single-create and single-apply side effects', async () => {
  const source = await readFile(path.join(path.dirname(fileURLToPath(import.meta.url)), 'verify-sync-draft-concurrency.ts'), 'utf8')
  assert.match(source, /Promise\.all\(\[/)
  assert.match(source, /createResponses\.some\(\(response\) => response\.statusCode !== 200\)/)
  assert.match(source, /applyStatuses\[0\] !== 200 \|\| applyStatuses\[1\] !== 200/)
  assert.match(source, /quote_sync_draft_requests/)
  assert.match(source, /applied !== true/)
  assert.match(source, /quote_save_records/)
  assert.match(source, /outbox_messages/)
  assert.match(source, /FROM jobs/)
  assert.match(source, /applied_at/)
  assert.match(source, /row\.silver_price !== '0\.8'/)
  assert.match(source, /chainPrice !== '1'/)
  const route = await readFile(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'api', 'src', 'quote-sync-draft-routes.ts'), 'utf8')
  assert.match(route, /mergeQuoteSyncStoredRows/)
  const merge = await readFile(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'shared', 'quote-sync.ts'), 'utf8')
  assert.match(merge, /mergeQuoteSyncDetailRows/)
  assert.match(route, /applied_version/)
  assert.doesNotMatch(route, /quotePayloadFields\(\{ fields: draft\.source_fields \}\)/)
})
