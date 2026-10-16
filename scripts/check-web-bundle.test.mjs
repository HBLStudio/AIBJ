import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { checkWebBundle, findWebEntryAsset, parseMaxEntryBytes } from './check-web-bundle.mjs'

test('finds the module entry in Vite HTML', () => {
  assert.equal(findWebEntryAsset('<script type="module" crossorigin src="/assets/index-abc.js"></script>'), '/assets/index-abc.js')
})

test('rejects HTML without a module entry and invalid limits', () => {
  assert.throws(() => findWebEntryAsset('<html></html>'), /web_entry_asset_not_found/)
  assert.throws(() => parseMaxEntryBytes('0'), /positive number/)
  assert.equal(parseMaxEntryBytes('1.5'), 1536)
})

test('fails when the built entry exceeds the configured limit', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'aibj-bundle-'))
  try {
    await mkdir(path.join(root, 'assets'))
    await writeFile(path.join(root, 'index.html'), '<script type="module" src="/assets/index.js"></script>')
    await writeFile(path.join(root, 'assets', 'index.js'), 'x'.repeat(20))
    await assert.rejects(checkWebBundle({ distDir: root, maxBytes: 10 }), /web_entry_bundle_too_large/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
