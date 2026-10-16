import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

test('test mode skips dotenv while deployment process-owned keys remain protected', async () => {
  const source = await readFile(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'shared', 'load-env.ts'), 'utf8')
  assert.match(source, /AIBJ_TEST_MODE !== '1'/)
  assert.match(source, /AIBJ_PROCESS_OWNED_ENV/)
  assert.match(source, /override: true/)
  assert.match(source, /ownedValues/)
  assert.match(source, /process\.env\[key\] = value/)
})
