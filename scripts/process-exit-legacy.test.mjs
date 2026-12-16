import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import test from 'node:test'

for (const exitCode of [0, 259]) {
  test('cached legacy query handle observes original Worker exit code ' + exitCode, { skip: process.platform !== 'win32' }, async () => {
    const tmp = await mkdtemp(path.join(os.tmpdir(), 'aibj-legacy-exit-'))
    const stopFile = path.join(tmp, 'worker.stop')
    const entryPoint = path.join(tmp, 'worker.mjs')
    let child
    let exited
    try {
      await writeFile(entryPoint, "import { readFileSync } from 'node:fs'; setInterval(() => { try { if (readFileSync(process.argv[2], 'utf8') === String(process.pid)) process.exit(Number(process.argv[3])); } catch {} }, 20); setTimeout(() => process.exit(99), 20000);")
      const harness = path.join(tmp, 'legacy-exit.ps1')
      await writeFile(harness, [
        'param([string]$Helper, [string]$Identity, [int]$ProcessId, [string]$EntryPoint, [string]$StopFile)',
        "$ErrorActionPreference = 'Stop'",
        '. $Identity',
        "$legacy = [IO.File]::ReadAllLines($Helper) | Where-Object { -not $_.TrimStart().StartsWith('public bool IsExited()') }",
        'Invoke-Expression ($legacy -join [Environment]::NewLine)',
        "if ([AibjQueryOnlyProcess].GetMethod('IsExited')) { throw 'Fixture must cache a legacy class without IsExited' }",
        '. $Helper',
        'function Write-AibjDurableText([string]$Path, [string]$Value) { [IO.File]::WriteAllText($Path, $Value) }',
        '$original = Open-AibjProcessExitMonitor $ProcessId',
        'try {',
        "  if ($original.IsExited()) { throw 'A live legacy Worker must remain live' }",
        '  Request-AibjWorkerStop $ProcessId $StopFile 5 $EntryPoint',
        "  if (-not $original.IsExited()) { throw 'Retained legacy monitor must observe original exit' }",
        "  if ([IO.File]::ReadAllText($StopFile) -ne [string]$ProcessId) { throw 'Stop control must target the verified original PID' }",
        "  'legacy-query-stop-passed'",
        '} finally { $original.Dispose() }',
      ].join(String.fromCharCode(10)))
      child = spawn(process.execPath, [entryPoint, stopFile, String(exitCode)], { stdio: 'ignore', windowsHide: true })
      exited = new Promise((resolve, reject) => { child.once('error', reject); child.once('exit', resolve) })
      const output = execFileSync('pwsh.exe', [
        '-NoProfile', '-File', harness,
        '-Helper', path.join(import.meta.dirname, 'windows/AIBJ-WorkerStop.ps1'),
        '-Identity', path.join(import.meta.dirname, 'windows/AIBJ-ProcessIdentity.ps1'),
        '-ProcessId', String(child.pid), '-EntryPoint', entryPoint, '-StopFile', stopFile,
      ], { encoding: 'utf8', windowsHide: true, timeout: 30_000 })
      assert.match(output, /legacy-query-stop-passed/)
      assert.equal(await exited, exitCode)
    } finally {
      if (child && child.exitCode === null) { await writeFile(stopFile, String(child.pid)); await exited }
      await rm(tmp, { recursive: true, force: true })
    }
  })
}
