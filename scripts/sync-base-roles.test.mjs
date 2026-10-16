import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

test('bulk role sync from the Feishu personnel table is retired', async () => {
  const source = await readFile(
    path.join(path.dirname(fileURLToPath(import.meta.url)), 'sync-base-roles.ts'),
    'utf8',
  )
  assert.match(source, /db:sync-roles 已停用/)
  assert.doesNotMatch(source, /DELETE FROM role_assignments/)
  assert.doesNotMatch(source, /runLarkCli/)
})
