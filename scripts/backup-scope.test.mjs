/* global Buffer */

import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { compareBusinessDataManifest, createBusinessDataManifest } from './backup-scope.mjs'

test('creates a deterministic business data manifest and detects restore drift', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'aibj-backup-scope-'))
  try {
    await writeFile(path.join(root, 'quote.txt'), 'quote')
    await writeFile(path.join(root, 'nested.bin'), Buffer.from([1, 2, 3]))
    const manifest = await createBusinessDataManifest(root)
    assert.equal(manifest.kind, 'aibj.business-data')
    assert.equal(manifest.fileCount, 2)
    assert.equal(manifest.totalBytes, 8)
    assert.equal((await compareBusinessDataManifest(root, manifest)).ok, true)
    await writeFile(path.join(root, 'quote.txt'), 'changed')
    const drift = await compareBusinessDataManifest(root, manifest)
    assert.equal(drift.ok, false)
    assert.deepEqual(drift.changed, ['quote.txt'])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('rejects an unsupported manifest before comparing files', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'aibj-backup-scope-'))
  try {
    await assert.rejects(compareBusinessDataManifest(root, { manifestVersion: 2, kind: 'other', files: [] }), /backup_manifest_version_invalid/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
