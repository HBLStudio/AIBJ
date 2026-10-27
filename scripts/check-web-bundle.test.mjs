/* global process */

import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import test from 'node:test'
import { checkWebBundle, findWebEntryAsset, parseMaxEntryBytes } from './check-web-bundle.mjs'

const execFileAsync = promisify(execFile)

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

test('CLI emits machine-readable output and returns non-zero on failure', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'aibj-bundle-cli-'))
  try {
    await mkdir(path.join(root, 'web', 'dist', 'assets'), { recursive: true })
    await writeFile(path.join(root, 'web', 'dist', 'index.html'), '<script type="module" src="/assets/index.js"></script>')
    await writeFile(path.join(root, 'web', 'dist', 'assets', 'index.js'), 'x'.repeat(20))
    const script = path.resolve('scripts', 'check-web-bundle.mjs')
    const success = await execFileAsync(process.execPath, [script], { cwd: root, env: { ...process.env, WEB_ENTRY_MAX_KB: '1' } })
    assert.equal(JSON.parse(success.stdout).ok, true)
    await assert.rejects(
      execFileAsync(process.execPath, [script], { cwd: root, env: { ...process.env, WEB_ENTRY_MAX_KB: '0.01' } }),
      (error) => error && error.code === 1 && JSON.parse(error.stderr).ok === false,
    )
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
