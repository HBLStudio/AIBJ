import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

const publishScript = path.resolve(import.meta.dirname, 'windows/AIBJ-WorkerStop.ps1')

test('publish waits for the original Worker rather than polling a reusable PID', async () => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'aibj-worker-stop-'))
  try {
    const harness = path.join(tmp, 'worker-stop.ps1')
    await writeFile(harness, `param([string]$PublishScript)
$ErrorActionPreference = 'Stop'
$ast = [System.Management.Automation.Language.Parser]::ParseFile($PublishScript, [ref]$null, [ref]$null)
$function = $ast.Find({ param($node)
  $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq 'Request-AibjWorkerStop'
}, $true)
Invoke-Expression $function.Extent.Text

function Assert-Equal($actual, $expected, [string]$message) {
  if ($actual -ne $expected) { throw "$message (actual=$actual expected=$expected)" }
}
function Reset-Worker([bool]$exists = $true, [bool]$identity = $true, [bool]$exits = $true) {
  $script:exists = $exists
  $script:identity = $identity
  $script:exits = $exits
  $script:lookupCount = 0
  $script:identityCount = 0
  $script:stopWrites = 0
  $script:waitCalls = 0
  $script:waitDenied = $false
  $script:disposed = $false
  $script:worker = [pscustomobject]@{ Handle = [IntPtr]1 }
  $script:worker | Add-Member ScriptMethod IsExited { return $script:exits -and $script:stopWrites -gt 0 }
  $script:worker | Add-Member ScriptMethod Refresh { }
  $script:worker | Add-Member ScriptMethod WaitForExit {
    param([int]$milliseconds)
    Assert-Equal $milliseconds 2000 'wait must honor the supplied timeout'
    $script:waitCalls++
    if ($script:waitDenied) {
      $this.HasExited = $true
      throw [System.ComponentModel.Win32Exception]::new(5)
    }
    return $script:exits
  }
  $script:worker | Add-Member ScriptMethod Dispose { $script:disposed = $true }
}
function Open-AibjProcessExitMonitor {
  param([int]$ProcessId)
  $script:lookupCount++
  if ($script:exists) { return $script:worker }
}
function Test-AibjProcessIdentity {
  param([int]$ProcessId, [string]$ExpectedEntryPoint)
  $script:identityCount++
  # After stop, identity queries can fail or refer to a reused PID.
  return $script:identity -and $script:stopWrites -eq 0
}
function Write-AibjWorkerStopControl {
  param([string]$Path, [int]$ProcessId)
  Assert-Equal $ProcessId 12345 'stop control must contain the validated PID'
  $script:stopWrites++
}

Reset-Worker
Request-AibjWorkerStop 12345 'isolated.stop' 2 'old-worker.js'
Assert-Equal $script:waitCalls 0 'query the original handle without requesting SYNCHRONIZE access'
Assert-Equal $script:lookupCount 1 'do not look up a potentially reused PID after stop'
Assert-Equal $script:identityCount 1 'validate identity once before stop'
Assert-Equal $script:stopWrites 1 'write stop exactly once'
Assert-Equal $script:disposed $true 'release the retained process handle'

Reset-Worker
$script:waitDenied = $true
Request-AibjWorkerStop 12345 'isolated.stop' 2 'old-worker.js'
Assert-Equal $script:stopWrites 1 'access-denied waiting must not repeat the stop request'
Assert-Equal $script:disposed $true 'release the retained handle after access-denied waiting'

Reset-Worker -exists $false
Request-AibjWorkerStop 12345 'isolated.stop' 2 'old-worker.js'
Assert-Equal $script:stopWrites 0 'already exited Worker needs no stop request'

Reset-Worker -identity $false
$caught = $false
try { Request-AibjWorkerStop 12345 'isolated.stop' 2 'old-worker.js' }
catch {
  if ($_.Exception.Message -notlike '*does not match its expected entrypoint*') { throw }
  $caught = $true
}
Assert-Equal $caught $true 'mismatched Worker must be rejected before stop'
Assert-Equal $script:stopWrites 0 'never write stop for an unvalidated process'
Assert-Equal $script:disposed $true 'release handle after identity failure'

Reset-Worker -exits $false
$caught = $false
try { Request-AibjWorkerStop 12345 'isolated.stop' 2 'old-worker.js' }
catch {
  if ($_.Exception.Message -notlike '*did not stop within 2 seconds*') { throw }
  $caught = $true
}
Assert-Equal $caught $true 'a live original Worker must still fail on timeout'
Assert-Equal $script:disposed $true 'release handle after timeout'
'worker-stop-regressions-passed'
`)
    const output = execFileSync('pwsh.exe', [
      '-NoProfile', '-File', harness, '-PublishScript', publishScript,
    ], { encoding: 'utf8', windowsHide: true, timeout: 15_000 })
    assert.match(output, /worker-stop-regressions-passed/)
  } finally {
    await rm(tmp, { recursive: true, force: true })
  }
})
