import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { stageRelease } from './stage-release.mjs'

async function fixture(run) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'aibj-stage-'))
  const backendDir = path.join(root, 'dist')
  const webDir = path.join(root, 'build')
  const previousWebDir = path.join(root, 'previous', 'web')
  const stagingDir = path.join(root, '.candidate.staging')
  try {
    for (const dir of [backendDir, webDir, previousWebDir]) mkdirSync(path.join(dir, 'assets'), { recursive: true })
    writeFileSync(path.join(backendDir, 'api.js'), 'backend')
    writeFileSync(path.join(previousWebDir, 'index.html'), 'previous html')
    writeFileSync(path.join(previousWebDir, 'assets', 'old-hash.js'), 'historical chunk')
    writeFileSync(path.join(previousWebDir, 'assets', 'shared-hash.js'), 'same chunk')
    writeFileSync(path.join(webDir, 'index.html'), 'current html')
    writeFileSync(path.join(webDir, 'assets', 'new-hash.js'), 'current chunk')
    writeFileSync(path.join(webDir, 'assets', 'shared-hash.js'), 'same chunk')
    await run({ root, backendDir, webDir, previousWebDir, stagingDir })
  } finally { await rm(root, { recursive: true, force: true }) }
}

test('staging keeps the complete previous build in the compatibility window without changing the old release', async () => {
  await fixture(async (args) => {
    const result = stageRelease(args)
    const stagedWeb = path.join(args.stagingDir, 'web')
    const oldChunk = path.join(args.previousWebDir, 'assets', 'old-hash.js')
    const linkedChunk = path.join(stagedWeb, 'assets', 'old-hash.js')
    assert.equal(readFileSync(path.join(stagedWeb, 'index.html'), 'utf8'), 'current html')
    assert.equal(readFileSync(path.join(args.previousWebDir, 'index.html'), 'utf8'), 'previous html')
    assert.equal(readFileSync(path.join(stagedWeb, 'assets', 'new-hash.js'), 'utf8'), 'current chunk')
    assert.equal(readFileSync(path.join(args.stagingDir, 'dist', 'api.js'), 'utf8'), 'backend')
    assert.equal(statSync(oldChunk).ino, statSync(linkedChunk).ino)
    assert.ok(statSync(oldChunk).nlink >= 2)
    assert.notEqual(statSync(path.join(stagedWeb, 'index.html')).ino, statSync(path.join(args.previousWebDir, 'index.html')).ino)
    assert.equal(result.hardlinked, 1)
    assert.equal(result.copiedHistorical, 0)
    // Removing an old directory must not remove chunks from the new release.
    await rm(path.dirname(args.previousWebDir), { recursive: true })
    assert.equal(readFileSync(linkedChunk, 'utf8'), 'historical chunk')
  })
})

test('cross-volume or unsupported hardlinks fall back to copying, without changing old files', async () => {
  await fixture((args) => {
    const result = stageRelease({ ...args, linkFile() { throw Object.assign(new Error('cross-device'), { code: 'EXDEV' }) } })
    assert.equal(result.copiedHistorical, 1)
    assert.equal(result.hardlinked, 0)
    assert.equal(readFileSync(path.join(args.stagingDir, 'web', 'assets', 'old-hash.js'), 'utf8'), 'historical chunk')
    assert.equal(readFileSync(path.join(args.previousWebDir, 'index.html'), 'utf8'), 'previous html')
  })
})

test('resource inventories expire old builds without extending their deadline at every publish', async () => {
  await fixture(async (args) => {
    const now = Date.parse('2026-11-17T00:00:00Z')
    stageRelease({ ...args, now, compatibilityDays: 7 })
    const first = JSON.parse(readFileSync(path.join(args.stagingDir, 'web-resources.json'), 'utf8'))
    assert.equal(first.history.length, 1)
    assert.equal(first.history[0].expiresAt, '2026-11-24T00:00:00.000Z')
    const next = path.join(args.root, '.next.staging')
    stageRelease({ ...args, previousWebDir: path.join(args.stagingDir, 'web'), stagingDir: next, now: now + 86_400_000 })
    const second = JSON.parse(readFileSync(path.join(next, 'web-resources.json'), 'utf8'))
    assert.equal(second.history.find(build => build.id === first.history[0].id).expiresAt, first.history[0].expiresAt)
    const final = path.join(args.root, '.final.staging')
    stageRelease({ ...args, previousWebDir: path.join(next, 'web'), stagingDir: final, now: now + 8 * 86_400_000 })
    assert.equal(existsSync(path.join(final, 'web/assets/old-hash.js')), false)
    assert.equal(readFileSync(path.join(args.previousWebDir, 'assets/old-hash.js'), 'utf8'), 'historical chunk')
    assert.equal(readFileSync(path.join(final, 'web/assets/new-hash.js'), 'utf8'), 'current chunk')
  })
})

