import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import test from 'node:test'

test('service ACL fallback retains creation identity and rejects unobservable exits', { skip: process.platform !== 'win32' }, async () => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'aibj-cim-exit-'))
  try {
    const harness = path.join(tmp, 'cim-exit.ps1')
    await writeFile(harness, `param([string]$Helper)
$ErrorActionPreference = 'Stop'
$ast = [System.Management.Automation.Language.Parser]::ParseFile($Helper, [ref]$null, [ref]$null)
$function = $ast.Find({ param($node) $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq 'Open-AibjProcessExitMonitor' }, $true)
Invoke-Expression $function.Extent.Text
$script:birth = [datetime]'2026-10-29T10:00:00Z'
$script:exists = $true
$script:queryFails = $false
$script:nativeError = 5
function Open-AibjProcessQueryHandle([int]$ProcessId) { throw [ComponentModel.Win32Exception]::new($script:nativeError) }
function Get-Process { param($Id, $ErrorAction) if ($script:exists) { [pscustomobject]@{ Id = $Id } } }
function Get-CimInstance {
  param($ClassName, $Filter, $Property, $ErrorAction)
  if ($script:queryFails) { throw 'CIM unavailable' }
  if ($script:exists) { [pscustomobject]@{ ProcessId = 12345; CreationDate = $script:birth } }
}
$monitor = Open-AibjProcessExitMonitor 12345
if ($monitor.IsExited()) { throw 'A live original Worker must remain live' }
$script:birth = $script:birth.AddSeconds(1)
if (-not $monitor.IsExited()) { throw 'PID reuse must count as the original process exiting' }
$script:exists = $false
if (-not $monitor.IsExited()) { throw 'An absent process must count as exited' }
$script:exists = $true
$script:queryFails = $true
$failed = $false
try { $ignored = $monitor.IsExited() } catch { $failed = $true }
if (-not $failed) { throw 'CIM failure must not be accepted as successful exit' }
$script:queryFails = $false
$script:birth = $null
$failed = $false
try { $ignored = Open-AibjProcessExitMonitor 12345 } catch { $failed = $true }
if (-not $failed) { throw 'Missing creation identity must fail before any stop request' }
$script:nativeError = 8
$failed = $false
try { $ignored = Open-AibjProcessExitMonitor 12345 } catch { $failed = $true }
if (-not $failed) { throw 'Unrelated native errors must not be hidden by fallback' }
$script:exists = $false
if ($null -ne (Open-AibjProcessExitMonitor 12345)) { throw 'An already exited process needs no monitor' }
$monitor.Dispose()
'cim-identity-regressions-passed'
`)
    const output = execFileSync('pwsh.exe', ['-NoProfile', '-File', harness, '-Helper', path.join(import.meta.dirname, 'windows/AIBJ-WorkerStop.ps1')], { encoding: 'utf8', windowsHide: true, timeout: 10_000 })
    assert.match(output, /cim-identity-regressions-passed/)
  } finally { await rm(tmp, { recursive: true, force: true }) }
})
