import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'

const root = path.resolve(import.meta.dirname, '..')

for (const fileName of ['probe-local-version-write.ts', 'probe-create-fields.ts']) {
  test(`${fileName} uses bounded Feishu JSON parsing`, () => {
    const source = fs.readFileSync(path.join(root, 'scripts', fileName), 'utf8')
    assert.match(source, /parseFeishuJson/)
    assert.match(source, /fetchWithTimeout/)
    assert.match(source, /EXTERNAL_REQUEST_TIMEOUT_MS/)
    assert.match(source, /topLevel:\s*true/)
    assert.doesNotMatch(source, /response\.json\(\)/)
  })
}

test('sync-base-quote-status.ts normalizes payloads before writing status snapshots', () => {
  const source = fs.readFileSync(path.join(root, 'scripts', 'sync-base-quote-status.ts'), 'utf8')
  assert.match(source, /parseQuotePayload\(row\.payload\)/)
  assert.match(source, /payload\.fields = \{ \.\.\.payload\.fields, 业务状态:/)
  assert.doesNotMatch(source, /\.\.\.row\.payload\s*,\s*source:/)
})
