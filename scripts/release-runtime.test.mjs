import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { sealReleaseRuntime, verifyReleaseRuntime } from './release-runtime.mjs'
import { mapRuntimeFiles } from './release-runtime-files.mjs'
import { setImmediate as nextTurn } from 'node:timers/promises'

test('bounded runtime operations preserve manifest order without starting all files at once', async () => {
  const items = Array.from({ length: 31 }, (_, index) => index)
  let active = 0
  let peak = 0
  const result = await mapRuntimeFiles(items, async index => {
    peak = Math.max(peak, ++active)
    if (index % 2 === 0) await nextTurn()
    active--
    return index
  })
  assert.ok(peak > 1 && peak <= 6)
  assert.deepEqual(result, items)
})

test('a failed runtime operation drains active copies before cleanup and stops taking work', async () => {
  const finished = []
  const items = Array.from({ length: 40 }, (_, index) => index)
  await assert.rejects(mapRuntimeFiles(items, async index => {
    if (index === 0) throw new Error('copy failed')
    await nextTurn()
    finished.push(index)
  }), /copy failed/)
  assert.deepEqual(finished, [1, 2, 3, 4, 5])
})

async function fixture(run) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'aibj-runtime-seal-'))
  const releaseDir = path.join(root, 'releases', '20261117-000000000')
  try {
    for (const dir of ['api', 'worker', 'api/assets', 'node_modules/probe', 'releases/20261117-000000000/dist/api/src']) {
      await mkdir(path.join(root, dir), { recursive: true })
    }
    await writeFile(path.join(root, 'package.json'), JSON.stringify({ name: 'aibj', type: 'module', dependencies: { probe: '1.0.0' } }))
    for (const name of ['api', 'worker']) await writeFile(path.join(root, name, 'package.json'), '{"dependencies":{}}')
    await writeFile(path.join(root, 'api/assets/template.txt'), 'original template')
    await writeFile(path.join(root, 'node_modules/probe/package.json'), '{"name":"probe","version":"1.0.0","type":"module","exports":"./index.js"}')
    await writeFile(path.join(root, 'node_modules/probe/index.js'), 'export default "old-dependency"')
    await writeFile(path.join(root, 'package-lock.json'), JSON.stringify({
      lockfileVersion: 3, packages: { '': {}, 'node_modules/probe': { version: '1.0.0', integrity: 'sha512-test', dev: false } },
    }))
    await writeFile(path.join(releaseDir, 'dist/api/src/index.js'), 'import probe from "probe"; console.log(probe)')
    await run({ projectRoot: root, releaseDir, nodeExe: process.execPath })
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) }
}

test('existing release keeps the real old entry runnable after root dependencies are upgraded and removed', async () => {
  await fixture(async (args) => {
    const entry = path.join(args.releaseDir, 'dist/api/src/index.js')
    assert.equal(execFileSync(process.execPath, [entry], { encoding: 'utf8' }).trim(), 'old-dependency')
    const sealed = await sealReleaseRuntime(args)
    assert.ok(sealed.dependencies >= 1)
    await writeFile(path.join(args.projectRoot, 'node_modules/probe/index.js'), 'throw new Error("upgraded and incompatible")')
    assert.equal(execFileSync(sealed.nodeExe, [entry], { encoding: 'utf8' }).trim(), 'old-dependency')
    await rm(path.join(args.projectRoot, 'node_modules'), { recursive: true })
    const verified = await verifyReleaseRuntime(args.releaseDir)
    assert.ok(verified.resolutions.every(item => item.resolved.startsWith(args.releaseDir + path.sep)))
    assert.equal(execFileSync(verified.nodeExe, [entry], { encoding: 'utf8' }).trim(), 'old-dependency')
    assert.equal(await readFile(path.join(args.releaseDir, 'api/assets/template.txt'), 'utf8'), 'original template')
  })
})

test('manifest contains runtime metadata and hashes but no process environment values', async () => {
  await fixture(async (args) => {
    process.env.AIBJ_SEAL_TEST_SECRET = 'synthetic-value-that-must-not-be-persisted'
    try {
      await sealReleaseRuntime(args)
      const text = await readFile(path.join(args.releaseDir, '.runtime/manifest.json'), 'utf8')
      const manifest = JSON.parse(text)
      assert.equal(manifest.platform, process.platform)
      assert.equal(manifest.architecture, process.arch)
      assert.equal(manifest.nodeVersion, process.version)
      assert.ok(manifest.files.some(file => file.path.startsWith('node_modules/probe/')))
      assert.ok(!text.includes(process.env.AIBJ_SEAL_TEST_SECRET))
      assert.ok(!text.includes('AIBJ_SEAL_TEST_SECRET'))
    } finally { delete process.env.AIBJ_SEAL_TEST_SECRET }
  })
})

test('sealed dependency corruption refuses verification and resealing never overwrites the old snapshot', async () => {
  await fixture(async (args) => {
    await sealReleaseRuntime(args)
    await writeFile(path.join(args.releaseDir, 'node_modules/probe/index.js'), 'corrupt')
    await assert.rejects(verifyReleaseRuntime(args.releaseDir), /runtime_file_changed/)
    await assert.rejects(sealReleaseRuntime(args), /runtime_file_changed/)
    assert.equal(await readFile(path.join(args.releaseDir, 'node_modules/probe/index.js'), 'utf8'), 'corrupt')
  })
})

test('missing or mismatched mandatory installed dependencies fail before any release content is added', async () => {
  await fixture(async (args) => {
    await writeFile(path.join(args.projectRoot, 'node_modules/probe/package.json'), '{"name":"probe","version":"2.0.0"}')
    await assert.rejects(sealReleaseRuntime(args), /runtime_dependency_version_mismatch/)
    await assert.rejects(readFile(path.join(args.releaseDir, '.runtime/manifest.json')), /ENOENT/)
    await assert.rejects(readFile(path.join(args.releaseDir, 'node_modules/probe/index.js')), /ENOENT/)
  })
})

test('only a real release below the selected repository can be sealed', async () => {
  await fixture(async (args) => {
    await assert.rejects(sealReleaseRuntime({ ...args, releaseDir: args.projectRoot }), /runtime_release_outside_releases/)
  })
})
/* global process */
