import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

test('quote dedupe refuses deletion without a linked keep record and matching keep result', async () => {
  const source = await readFile(
    path.join(path.dirname(fileURLToPath(import.meta.url)), 'dedupe-quote-feishu.ts'),
    'utf8',
  )
  assert.match(source, /if \(typeof keepId !== 'string' \|\| keepId\.length === 0\) \{[\s\S]*feishu_quote_dedupe_keep_record_missing/)
  assert.match(source, /if \(!recordIds\.includes\(keepId\)\) throw new Error\('feishu_quote_dedupe_keep_record_not_found'\)/)
  assert.match(source, /for \(const recordId of new Set\(recordIds\)\)/)
  assert.match(source, /fetchWithTimeout/)
  assert.match(source, /EXTERNAL_REQUEST_TIMEOUT_MS/)
  assert.doesNotMatch(source, /const response = await fetch\(/)
})