test('a missing retained lazy chunk or manifest path traversal refuses the new candidate', async () => {
  await fixture(async (args) => {
    stageRelease(args)
    await rm(path.join(args.stagingDir, 'web/assets/old-hash.js'))
    assert.throws(() => stageRelease({ ...args, previousWebDir: path.join(args.stagingDir, 'web'), stagingDir: path.join(args.root, '.broken') }), /ENOENT|resource_missing/)
    const manifestPath = path.join(args.stagingDir, 'web-resources.json')
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
    manifest.history[0].files[0].path = '../outside.js'
    writeFileSync(manifestPath, JSON.stringify(manifest))
    assert.throws(() => stageRelease({ ...args, previousWebDir: path.join(args.stagingDir, 'web'), stagingDir: path.join(args.root, '.unsafe') }), /resource_path_invalid/)
  })
})

test('a current fixed-name resource satisfies an identical retained historical resource', async () => {
  await fixture(async (args) => {
    const resourceRelativePath = 'downloads/AIBJ-WPS-Image-Helper.json'
    const previousResourcePath = path.join(args.previousWebDir, 'downloads', 'AIBJ-WPS-Image-Helper.json')
    const currentResourcePath = path.join(args.webDir, 'downloads', 'AIBJ-WPS-Image-Helper.json')
    mkdirSync(path.dirname(previousResourcePath), { recursive: true })
    mkdirSync(path.dirname(currentResourcePath), { recursive: true })
    writeFileSync(previousResourcePath, 'historical bytes')
    writeFileSync(currentResourcePath, 'intermediate bytes')

    const firstStagingDir = path.join(args.root, '.first.staging')
    stageRelease({ ...args, stagingDir: firstStagingDir })
    const firstManifest = JSON.parse(readFileSync(path.join(firstStagingDir, 'web-resources.json'), 'utf8'))
    assert.ok(firstManifest.history.some((build) => build.files.some((file) => file.path === resourceRelativePath)))
    assert.equal(readFileSync(path.join(firstStagingDir, 'web', 'downloads', 'AIBJ-WPS-Image-Helper.json'), 'utf8'), 'intermediate bytes')

    const returningWebDir = path.join(args.root, 'returning-build')
    const returningResourcePath = path.join(returningWebDir, 'downloads', 'AIBJ-WPS-Image-Helper.json')
    mkdirSync(path.dirname(returningResourcePath), { recursive: true })
    writeFileSync(returningResourcePath, 'historical bytes')
    const secondStagingDir = path.join(args.root, '.second.staging')
    stageRelease({
      backendDir: args.backendDir,
      webDir: returningWebDir,
      previousWebDir: path.join(firstStagingDir, 'web'),
      stagingDir: secondStagingDir,
    })

    assert.equal(readFileSync(path.join(secondStagingDir, 'web', 'downloads', 'AIBJ-WPS-Image-Helper.json'), 'utf8'), 'historical bytes')
  })
})

test('first publish works without an older release and refuses occupied or overlapping staging paths', async () => {
  await fixture((args) => {
    const result = stageRelease({ ...args, previousWebDir: undefined })
    assert.equal(result.hardlinked, 0)
    assert.equal(result.currentWebFiles, 3)
    assert.throws(() => stageRelease(args), /staging directory must be empty/)
    assert.throws(() => stageRelease({ ...args, stagingDir: path.join(args.webDir, 'nested') }), /overlap/)
    assert.equal(existsSync(path.join(args.webDir, 'nested')), false)
    assert.equal(readFileSync(path.join(args.webDir, 'index.html'), 'utf8'), 'current html')
  })
})

test('unexpected linking failures stop staging instead of silently degrading a broken input', async () => {
  await fixture((args) => {
    assert.throws(() => stageRelease({ ...args, linkFile() { throw Object.assign(new Error('source disappeared'), { code: 'ENOENT' }) } }), /source disappeared/)
    assert.equal(readFileSync(path.join(args.previousWebDir, 'index.html'), 'utf8'), 'previous html')
  })
})
