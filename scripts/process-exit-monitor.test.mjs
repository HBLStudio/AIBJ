import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import test from 'node:test'

const windowsDir = path.resolve(import.meta.dirname, 'windows')

for (const forceCim of [false, true]) for (const exitCode of [0, 259]) {
  test(`${forceCim ? 'CIM creation identity' : 'query-only handles'} observes the original Windows process exiting with code ${exitCode}`, { skip: process.platform !== 'win32' }, async () => {
    const tmp = await mkdtemp(path.join(os.tmpdir(), 'aibj-query-exit-'))
    let child
    let exited
    try {
      const entryPoint = path.join(tmp, 'worker.mjs')
      const stopFile = path.join(tmp, 'worker.stop')
      await writeFile(entryPoint, `import { readFileSync } from 'node:fs';
setInterval(() => { try { if (readFileSync(process.argv[2], 'utf8') === String(process.pid)) process.exit(Number(process.argv[3])); } catch {} }, 20);
setTimeout(() => process.exit(99), 10000);
`)
      const harness = path.join(tmp, 'query-exit.ps1')
      await writeFile(harness, `param([string]$Helper, [string]$Identity, [int]$ProcessId, [string]$EntryPoint, [string]$StopFile, [switch]$ForceCim)
$ErrorActionPreference = 'Stop'
. $Identity
. $Helper
if ($ForceCim) { function Open-AibjProcessQueryHandle([int]$ProcessId) { throw [ComponentModel.Win32Exception]::new(5) } }
function Write-AibjDurableText([string]$Path, [string]$Value) { [IO.File]::WriteAllText($Path, $Value) }
$original = Open-AibjProcessExitMonitor $ProcessId
[IO.File]::WriteAllText($StopFile, 'stale-stop')
# Match libuv's sharing while holding the old file open. An exclusive
# FileShare.None writer deterministically fails under this condition.
$reader = [IO.File]::Open($StopFile, [IO.FileMode]::Open, [IO.FileAccess]::Read, ([IO.FileShare]::ReadWrite -bor [IO.FileShare]::Delete))
try {
  $exclusiveWriteBlocked = $false
  try { $exclusive = [IO.File]::Open($StopFile, [IO.FileMode]::Open, [IO.FileAccess]::Write, [IO.FileShare]::None); $exclusive.Dispose() }
  catch [IO.IOException] { $exclusiveWriteBlocked = $true }
  if (-not $exclusiveWriteBlocked) { throw 'Fixture failed to reproduce the exclusive stop-file write conflict' }
  if ($original.IsExited()) { throw 'Original worker unexpectedly exited before stop' }
  Request-AibjWorkerStop $ProcessId $StopFile 5 $EntryPoint
  if (-not $original.IsExited()) { throw 'Original process monitor did not observe exit' }
  if ([IO.File]::ReadAllText($StopFile) -ne [string]$ProcessId) { throw 'Incorrect stop control' }
  'query-only-stop-passed'
} finally { $reader.Dispose(); $original.Dispose() }
`)
      child = spawn(process.execPath, [entryPoint, stopFile, String(exitCode)], { stdio: 'ignore', windowsHide: true })
      exited = new Promise((resolve, reject) => { child.once('error', reject); child.once('exit', resolve) })
      const output = execFileSync('pwsh.exe', [
        '-NoProfile', '-File', harness, '-Helper', path.join(windowsDir, 'AIBJ-WorkerStop.ps1'),
        '-Identity', path.join(windowsDir, 'AIBJ-ProcessIdentity.ps1'),
        '-ProcessId', String(child.pid), '-EntryPoint', entryPoint, '-StopFile', stopFile,
        ...(forceCim ? ['-ForceCim'] : []),
      ], { encoding: 'utf8', windowsHide: true, timeout: 10_000 })
      assert.match(output, /query-only-stop-passed/)
      assert.equal(await exited, exitCode)
    } finally {
      if (child && child.exitCode === null) { await writeFile(path.join(tmp, 'worker.stop'), String(child.pid)); await exited }
      await rm(tmp, { recursive: true, force: true })
    }
  })
}
