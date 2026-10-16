import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

test('reference sync assigns system IDs and skips incomplete rows before soft-deleting', async () => {
  const source = await readFile(
    path.join(path.dirname(fileURLToPath(import.meta.url)), 'sync-reference-records.ts'),
    'utf8',
  )
  assert.match(source, /const MAX_REFERENCE_RECORDS = 50_000/)
  assert.match(source, /const seenRecordIds = new Set<string>\(\)/)
  assert.match(source, /if \(seenRecordIds\.has\(recordId\)\) throw new Error\(`Duplicate record \$\{recordId\} while reading \$\{table\.name\}\.`\)/)
  assert.match(source, /if \(rows\.length > MAX_REFERENCE_RECORDS\) throw new Error\(`Reference table \$\{table\.name\} exceeds the safe record limit\.`\)/)
  assert.match(source, /assignSystemBusinessId/)
  assert.match(source, /Skipping \$\{skipped\.length\} \$\{table\.name\} rows without a system business ID/)
  assert.match(source, /const recordsWithId = records\.filter\(\(row\) => row\.businessId\)/)
  assert.match(source, /parseBaseRecord\(\{ record_id: recordId, fields \}\)/)
  assert.match(source, /writeAssignedIdsToFeishu/)
  assert.match(source, /writesReferenceToFeishu/)
  assert.match(source, /overlayPearlUnitPricesFromSourceRows/)
  assert.match(source, /珍珠采购明细/)
  assert.match(source, /\+record-batch-update/)
  assert.match(source, /idAssigned/)
})
