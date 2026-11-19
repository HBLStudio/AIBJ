function Restore-AibjActiveRuntime([hashtable]$state) {
  foreach ($key in @('releaseDir', 'releaseId', 'apiPort', 'workerStopFile', 'workerReadyFile')) {
    if (-not $state[$key]) { throw "State file must contain $key for recovery" }
  }
  $releaseDir = [IO.Path]::GetFullPath([string]$state.releaseDir)
  $releaseDirFull = $releaseDir.TrimEnd('\') + '\'
  if (-not $releaseDirFull.StartsWith($releaseRootFull, [StringComparison]::OrdinalIgnoreCase)) {
    throw "State releaseDir is outside the releases directory: $($state.releaseDir)"
  }
  $workerStopFile = [IO.Path]::GetFullPath([string]$state.workerStopFile)
  $workerReadyFile = [IO.Path]::GetFullPath([string]$state.workerReadyFile)
  if (-not $workerStopFile.StartsWith($releaseDirFull, [StringComparison]::OrdinalIgnoreCase) -or -not $workerReadyFile.StartsWith($releaseDirFull, [StringComparison]::OrdinalIgnoreCase)) {
    throw 'State Worker control files are outside the active release directory'
  }
  $apiPort = [int]$state.apiPort
  if ($apiPort -notin @($BluePort, $GreenPort)) { throw "State API port is outside the blue/green pair: $apiPort" }
  $apiEntry = Join-Path $releaseDir 'dist\api\src\index.js'
  $workerEntry = Join-Path $releaseDir 'dist\worker\src\index.js'
  if (-not (Test-Path $apiEntry) -or -not (Test-Path $workerEntry)) { throw "Published release is missing API or Worker entrypoint: $releaseDir" }

  $apiProcess = $null
  $apiPid = if ($state.apiPid) { [int]$state.apiPid } else { 0 }
  if ($apiPid -gt 0 -and (Get-Process -Id $apiPid -ErrorAction SilentlyContinue)) {
    if (-not (Test-AibjProcessIdentity $apiPid $apiEntry)) { throw "State API PID $apiPid does not match the active release entrypoint" }
    $apiProcess = Get-Process -Id $apiPid -ErrorAction Stop
  } else {
    Assert-PortAvailable $apiPort
    $apiProcess = Start-AibjProcess $apiEntry 'api'
    $state.apiPid = $apiProcess.Id
    Write-RecoveredState $state
  }
  Wait-ApiReady $apiPort ([string]$state.releaseId) $apiProcess

  $workerProcess = $null
  $workerPid = if ($state.workerPid) { [int]$state.workerPid } else { 0 }
  if ($workerPid -gt 0 -and (Get-Process -Id $workerPid -ErrorAction SilentlyContinue)) {
    if (-not (Test-AibjProcessIdentity $workerPid $workerEntry)) { throw "State Worker PID $workerPid does not match the active release entrypoint" }
    $workerProcess = Get-Process -Id $workerPid -ErrorAction Stop
    Wait-WorkerReady $workerProcess $workerReadyFile
  } else {
    if (Test-Path $workerStopFile) { Remove-Item -Force $workerStopFile }
    if (Test-Path $workerReadyFile) { Remove-Item -Force $workerReadyFile }
    $workerProcess = Start-AibjProcess $workerEntry 'worker'
    $state.workerPid = $workerProcess.Id
    Write-RecoveredState $state
    Wait-WorkerReady $workerProcess $workerReadyFile
  }
  return @{ ApiProcess = $apiProcess; WorkerProcess = $workerProcess; ReleaseDir = $releaseDir }
}

function Restore-AibjCommittedTransitionRuntime([hashtable]$Transition) {
  if (-not (Test-Path -LiteralPath $StatePath)) { return }
  $committed = Get-Content -Raw -LiteralPath $StatePath | ConvertFrom-Json -AsHashtable
  if ([string]$committed.releaseId -ne [string]$Transition.targetState.releaseId) { return }
  if ([int]$committed.apiPort -ne [int]$Transition.targetState.apiPort) {
    throw 'Committed state API port does not match the transition target'
  }
  foreach ($key in @('releaseDir', 'workerStopFile', 'workerReadyFile')) {
    if (-not $committed[$key] -or
        [IO.Path]::GetFullPath([string]$committed[$key]) -ne [IO.Path]::GetFullPath([string]$Transition.targetState[$key])) {
      throw "Committed state $key does not match the transition target"
    }
  }
  $apiPid = if ($committed.apiPid) { [int]$committed.apiPid } else { 0 }
  $workerPid = if ($committed.workerPid) { [int]$committed.workerPid } else { 0 }
  $apiPresent = $apiPid -gt 0 -and [bool](Get-Process -Id $apiPid -ErrorAction SilentlyContinue)
  $workerPresent = $workerPid -gt 0 -and [bool](Get-Process -Id $workerPid -ErrorAction SilentlyContinue)
  if ($apiPresent -and -not (Test-AibjProcessIdentity $apiPid (Join-Path $committed.releaseDir 'dist\api\src\index.js'))) {
    throw "State API PID $apiPid does not match the active release entrypoint"
  }
  if ($workerPresent -and -not (Test-AibjProcessIdentity $workerPid (Join-Path $committed.releaseDir 'dist\worker\src\index.js'))) {
    throw "State Worker PID $workerPid does not match the active release entrypoint"
  }
  $restoreMissingRuntime = -not $apiPresent
  if ($apiPresent -and -not $workerPresent) {
    try {
      $apiReady = Invoke-RestMethod -Uri "http://127.0.0.1:$($committed.apiPort)/readyz" -TimeoutSec 3
      $restoreMissingRuntime = [string]$apiReady.releaseId -eq [string]$committed.releaseId
    } catch { $restoreMissingRuntime = $false }
  }
  # Restore missing committed processes before waiting for old-release cleanup.
  # A live draining target may be part of an interrupted rollback; its readiness
  # and teardown must remain with the existing transition recovery branches.
  if ($restoreMissingRuntime) { Restore-AibjActiveRuntime $committed | Out-Null }
  $Transition.targetState = $committed
  $candidateTransitionPath = "$transitionPath.recovery.tmp"
  Write-AibjDurableText $candidateTransitionPath ($Transition | ConvertTo-Json -Depth 10)
  Move-Item -LiteralPath $candidateTransitionPath -Destination $transitionPath -Force
}
