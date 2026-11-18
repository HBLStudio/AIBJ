import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import test from 'node:test'
import { extractWinSWLoggingAssemblies, winSWComponentSkipReason } from './test-support/winsw-logging-fixture.mjs'
import { inspectOriginalLoggingEvidence, inspectRecordedWinSWLoggingEvidence } from './test-support/winsw-logging-evidence.mjs'

// Read-only evidence checks. A green result does not establish safe rotation.
// No production archive/deletion entry point is shipped by this change.
const binary = 'C:/ProgramData/AIBJ/winsw/winsw.exe'
const probe = path.resolve('scripts/test-support/WinSW-LoggingProbe.ps1')
const original = path.resolve('output/winsw-logging-experiment')
const evidence = path.resolve('output/winsw-logging-verification')
const localEvidence = existsSync(path.join(original, 'WrapperRace.json'))
const evidenceSkip = localEvidence ? false : 'original local WinSW experiment evidence is not present in this checkout'

async function freezeOrVerify(name, report) {
  await mkdir(evidence, { recursive: true })
  const target = path.join(evidence, name)
  if (existsSync(target)) assert.deepEqual(JSON.parse(await readFile(target, 'utf8')), report)
  else await writeFile(target, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' })
}

async function temporary(run) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'aibj-winsw-readonly-'))
  try { await run(directory) } finally {
    const relative = path.relative(os.tmpdir(), directory)
    assert.ok(!relative.includes(path.sep) && relative.startsWith('aibj-winsw-readonly-'))
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}

test('original 85 missing events and every retained fragment remain independently verifiable', { skip: evidenceSkip }, async () => {
  const report = await inspectOriginalLoggingEvidence(original)
  assert.equal(report.requested, 50100)
  assert.equal(report.missing.length, 85)
  assert.equal(report.files.length, 391)
  assert.equal(report.recovered, 50015)
  await freezeOrVerify('original-loss-evidence.json', report)
})

test('retained real size/time, size and native-configuration results remain negative capability evidence',
  { skip: evidenceSkip }, async () => {
    const report = await inspectRecordedWinSWLoggingEvidence(original, path.resolve('output/winsw-2.12.0-source'))
    await freezeOrVerify('recorded-component-evidence.json', report)
  })

test('availability gate skips a missing component but never treats unexpected bytes as absence', async () => {
  await temporary(async directory => {
    const candidate = path.join(directory, 'damaged-package.exe')
    assert.match(winSWComponentSkipReason('win32', candidate), /not installed.*no download/)
    // Deliberately invalid package bytes only exercise rejection. They are never
    // loaded or presented as a real assembly or a successful WinSW experiment.
    await writeFile(candidate, 'invalid package for checksum rejection')
    assert.equal(winSWComponentSkipReason('win32', candidate), false)
    await assert.rejects(extractWinSWLoggingAssemblies(candidate, directory), /winsw_probe_binary_not_reviewed/)
    assert.deepEqual(await readdir(directory), ['damaged-package.exe'])
  })
})

// Clean windows-latest has no reviewed installation and reports the reason.
// If the path exists, checksum/extraction/load failures are real test failures.
test('installed reviewed WinSW assemblies expose the actual logger identity without running a service command',
  { skip: winSWComponentSkipReason(process.platform, binary), timeout: 30000 }, async () => {
    await temporary(async directory => {
      const component = await extractWinSWLoggingAssemblies(binary, directory)
      const result = spawnSync('pwsh.exe', ['-NoProfile', '-NonInteractive', '-File', probe,
        '-Directory', directory, '-Mode', 'Inspect'], { windowsHide: true, encoding: 'utf8', timeout: 20000 })
      assert.equal(result.status, 0, result.stderr)
      assert.equal(result.stderr, '')
      const identity = JSON.parse(result.stdout)
      assert.match(identity.log4net, /log4net, Version=2\.0\.12\.0,/)
      assert.equal(identity.attributes.some(name => /XmlConfigurator/.test(name)), false)
      assert.ok(identity.constructors.some(name => name.includes('Int32')))
      await freezeOrVerify('installed-component-identity.json', { ...component, identity })
    })
  })
