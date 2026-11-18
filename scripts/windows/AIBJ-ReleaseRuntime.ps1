function Get-AibjReleaseRuntime([string]$EntryPoint) {
  $release = [IO.Path]::GetFullPath((Join-Path (Split-Path -Parent $EntryPoint) '..\..\..'))
  $marker = Join-Path $release '.runtime\manifest.json'
  if (-not (Test-Path -LiteralPath $marker)) {
    if (Test-Path -LiteralPath (Join-Path $release '.runtime')) {
      throw "Incomplete runtime snapshot at $release; restore its verified snapshot before restarting."
    }
    Write-Warning "Legacy release has no sealed runtime: $release. Recovery uses the verified current repository logging helper and still requires its original repository dependencies."
    $sourceResult = & $NodeExe (Join-Path $PSScriptRoot '..\release-logging.mjs') --repository
    if ($LASTEXITCODE -ne 0) { throw 'Repository logging helper verification failed.' }
    $sourceLogging = ($sourceResult -join "`n") | ConvertFrom-Json
    if (-not $sourceLogging.ok -or -not $sourceLogging.sink -or $sourceLogging.directoryName -ne 'managed-v4') { throw 'Unverified repository v4 logging metadata.' }
    return @{ Node = $NodeExe; Sink = [string]$sourceLogging.sink; DirectoryName = [string]$sourceLogging.directoryName; HelperVersion = [string]$sourceLogging.helperVersion }
  }
  if (-not $script:AibjVerifiedRuntimes) { $script:AibjVerifiedRuntimes = @{} }
  if (-not $script:AibjVerifiedRuntimes.ContainsKey($release)) {
    $validator = Join-Path $PSScriptRoot '..\release-runtime.mjs'
    $result = & $NodeExe $validator --release-dir $release --verify
    if ($LASTEXITCODE -ne 0) { throw "Sealed runtime verification failed for $release; repository fallback is forbidden." }
    $verified = ($result -join "`n") | ConvertFrom-Json
    if (-not $verified.ok -or -not $verified.nodeExe) { throw 'Runtime validator returned no verified Node executable.' }
    $selection = $verified.logging
    # Selection is based on verified helper bytes even with no active pointer.
    if (-not $selection -or (Test-Path -LiteralPath (Join-Path $release '.runtime-logging\active.json'))) {
      $selector = Join-Path $PSScriptRoot '..\release-logging.mjs'
      $selectionResult = & ([string]$verified.nodeExe) $selector --select --release-dir $release
      if ($LASTEXITCODE -ne 0) { throw "Versioned logging verification failed for $release; fallback is forbidden." }
      $selection = ($selectionResult -join "`n") | ConvertFrom-Json
      if (-not $selection.ok -or -not $selection.sink) { throw 'Logging selector returned no verified helper.' }
    }
    if (-not $selection.sink -or $selection.directoryName -notin @('managed', 'managed-v3', 'managed-v4')) { throw 'Logging selector returned unverified protocol metadata.' }
    $script:AibjVerifiedRuntimes[$release] = @{ Node = [string]$verified.nodeExe; Sink = [string]$selection.sink; DirectoryName = [string]$selection.directoryName; HelperVersion = [string]$selection.helperVersion }
  }
  return $script:AibjVerifiedRuntimes[$release]
}

function Start-AibjManagedProcess([string]$EntryPoint, [hashtable]$Overrides, [string]$Stdout, [string]$Stderr) {
  $runtime = Get-AibjReleaseRuntime $EntryPoint
  $bootstrapOut = "$Stdout.bootstrap"
  $bootstrapErr = "$Stderr.bootstrap"
  $directory = Join-Path (Split-Path -Parent $Stdout) $runtime.DirectoryName
  $fallbackDirectory = Join-Path (Split-Path -Parent $directory) "$($runtime.DirectoryName)-fallback"
  $Stdout = Join-Path $directory (Split-Path -Leaf $Stdout)
  $Stderr = Join-Path $directory (Split-Path -Leaf $Stderr)
  New-Item -ItemType Directory -Force -Path $directory | Out-Null
  $Overrides.NODE_OPTIONS = ''
  $Overrides.NODE_PATH = ''
  $Overrides.AIBJ_MANAGED_LOG_DIR = $directory
  $Overrides.AIBJ_MANAGED_LOG_FALLBACK_DIR = $fallbackDirectory
  $Overrides.AIBJ_MANAGED_LOG_OUT = Split-Path -Leaf $Stdout
  $Overrides.AIBJ_MANAGED_LOG_ERR = Split-Path -Leaf $Stderr
  $sinkUrl = ([Uri]([IO.Path]::GetFullPath($runtime.Sink))).AbsoluteUri
  # Startup/native descriptor output and sticky logging-failure fallback use
  # redirected handles. Fallback is a maintenance state without managed limits.
  # Managed files open per write so Windows can archive active process output.
  $process = Start-Process -FilePath $runtime.Node -ArgumentList @('--import', "`"$sinkUrl`"", "`"$EntryPoint`"") -WorkingDirectory $ProjectRoot -Environment (Get-ChildEnvironment $Overrides) -RedirectStandardOutput $bootstrapOut -RedirectStandardError $bootstrapErr -PassThru -WindowStyle Hidden
  $process | Add-Member -NotePropertyName ErrorLogPath -NotePropertyValue $Stderr
  $process | Add-Member -NotePropertyName BootstrapErrorLogPath -NotePropertyValue $bootstrapErr
  return $process
}
