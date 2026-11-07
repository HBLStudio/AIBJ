import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { initializeDockerEnvironment } from './init-env.mjs'

test('creates independent URL-safe secrets in the requested environment file', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'aibj-docker-env-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const first = path.join(root, 'first', '.env')
  const second = path.join(root, 'second', '.env')
  assert.equal(initializeDockerEnvironment(first).created, true)
  assert.equal(initializeDockerEnvironment(second).created, true)
  const firstValues = Object.fromEntries((await readFile(first, 'utf8')).trim().split('\n').map((line) => line.split('=')))
  const secondValues = Object.fromEntries((await readFile(second, 'utf8')).trim().split('\n').map((line) => line.split('=')))
  assert.match(firstValues.AIBJ_DOCKER_DB_PASSWORD, /^[a-f0-9]{64}$/)
  assert.match(firstValues.AIBJ_DOCKER_DRAIN_TOKEN, /^[a-f0-9]{64}$/)
  assert.notEqual(firstValues.AIBJ_DOCKER_DB_PASSWORD, firstValues.AIBJ_DOCKER_DRAIN_TOKEN)
  assert.notEqual(firstValues.AIBJ_DOCKER_DB_PASSWORD, secondValues.AIBJ_DOCKER_DB_PASSWORD)
  assert.equal(firstValues.AIBJ_DOCKER_WEB_PORT, '18780')
  assert.equal(firstValues.DATABASE_URL, undefined)
})

test('reinitialization preserves existing credentials and user settings byte for byte', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'aibj-docker-env-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const target = path.join(root, '.env')
  const existing = '# existing settings\r\nAIBJ_DOCKER_DB_PASSWORD=keep-existing\r\n'
  await writeFile(target, existing, 'utf8')
  assert.equal(initializeDockerEnvironment(target).created, false)
  assert.equal(await readFile(target, 'utf8'), existing)
})
