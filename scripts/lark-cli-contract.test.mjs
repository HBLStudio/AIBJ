import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const root = path.dirname(fileURLToPath(import.meta.url))

test('Feishu CLI scripts use the bounded shared runner', async () => {
  const files = ['import-base-quotes.ts', 'sync-base-quote-status.ts', 'sync-reference-records.ts']
  for (const file of files) {
    const source = await readFile(path.join(root, file), 'utf8')
    assert.match(source, /runLarkCli/)
    assert.doesNotMatch(source, /execFileAsync\(/)
    assert.doesNotMatch(source, /const baseToken = ['"][^'"]+['"]$/m)
  }
  const runner = await readFile(path.join(root, '..', 'shared', 'lark-cli.ts'), 'utf8')
  assert.match(runner, /timeout: config\.EXTERNAL_REQUEST_TIMEOUT_MS/)
  assert.match(runner, /maxBuffer: options\.maxBuffer \?\? 8 \* 1024 \* 1024/)
  assert.match(runner, /lark_cli_timeout/)
})
