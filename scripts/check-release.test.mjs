import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { setImmediate as nextTurn } from 'node:timers/promises'
import { URL } from 'node:url'
import { checkPlan, runChecks, sourceSnapshot } from './check-release.mjs'

async function fixture(context) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'pcm-verify-'))
  context.after(() => rm(root, { recursive: true, force: true }))
  execFileSync('git', ['init', '--quiet'], { cwd: root, windowsHide: true })
  await writeFile(path.join(root, '.gitignore'), '.tmp/\nnode_modules/\n')
  await writeFile(path.join(root, 'source.ts'), 'one')
  execFileSync('git', ['add', 'source.ts'], { cwd: root, windowsHide: true })
  const calls = []
  const run = async command => { calls.push(command) }
  const options = { root, run, tier: 'standard', parallel: false, ci: false }
  return { root, calls, verify: override => runChecks({ ...options, ...override }) }
}

test('only matching checks transfer across tiers; full builds and the bundle gate always run in order', async context => {
  const { verify, calls } = await fixture(context)
  const quick = await verify({ tier: 'fast' })
  assert.ok(quick.executed.includes('test'))
  assert.ok(!calls.includes('test:scripts') && !calls.includes('build'))
  const standard = await verify()
  assert.deepEqual(standard.executed, ['test:coverage:check --workspace api', 'test:scripts'])
  assert.ok(standard.reused.includes('test:web'))
  assert.ok(!calls.includes('build'))
  calls.length = 0
  await verify({ tier: 'full' })
  assert.deepEqual(calls, ['build', 'check:bundle'])
  assert.throws(() => checkPlan('other'), /档位/)
})

test('editing tracked or adding and removing untracked inputs changes the snapshot, output noise does not', async context => {
  const { root } = await fixture(context)
  const initial = await sourceSnapshot(root)
  await writeFile(path.join(root, 'source.ts'), 'two')
  const changed = await sourceSnapshot(root)
  assert.notEqual(initial, changed)
  const added = path.join(root, 'extra.test.ts')
  await writeFile(added, 'extra')
  assert.notEqual(await sourceSnapshot(root), changed)
  await rm(added)
  await mkdir(path.join(root, 'output'))
  await writeFile(path.join(root, 'output', 'report.txt'), 'report')
  assert.equal(await sourceSnapshot(root), changed)
  await mkdir(path.join(root, 'node_modules'))
  await writeFile(path.join(root, 'node_modules', '.package-lock.json'), 'changed')
  assert.notEqual(await sourceSnapshot(root), changed)
})

test('a failed group waits for its sibling and only the successful sibling can be reused', async context => {
  const { verify } = await fixture(context)
  let active = 0
  let peak = 0
  await assert.rejects(verify({ parallel: true, run: async command => {
    peak = Math.max(peak, ++active)
    await nextTurn()
    active--
    if (command === 'lint') throw new Error('bad lint')
  } }), /bad lint/)
  assert.equal(active, 0)
  assert.equal(peak, 2)
  const retried = await verify()
  assert.deepEqual(retried.reused, ['typecheck'])
  assert.ok(retried.executed.includes('lint'))
  assert.ok(retried.executed.includes('test:scripts'))
})

test('source drift during checks makes the entire run unusable', async context => {
  const { root, verify } = await fixture(context)
  await assert.rejects(verify({ run: async command => {
    if (command === 'test:web') await writeFile(path.join(root, 'source.ts'), 'two')
  } }), /源码发生变化/)
  await writeFile(path.join(root, 'source.ts'), 'one')
  assert.deepEqual((await verify()).reused, [])
})

test('CI, forced checks, expired entries, invalid clocks and malformed records never count as a pass', async context => {
  const { root, verify } = await fixture(context)
  let clock = Date.now()
  const now = () => clock
  await verify({ now })
  assert.equal((await verify({ now })).executed.length, 0)
  for (const override of [{ ci: true }, { fresh: true }]) assert.deepEqual((await verify({ now, ...override })).reused, [])
  clock += 6 * 3600 * 1000
  assert.deepEqual((await verify({ now })).reused, [])
  clock -= 1000
  assert.deepEqual((await verify({ now })).reused, [])
  await writeFile(path.join(root, '.tmp/release-checks/passed.json'), '{')
  assert.deepEqual((await verify({ now })).reused, [])
})

test('the production build and actual bundle budget run before migrations and database checks', async () => {
  const publish = await readFile(new URL('./windows/Publish-AIBJ.ps1', import.meta.url), 'utf8')
  assert.match(publish, /if \(-not \$SkipBuild\) \{\s*Invoke-Checked \$npmPath @\('run', 'build'\) \$SourceRoot\s*Invoke-Checked \$npmPath @\('run', 'check:bundle'\) \$SourceRoot\s*\}\s*if \(-not \$SkipMigration\) \{ Invoke-BackwardCompatibleMigrations \}\s*Invoke-StrictDatabaseHealth/)
  assert.match(publish, /Join-Path \$SourceRoot 'dist'/)
  assert.match(publish, /Join-Path \$SourceRoot 'web\\dist'/)
  assert.match(publish, /'--project-root', \$ProjectRoot, '--source-root', \$SourceRoot, '--release-dir', \$stagingDir/)
  assert.match(publish, /Join-Path \$ProjectRoot 'deploy\\state\.json'/)
})

test('a forced failed rerun clears earlier passes and a failed full build is never reusable', async context => {
  const { verify } = await fixture(context)
  await verify()
  await assert.rejects(verify({ fresh: true, run: async () => { throw new Error('failed on retry') } }), /failed on retry/)
  assert.deepEqual((await verify()).reused, [])
  const calls = []
  await assert.rejects(verify({ tier: 'full', run: async command => {
    calls.push(command)
    if (command === 'build') throw new Error('build failed')
  } }), /build failed/)
  assert.deepEqual(calls, ['build'])
  await verify({ tier: 'full', run: async command => { calls.push(command) } })
  assert.deepEqual(calls, ['build', 'build', 'check:bundle'])
})
