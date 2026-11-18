/* global process */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cp, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { sealReleaseRuntime, verifyReleaseRuntime } from './release-runtime.mjs'

test('real installed image dependency and its native binary survive root corruption and removal in an isolated release', async () => {
  const repository = path.resolve(import.meta.dirname, '..')
  const installedLock = JSON.parse(await readFile(path.join(repository, 'package-lock.json'), 'utf8'))
  const temporary = await mkdtemp(path.join(os.tmpdir(), 'aibj-native-runtime-'))
  const release = path.join(temporary, 'releases', '20261117-000000000')
  try {
    const packages = { '': {} }
    const pending = ['node_modules/sharp']
    while (pending.length) {
      const relative = pending.shift()
      if (packages[relative]) continue
      const record = installedLock.packages[relative]
      assert.ok(record, `lock record required for ${relative}`)
      const source = path.join(repository, relative)
      if (!await stat(source).catch(() => null)) {
        assert.ok(record.optional, `mandatory dependency absent: ${relative}`)
        continue
      }
      packages[relative] = { ...record, dev: false }
      await cp(source, path.join(temporary, relative), { recursive: true })
      for (const name of Object.keys({ ...record.dependencies, ...record.optionalDependencies })) {
        let ancestor = relative
        let target
        while (ancestor) {
          const candidate = `${ancestor}/node_modules/${name}`
          if (installedLock.packages[candidate]) { target = candidate; break }
          const index = ancestor.lastIndexOf('/node_modules/')
          ancestor = index < 0 ? '' : ancestor.slice(0, index)
        }
        target ??= `node_modules/${name}`
        assert.ok(installedLock.packages[target], `transitive lock record required: ${name}`)
        pending.push(target)
      }
    }
    await writeFile(path.join(temporary, 'package-lock.json'), JSON.stringify({ lockfileVersion: 3, packages }))
    await writeFile(path.join(temporary, 'package.json'), JSON.stringify({ type: 'module', dependencies: { sharp: packages['node_modules/sharp'].version } }))
    const code = `import sharp from 'sharp';
const png = await sharp({create:{width:2,height:3,channels:4,background:{r:1,g:2,b:3,alpha:1}}}).png().toBuffer();
const metadata = await sharp(png).metadata();
console.log(JSON.stringify({width:metadata.width,height:metadata.height,format:metadata.format,version:sharp.versions.sharp}));`
    for (const component of ['api', 'worker']) {
      const directory = path.join(release, 'dist', component, 'src')
      await mkdir(directory, { recursive: true })
      await writeFile(path.join(directory, 'index.js'), code)
    }
    const entry = path.join(release, 'dist/api/src/index.js')
    const execute = node => JSON.parse(execFileSync(node, [entry], { encoding: 'utf8', windowsHide: true, timeout: 30_000 }))
    const expected = { width: 2, height: 3, format: 'png', version: packages['node_modules/sharp'].version }
    assert.deepEqual(execute(process.execPath), expected)
    const sealed = await sealReleaseRuntime({ projectRoot: temporary, releaseDir: release, nodeExe: process.execPath })
    await writeFile(path.join(temporary, 'node_modules/sharp/lib/index.js'), 'throw new Error("root sharp upgraded or corrupted")')
    assert.deepEqual(execute(sealed.nodeExe), expected)
    await rm(path.join(temporary, 'node_modules'), { recursive: true })
    const verified = await verifyReleaseRuntime(release)
    assert.equal(verified.resolutions.length, 2)
    assert.deepEqual(execute(verified.nodeExe), expected)
  } finally { await rm(temporary, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) }
})
