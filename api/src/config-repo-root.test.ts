import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { pathToFileURL } from 'node:url'
import { loadConfig, resolveRepoRoot } from '../../shared/config.js'

test('resolves the repo root from source, compiled dist, and release layouts', () => {
  const root = resolveRepoRoot()
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).name, 'aibj')
  assert.equal(resolveRepoRoot(pathToFileURL(path.join(root, 'dist', 'shared', 'config.js')).href), root)
  assert.equal(resolveRepoRoot(pathToFileURL(path.join(root, 'releases', '20260910-143701431', 'dist', 'shared', 'config.js')).href), root)
})

test('resolves a relative BUSINESS_DATA_DIR against the repo root, not dist', () => {
  const root = resolveRepoRoot()
  const config = loadConfig({ NODE_ENV: 'test', BUSINESS_DATA_DIR: './data' })
  assert.equal(config.BUSINESS_DATA_DIR, path.resolve(root, 'data'))
  assert.equal(config.BUSINESS_DATA_DIR.includes(`${path.sep}dist${path.sep}`), false)
  assert.equal(config.BUSINESS_DATA_DIR.includes(`${path.sep}releases${path.sep}`), false)
})
