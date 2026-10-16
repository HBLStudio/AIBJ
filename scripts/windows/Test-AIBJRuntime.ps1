param(
  [string]$ProjectRoot = (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)),
  [string]$CaddyExe = 'caddy.exe',
  [string]$NodeExe = 'node.exe',
  [string]$CaddyConfigPath = '',
  [string]$StatePath = '',
  [string]$ProxyHealthUrl = 'http://127.0.0.1:8780/readyz',
  [string]$PublicBaseUrl = '',
  [string]$SseUrl = '',
  [string]$SseCookieEnvironmentVariable = '',
  [switch]$RequireProductionChecks,
  [string]$CaddyServiceName = '',
  [string]$WatcherServiceName = '',
  [ValidateRange(1, 120)]
  [int]$RequestCount = 10,
  [ValidateRange(50, 5000)]
  [int]$RequestIntervalMilliseconds = 100,
  [ValidateRange(1, 30)]
  [int]$SseTimeoutSeconds = 5,
  [ValidateRange(30, 3600)]
  [int]$WatcherStatusMaxAgeSeconds = 120
)

$ErrorActionPreference = 'Stop'
if ($PSVersionTable.PSVersion.Major -lt 7) { throw 'Test-AIBJRuntime.ps1 requires PowerShell 7 (pwsh.exe)' }
. (Join-Path $PSScriptRoot 'AIBJ-ProcessIdentity.ps1')
$ProjectRoot = (Resolve-Path $ProjectRoot).Path
if (-not $CaddyConfigPath) { $CaddyConfigPath = Join-Path $ProjectRoot 'deploy\caddy\Caddyfile' }
if (-not $StatePath) { $StatePath = Join-Path $ProjectRoot 'deploy\state.json' }
$CaddyConfigPath = [IO.Path]::GetFullPath($CaddyConfigPath)
$StatePath = [IO.Path]::GetFullPath($StatePath)
$failures = [Collections.Generic.List[string]]::new()
$warnings = [Collections.Generic.List[string]]::new()

$node = Get-Command $NodeExe -ErrorAction SilentlyContinue
if (-not $node) {
  Add-Failure "Node executable was not found: $NodeExe"
  $nodePath = ''
} else {
  $nodePath = [IO.Path]::GetFullPath($node.Source)
  if ($nodePath -match '\\(?:\.cache|\.codex|AppData\\Local\\OpenAI|Program Files\\WindowsApps)\\') {
    Add-Failure "Node executable resolves to an unstable or transient runtime: $nodePath"
  }
}
$endpointResults = [Collections.Generic.List[object]]::new()

function Add-Failure([string]$Message) { $failures.Add($Message) }
function Add-Warning([string]$Message) { $warnings.Add($Message) }

function Test-NormalizedPathContains([string]$Haystack, [string]$Needle) {
  if (-not $Haystack -or -not $Needle) { return $false }
  return $Haystack.Replace('\', '/').Contains($Needle.Replace('\', '/'), [StringComparison]::OrdinalIgnoreCase)
}

function Get-WinSwSidecarText([string]$ServiceName) {
  if (-not $ServiceName) { return '' }
  $service = Get-CimInstance Win32_Service -Filter "Name = '$ServiceName'" -ErrorAction SilentlyContinue
  if (-not $service) { return '' }
  $pathMatch = [Regex]::Match([string]$service.PathName, '^\s*(?:"(?<path>[^"]+\.exe)"|(?<path>\S+\.exe))', [Text.RegularExpressions.RegexOptions]::IgnoreCase)
  if (-not $pathMatch.Success) { return '' }
  $sidecarPath = [IO.Path]::ChangeExtension($pathMatch.Groups['path'].Value, '.xml')
  if (-not (Test-Path -LiteralPath $sidecarPath -PathType Leaf)) { return '' }
  try {
    $sidecar = [xml](Get-Content -Raw $sidecarPath)
    if (-not $sidecar.service) { return '' }
    return @(
      [string]$sidecar.service.id,
      [string]$sidecar.service.executable,
      [string]$sidecar.service.arguments,
      [string]$sidecar.service.startarguments,
      [string]$sidecar.service.workingdirectory
    ) -join ' '
  } catch { return '' }
}

function Test-ProcessIsServiceDescendant([object]$Process, [string]$ServiceName) {
  if (-not $Process -or -not $ServiceName) { return $false }
  $service = Get-CimInstance Win32_Service -Filter "Name = '$ServiceName'" -ErrorAction SilentlyContinue
  if (-not $service -or [int]$service.ProcessId -le 0) { return $false }
  $servicePid = [int]$service.ProcessId
  $currentId = [int]$Process.ProcessId
  $seen = @{}
  while ($currentId -gt 0 -and -not $seen.ContainsKey($currentId)) {
    if ($currentId -eq $servicePid) { return $true }
    $seen[$currentId] = $true
    $current = Get-CimInstance Win32_Process -Filter "ProcessId = $currentId" -ErrorAction SilentlyContinue
    if (-not $current) { return $false }
    $currentId = [int]$current.ParentProcessId
  }
  return $false
}

function Test-ProcessUsesExpectedPath([object]$Process, [string]$ExpectedPath, [string]$ServiceName = '') {
  if (-not $Process -or -not $ExpectedPath) { return $false }
  $command = Get-AibjProcessCommandLine ([int]$Process.ProcessId)
  if (Test-NormalizedPathContains $command $ExpectedPath) { return $true }
  # LocalSystem WinSW children often expose empty CIM CommandLine to unelevated readers.
  if (-not $ServiceName -or -not (Test-ProcessIsServiceDescendant $Process $ServiceName)) { return $false }
  return (Test-NormalizedPathContains (Get-WinSwSidecarText $ServiceName) $ExpectedPath)
}

function Test-WatcherProcessIdentity([int]$ProcessId) {
  if ($ProcessId -le 0) { return $false }
  $process = Get-CimInstance Win32_Process -Filter "ProcessId = $ProcessId" -ErrorAction SilentlyContinue
  if (-not $process -or [string]$process.Name -notmatch '^(?:pwsh|powershell)\.exe$') { return $false }
  $expectedScript = [IO.Path]::GetFullPath((Join-Path $ProjectRoot 'scripts\windows\Watch-AIBJActiveRelease.ps1'))
  return (Test-ProcessUsesExpectedPath $process $expectedScript $WatcherServiceName)
}

function Test-FailureActionsBlobContainsRestart([byte[]]$Bytes) {
  if (-not $Bytes -or $Bytes.Length -lt 20) { return $false }
  $actionCount = [BitConverter]::ToUInt32($Bytes, 12)
  if ($actionCount -eq 0 -or $actionCount -gt 16) { return $false }
  $starts = [Collections.Generic.List[int]]::new()
  $offsetField = [BitConverter]::ToUInt32($Bytes, 16)
  if ($offsetField -ge 16 -and ($offsetField + ($actionCount * 8)) -le $Bytes.Length) { $starts.Add([int]$offsetField) }
  if ((16 + ($actionCount * 8)) -le $Bytes.Length) { $starts.Add(16) }
  foreach ($start in $starts) {
    for ($index = 0; $index -lt $actionCount; $index++) {
      $type = [BitConverter]::ToUInt32($Bytes, $start + ($index * 8))
      if ($type -eq 1) { return $true }
    }
  }
  return $false
}

function ConvertTo-WatchTimestamp([object]$Value, [string]$RawJson, [string]$Key) {
  $match = [Regex]::Match([string]$RawJson, '"' + [Regex]::Escape($Key) + '"\s*:\s*"(?<value>[^"]+)"')
  if ($match.Success) {
    return [DateTimeOffset]::Parse(
      $match.Groups['value'].Value,
      [Globalization.CultureInfo]::InvariantCulture,
      [Globalization.DateTimeStyles]::RoundtripKind
    )
  }
  if ($Value -is [DateTime]) {
    $date = [DateTime]$Value
    if ($date.Kind -eq [DateTimeKind]::Unspecified) {
      $date = [DateTime]::SpecifyKind($date, [DateTimeKind]::Utc)
    }
    return [DateTimeOffset]::new($date)
  }
  return [DateTimeOffset]::Parse(
    [string]$Value,
    [Globalization.CultureInfo]::InvariantCulture,
    [Globalization.DateTimeStyles]::RoundtripKind
  )
}

function Test-ServiceFailureRestart([string]$Name) {
  $property = Get-ItemProperty -Path "HKLM:\SYSTEM\CurrentControlSet\Services\$Name" -Name FailureActions -ErrorAction SilentlyContinue
  if ($property -and $property.FailureActions -and (Test-FailureActionsBlobContainsRestart ([byte[]]$property.FailureActions))) {
    return $true
  }
  $sc = Get-Command sc.exe -ErrorAction Stop
  $failureOutput = @(& $sc.Source qfailure $Name 2>&1)
  if ($LASTEXITCODE -ne 0) { throw "sc.exe qfailure exited with code $LASTEXITCODE" }
  return (($failureOutput -join "`n") -match '(?im)(?:^\s*FAILURE_ACTIONS\s*:\s*|\n\s*)(?:RESTART|重启)\b')
}

function Test-NodeProcessIdentity([int]$ProcessId, [string]$EntryPoint) {
  return (Test-AibjProcessIdentity $ProcessId $EntryPoint)
}

function Get-JsonEndpoint([string]$Url) {
  try {
    $response = Invoke-WebRequest -UseBasicParsing -Uri $Url -TimeoutSec 5
    $body = $response.Content | ConvertFrom-Json
    return [pscustomobject]@{ status = [int]$response.StatusCode; body = $body; error = '' }
  } catch {
    return [pscustomobject]@{ status = 0; body = $null; error = $_.Exception.Message }
  }
}

function Test-ReleaseReady([string]$Label, [string]$Url, [string]$ExpectedReleaseId) {
  $result = Get-JsonEndpoint $Url
  if ($result.status -ne 200) {
    Add-Failure "$Label did not return HTTP 200: $Url ($($result.error))"
    return $false
  }
  if (-not $result.body -or [string]$result.body.releaseId -ne $ExpectedReleaseId) {
    Add-Failure "$Label returned release '$([string]$result.body.releaseId)' instead of '$ExpectedReleaseId': $Url"
    return $false
  }
  return $true
}

function Test-StableEndpoint([string]$Label, [string]$BaseUrl, [string]$ExpectedReleaseId) {
  $url = $BaseUrl.TrimEnd('/') + '/readyz'
  $successes = 0
  $firstError = ''
  for ($index = 0; $index -lt $RequestCount; $index++) {
    $result = Get-JsonEndpoint $url
    if ($result.status -eq 200 -and $result.body -and [string]$result.body.releaseId -eq $ExpectedReleaseId) {
      $successes++
    } elseif (-not $firstError) {
      $firstError = if ($result.status) { "HTTP $($result.status), release '$([string]$result.body.releaseId)'" } else { $result.error }
    }
    if ($index -lt ($RequestCount - 1)) { Start-Sleep -Milliseconds $RequestIntervalMilliseconds }
  }
  $endpointResults.Add([pscustomobject]@{ label = $Label; url = $url; requests = $RequestCount; successes = $successes })
  if ($successes -ne $RequestCount) {
    Add-Failure "$Label was not stable: $successes/$RequestCount successful responses; first error: $firstError"
    return $false
  }
  return $true
}

function Test-StableHttpStatus([string]$Label, [string]$Url, [int]$ExpectedStatus = 200) {
  $successes = 0
  $firstError = ''
  for ($index = 0; $index -lt $RequestCount; $index++) {
    try {
      $response = Invoke-WebRequest -UseBasicParsing -Uri $Url -TimeoutSec 5
      $status = [int]$response.StatusCode
      if ($status -eq $ExpectedStatus) {
        $successes++
      } elseif (-not $firstError) {
        $firstError = "HTTP $status"
      }
    } catch {
      if (-not $firstError) { $firstError = $_.Exception.Message }
    }
    if ($index -lt ($RequestCount - 1)) { Start-Sleep -Milliseconds $RequestIntervalMilliseconds }
  }
  $endpointResults.Add([pscustomobject]@{ label = $Label; url = $Url; requests = $RequestCount; successes = $successes; expectedStatus = $ExpectedStatus })
  if ($successes -ne $RequestCount) {
    Add-Failure "$Label was not stable: $successes/$RequestCount HTTP $ExpectedStatus responses; first error: $firstError"
    return $false
  }
  return $true
}

function Test-StableWebEntry([string]$RootLabel, [string]$AssetLabel, [string]$BaseUrl) {
  $baseUri = [Uri]($BaseUrl.TrimEnd('/') + '/')
  $rootSuccesses = 0
  $assetSuccesses = 0
  $firstRootError = ''
  $firstAssetError = ''
  $lastAssetUrls = @()
  for ($index = 0; $index -lt $RequestCount; $index++) {
    $page = $null
    try {
      $page = Invoke-WebRequest -UseBasicParsing -Uri $baseUri.AbsoluteUri -TimeoutSec 5
      if ([int]$page.StatusCode -eq 200) {
        $rootSuccesses++
      } elseif (-not $firstRootError) {
        $firstRootError = "HTTP $([int]$page.StatusCode)"
      }
    } catch {
      if (-not $firstRootError) { $firstRootError = $_.Exception.Message }
    }
    if ($page -and [int]$page.StatusCode -eq 200) {
      try {
        $assetDefinitions = [Collections.Generic.List[object]]::new()
        $assetKeys = @{}
        $moduleEntries = 0
        $patterns = @(
          [pscustomobject]@{ kind = 'module entry'; pattern = '<script\b(?=[^>]*\btype\s*=\s*["'']module["''])(?=[^>]*\bsrc\s*=\s*["''](?<src>[^"''\s]+)["''])[^>]*>'; contentType = '(?i)(javascript|ecmascript)'; contentTypeLabel = 'JavaScript'; required = $true },
          [pscustomobject]@{ kind = 'module preload'; pattern = '<link\b(?=[^>]*\brel\s*=\s*["''][^"'']*\bmodulepreload\b[^"'']*["''])(?=[^>]*\bhref\s*=\s*["''](?<src>[^"''\s]+)["''])[^>]*>'; contentType = '(?i)(javascript|ecmascript)'; contentTypeLabel = 'JavaScript'; required = $false },
          [pscustomobject]@{ kind = 'stylesheet'; pattern = '<link\b(?=[^>]*\brel\s*=\s*["''][^"'']*\bstylesheet\b[^"'']*["''])(?=[^>]*\bhref\s*=\s*["''](?<src>[^"''\s]+)["''])[^>]*>'; contentType = '(?i)text/css'; contentTypeLabel = 'CSS'; required = $false }
        )
        foreach ($definition in $patterns) {
          foreach ($match in [Regex]::Matches($page.Content, $definition.pattern, [Text.RegularExpressions.RegexOptions]::IgnoreCase)) {
            $source = $match.Groups['src'].Value
            $key = "$($definition.contentType):$source"
            if ($assetKeys.ContainsKey($key)) { continue }
            $assetKeys[$key] = $true
            $assetDefinitions.Add([pscustomobject]@{ source = $source; kind = $definition.kind; contentType = $definition.contentType; contentTypeLabel = $definition.contentTypeLabel })
            if ($definition.required) { $moduleEntries++ }
          }
        }
        if ($moduleEntries -eq 0) { throw 'No module entry script was found in the web root response' }
        $resolvedUrls = [Collections.Generic.List[string]]::new()
        foreach ($definition in $assetDefinitions) {
          $assetUri = [Uri]::new($baseUri, $definition.source)
          if ($assetUri.Scheme -ne $baseUri.Scheme -or $assetUri.Host -ne $baseUri.Host -or $assetUri.Port -ne $baseUri.Port) {
            throw "$($definition.kind) must use the same origin as the web root: $assetUri"
          }
          $resolvedUrls.Add($assetUri.AbsoluteUri)
          $asset = Invoke-WebRequest -UseBasicParsing -Uri $assetUri.AbsoluteUri -TimeoutSec 5
          $contentType = [string]$asset.Headers['Content-Type']
          if ([int]$asset.StatusCode -ne 200) { throw "$($definition.kind) returned HTTP $([int]$asset.StatusCode)" }
          if ($contentType -notmatch $definition.contentType) { throw "$($definition.kind) expected $($definition.contentTypeLabel) content type but received '$contentType'" }
        }
        $lastAssetUrls = @($resolvedUrls)
        $assetSuccesses++
      } catch {
        if (-not $firstAssetError) { $firstAssetError = $_.Exception.Message }
      }
    }
    if ($index -lt ($RequestCount - 1)) { Start-Sleep -Milliseconds $RequestIntervalMilliseconds }
  }
  $endpointResults.Add([pscustomobject]@{ label = $RootLabel; url = $baseUri.AbsoluteUri; requests = $RequestCount; successes = $rootSuccesses; expectedStatus = 200 })
  $endpointResults.Add([pscustomobject]@{ label = $AssetLabel; urls = @($lastAssetUrls); requests = $RequestCount; successes = $assetSuccesses; expectedStatus = 200; expectedContentTypes = @('javascript', 'css') })
  if ($rootSuccesses -ne $RequestCount) {
    Add-Failure "$RootLabel was not stable: $rootSuccesses/$RequestCount HTTP 200 responses; first error: $firstRootError"
  }
  if ($assetSuccesses -ne $RequestCount) {
    Add-Failure "$AssetLabel was not stable: $assetSuccesses/$RequestCount startup resource groups succeeded; first error: $firstAssetError"
  }
  return $rootSuccesses -eq $RequestCount -and $assetSuccesses -eq $RequestCount
}

function Test-SseReady([string]$Label, [string]$Url, [string]$Cookie) {
  $client = [Net.Http.HttpClient]::new()
  $client.Timeout = [Threading.Timeout]::InfiniteTimeSpan
  $request = [Net.Http.HttpRequestMessage]::new([Net.Http.HttpMethod]::Get, $Url)
  $request.Headers.Accept.Add([Net.Http.Headers.MediaTypeWithQualityHeaderValue]::new('text/event-stream'))
  if ($Cookie) { $request.Headers.TryAddWithoutValidation('Cookie', $Cookie) | Out-Null }
  $response = $null
  $reader = $null
  try {
    $response = $client.Send($request, [Net.Http.HttpCompletionOption]::ResponseHeadersRead)
    $endpointResults.Add([pscustomobject]@{ label = $Label; url = $Url; status = [int]$response.StatusCode })
    if ($response.StatusCode -ne 200) {
      Add-Failure "$Label returned HTTP $([int]$response.StatusCode) instead of 200: $Url"
      return $false
    }
    $contentType = [string]$response.Content.Headers.ContentType.MediaType
    if ($contentType -ne 'text/event-stream') {
      Add-Failure "$Label returned content type '$contentType' instead of text/event-stream: $Url"
      return $false
    }
    $reader = [IO.StreamReader]::new($response.Content.ReadAsStream())
    $readTask = $reader.ReadLineAsync()
    if (-not $readTask.Wait($SseTimeoutSeconds * 1000)) {
      Add-Failure "$Label did not send an SSE ready event within $SseTimeoutSeconds seconds: $Url"
      return $false
    }
    if ($readTask.Result -ne 'event: ready') {
      Add-Failure "$Label did not begin with an SSE ready event: $Url"
      return $false
    }
    return $true
  } catch {
    $endpointResults.Add([pscustomobject]@{ label = $Label; url = $Url; status = 0 })
    Add-Failure "$Label could not be established: $Url ($($_.Exception.Message))"
    return $false
  } finally {
    if ($reader) { $reader.Dispose() }
    if ($response) { $response.Dispose() }
    $request.Dispose()
    $client.Dispose()
  }
}

$state = $null
if (-not (Test-Path $StatePath)) {
  Add-Failure "Published state file was not found: $StatePath"
} else {
  try { $state = Get-Content -Raw $StatePath | ConvertFrom-Json } catch { Add-Failure "State file is not valid JSON: $StatePath" }
}

$watchStatusPath = "$StatePath.watch.json"
if ($RequireProductionChecks) {
  $transitionPath = "$StatePath.transition.json"
  if (Test-Path $transitionPath) {
    Add-Failure "RequireProductionChecks cannot run while an unfinished publish transition exists: $transitionPath"
  }
  if (-not (Test-Path $watchStatusPath)) {
    Add-Failure "RequireProductionChecks requires Watcher status file: $watchStatusPath"
  } else {
    try {
      $watchRaw = Get-Content -Raw $watchStatusPath
      $watchStatus = $watchRaw | ConvertFrom-Json
      foreach ($requiredWatchKey in @('status', 'releaseId', 'statePath', 'consecutiveFailures')) {
        if ($watchStatus.PSObject.Properties.Name -notcontains $requiredWatchKey) {
          Add-Failure "Watcher status file is missing required field: $requiredWatchKey"
        }
      }
      if ([string]$watchStatus.status -ne 'healthy') {
        Add-Failure "Watcher status is not healthy: $([string]$watchStatus.status)"
      }
      if ([int]$watchStatus.consecutiveFailures -ne 0) {
        Add-Failure "Watcher has $([int]$watchStatus.consecutiveFailures) consecutive recovery failures"
      }
      if ([string]$watchStatus.releaseId -ne [string]$state.releaseId) {
        Add-Failure "Watcher status release '$([string]$watchStatus.releaseId)' does not match active release '$([string]$state.releaseId)'"
      }
      try {
        $watchUpdatedAt = ConvertTo-WatchTimestamp $watchStatus.updatedAt $watchRaw 'updatedAt'
        $watchAgeSeconds = ([DateTimeOffset]::UtcNow - $watchUpdatedAt.ToUniversalTime()).TotalSeconds
        if ($watchAgeSeconds -lt -30 -or $watchAgeSeconds -gt $WatcherStatusMaxAgeSeconds) {
          Add-Failure "Watcher status is stale or from the future: age $([Math]::Round($watchAgeSeconds, 1)) seconds"
        }
      } catch { Add-Failure 'Watcher status updatedAt is not a valid timestamp' }
      if (-not (Test-WatcherProcessIdentity ([int]$watchStatus.watcherPid))) {
        Add-Failure "Watcher PID $([int]$watchStatus.watcherPid) is not an active Watch-AIBJActiveRelease.ps1 process"
      }
      if ([string]$watchStatus.statePath -and [IO.Path]::GetFullPath([string]$watchStatus.statePath) -ne $StatePath) {
        Add-Failure "Watcher status references a different state path: $([string]$watchStatus.statePath)"
      }
    } catch { Add-Failure "Watcher status file is not valid JSON: $watchStatusPath" }
  }
}

$releaseId = ''
$releaseDir = ''
if ($state) {
  foreach ($key in @('releaseDir', 'releaseId', 'apiPort', 'apiPid', 'workerPid', 'workerStopFile', 'workerReadyFile')) {
    if (-not $state.$key) { Add-Failure "State file must contain $key" }
  }
  $releaseId = [string]$state.releaseId
  $releaseDir = [string]$state.releaseDir
  try {
    $releaseRootFull = [IO.Path]::GetFullPath((Join-Path $ProjectRoot 'releases')).TrimEnd('\') + '\'
    $releaseFull = [IO.Path]::GetFullPath($releaseDir).TrimEnd('\') + '\'
    if (-not $releaseFull.StartsWith($releaseRootFull, [StringComparison]::OrdinalIgnoreCase)) { Add-Failure 'State releaseDir is outside the releases directory' }
    $apiEntry = Join-Path $releaseDir 'dist\api\src\index.js'
    $workerEntry = Join-Path $releaseDir 'dist\worker\src\index.js'
    if (-not (Test-Path $apiEntry)) { Add-Failure "Active API entrypoint is missing: $apiEntry" }
    elseif (-not (Test-NodeProcessIdentity ([int]$state.apiPid) $apiEntry)) { Add-Failure "Active API PID $($state.apiPid) does not match its release entrypoint" }
    if (-not (Test-Path $workerEntry)) { Add-Failure "Active Worker entrypoint is missing: $workerEntry" }
    elseif (-not (Test-NodeProcessIdentity ([int]$state.workerPid) $workerEntry)) { Add-Failure "Active Worker PID $($state.workerPid) does not match its release entrypoint" }
    foreach ($controlKey in @('workerStopFile', 'workerReadyFile')) {
      $controlFile = [IO.Path]::GetFullPath([string]$state.$controlKey)
      if (-not $controlFile.StartsWith($releaseFull, [StringComparison]::OrdinalIgnoreCase)) { Add-Failure "State $controlKey is outside the active release directory" }
      elseif ($controlKey -eq 'workerReadyFile') {
        if (-not (Test-Path $controlFile) -or (Get-Content -Raw $controlFile).Trim() -ne [string]$state.workerPid) {
          Add-Failure "Active Worker ready file does not match PID $($state.workerPid)"
        } else {
          $readyAgeSeconds = ((Get-Date) - (Get-Item $controlFile).LastWriteTime).TotalSeconds
          if ($readyAgeSeconds -lt -5 -or $readyAgeSeconds -gt 45) {
            Add-Failure "Active Worker heartbeat is stale or from the future: age $([Math]::Round($readyAgeSeconds, 1)) seconds"
          }
        }
      }
    }
  } catch { Add-Failure "Active release path validation failed: $($_.Exception.Message)" }
}

$caddy = Get-Command $CaddyExe -ErrorAction SilentlyContinue
if (-not $caddy) {
  Add-Failure "Caddy executable was not found: $CaddyExe"
} elseif (-not (Test-Path $CaddyConfigPath)) {
  Add-Failure "Caddy config was not found: $CaddyConfigPath"
} else {
  try {
    Push-Location $ProjectRoot
    try { & $caddy.Source validate --config $CaddyConfigPath --adapter caddyfile *> $null } finally { Pop-Location }
    if ($LASTEXITCODE -ne 0) { Add-Failure "Caddy config validation failed ($LASTEXITCODE): $CaddyConfigPath" }
  } catch { Add-Failure "Caddy config validation could not run: $($_.Exception.Message)" }
  if ($state -and $state.apiPort -and $releaseDir) {
    try {
      $normalizedConfig = (Get-Content -Raw $CaddyConfigPath).Replace('\', '/')
      $expectedWebRoot = ([IO.Path]::GetFullPath((Join-Path $releaseDir 'web'))).Replace('\', '/')
      if (-not $normalizedConfig.Contains($expectedWebRoot, [StringComparison]::OrdinalIgnoreCase)) {
        Add-Failure "Caddy config does not point to the active release web root: $expectedWebRoot"
      }
      $expectedApiTarget = "127.0.0.1:$([int]$state.apiPort)"
      if (-not $normalizedConfig.Contains($expectedApiTarget, [StringComparison]::OrdinalIgnoreCase)) {
        Add-Failure "Caddy config does not point to the active API port: $expectedApiTarget"
      }
      if ($state.siteAddress) {
        $siteAddressPattern = '(?m)^\s*' + [Regex]::Escape([string]$state.siteAddress) + '\s*\{'
        if (-not [Regex]::IsMatch($normalizedConfig, $siteAddressPattern)) {
          Add-Failure "Caddy config does not use the active site address: $($state.siteAddress)"
        }
      } else { Add-Warning 'State has no siteAddress; Caddy site address cannot be verified for this older release' }
    } catch { Add-Failure "Caddy config target inspection failed: $($_.Exception.Message)" }
  }
  $caddyConfigFull = [IO.Path]::GetFullPath($CaddyConfigPath)
  $caddyProcesses = @(Get-CimInstance Win32_Process -Filter "Name = 'caddy.exe'" -ErrorAction SilentlyContinue)
  $matchedCaddy = @($caddyProcesses | Where-Object { Test-ProcessUsesExpectedPath $_ $caddyConfigFull $CaddyServiceName })
  if ($matchedCaddy.Count -eq 0) { Add-Failure "No Caddy process was found using config: $CaddyConfigPath" }
}

if ($state -and $state.apiPort) {
  Test-ReleaseReady 'Active API' "http://127.0.0.1:$([int]$state.apiPort)/readyz" $releaseId | Out-Null
}
if ($releaseId) { Test-ReleaseReady 'Proxy' $ProxyHealthUrl $releaseId | Out-Null }

try {
  $proxyUri = [Uri]$ProxyHealthUrl
  $localBase = $proxyUri.GetLeftPart([UriPartial]::Authority)
  if ($releaseId) {
    Test-StableEndpoint 'Local proxy' $localBase $releaseId | Out-Null
    Test-StableHttpStatus 'Proxy API route' ($localBase.TrimEnd('/') + '/api/auth/config') | Out-Null
    Test-StableWebEntry 'Proxy web root' 'Proxy web startup assets' $localBase | Out-Null
  }
  if ($PublicBaseUrl) {
    $publicBase = $PublicBaseUrl.TrimEnd('/')
    Test-StableEndpoint 'Public endpoint' $publicBase $releaseId | Out-Null
    Test-StableHttpStatus 'Public API route' ($publicBase + '/api/auth/config') | Out-Null
    Test-StableWebEntry 'Public web root' 'Public web startup assets' $publicBase | Out-Null
  } elseif ($RequireProductionChecks) {
    Add-Failure 'RequireProductionChecks requires PublicBaseUrl; FRP/public routing was not checked'
  } else { Add-Warning 'PublicBaseUrl was not supplied; FRP/public routing was not checked' }
  if ($SseCookieEnvironmentVariable) {
    $sseUrl = if ($SseUrl) { $SseUrl } elseif ($PublicBaseUrl) { $PublicBaseUrl.TrimEnd('/') + '/api/quotes/events' } else { '' }
    $sseCookie = [Environment]::GetEnvironmentVariable($SseCookieEnvironmentVariable)
    if (-not $sseUrl) { Add-Failure 'SseUrl or PublicBaseUrl must be supplied when SseCookieEnvironmentVariable is set' }
    elseif (-not $sseCookie) { Add-Failure "SSE cookie environment variable is empty: $SseCookieEnvironmentVariable" }
    else { Test-SseReady 'SSE endpoint' $sseUrl $sseCookie | Out-Null }
  } elseif ($RequireProductionChecks) {
    Add-Failure 'RequireProductionChecks requires SseCookieEnvironmentVariable; authenticated SSE was not checked'
  } else { Add-Warning 'SseCookieEnvironmentVariable was not supplied; authenticated SSE was not checked' }
} catch { Add-Failure "ProxyHealthUrl is not a valid URL: $ProxyHealthUrl" }

function Assert-ServiceRunning([string]$Name, [string]$Label, [string]$ExpectedPath = '', [string[]]$RequiredCommandValues = @()) {
  if (-not $Name) { return }
  try {
    $service = Get-CimInstance Win32_Service -Filter "Name = '$Name'" -ErrorAction Stop
    if (-not $service) { throw "service was not found" }
    if ([string]$service.State -ne 'Running') { Add-Failure "$Label service '$Name' is not running: $($service.State)" }
    if ([string]$service.StartMode -ne 'Auto') { Add-Failure "$Label service '$Name' is not configured for automatic startup: $($service.StartMode)" }
    $delayedAutoStart = Get-ItemProperty -Path "HKLM:\SYSTEM\CurrentControlSet\Services\$Name" -Name DelayedAutostart -ErrorAction SilentlyContinue
    if ($delayedAutoStart) {
      if ([int]$delayedAutoStart.DelayedAutostart -ne 1) { Add-Failure "$Label service '$Name' is not configured for delayed automatic start" }
    } else {
      Add-Warning "$Label service '$Name' delayed auto-start registry value was not readable"
    }
    $normalizedCommand = ([string]$service.PathName).Replace('\', '/')
    $sidecarText = ''
    $sidecarId = ''
    $pathMatch = [Regex]::Match([string]$service.PathName, '^\s*(?:"(?<path>[^"]+\.exe)"|(?<path>\S+\.exe))', [Text.RegularExpressions.RegexOptions]::IgnoreCase)
    if ($pathMatch.Success) {
      $wrapperPath = $pathMatch.Groups['path'].Value
      $sidecarPath = [IO.Path]::ChangeExtension($wrapperPath, '.xml')
      if (Test-Path -LiteralPath $sidecarPath -PathType Leaf) {
        try {
          $sidecar = [xml](Get-Content -Raw $sidecarPath)
          if ($sidecar.service) {
            $sidecarId = [string]$sidecar.service.id
            $sidecarText = @(
              [string]$sidecar.service.id,
              [string]$sidecar.service.executable,
              [string]$sidecar.service.arguments,
              [string]$sidecar.service.startarguments,
              [string]$sidecar.service.workingdirectory
            ) -join ' '
            $sidecarText = $sidecarText.Replace('\', '/')
            if ($sidecarId -and $sidecarId -ne $Name) {
              Add-Failure "$Label WinSW sidecar id '$sidecarId' does not match service '$Name'"
            }
            if ([string]$sidecar.service.delayedAutoStart -ne 'true') {
              Add-Failure "$Label WinSW sidecar delayedAutoStart is '$([string]$sidecar.service.delayedAutoStart)' instead of 'true'"
            }
          }
        } catch { Add-Failure "$Label WinSW sidecar config could not be read: $sidecarPath ($($_.Exception.Message))" }
      }
    }
    if ($ExpectedPath) {
      $normalizedExpected = ([IO.Path]::GetFullPath($ExpectedPath)).Replace('\', '/')
      if (-not $normalizedCommand.Contains($normalizedExpected, [StringComparison]::OrdinalIgnoreCase) -and -not $sidecarText.Contains($normalizedExpected, [StringComparison]::OrdinalIgnoreCase)) {
        Add-Failure "$Label service '$Name' does not reference the expected path: $ExpectedPath"
      }
      foreach ($value in $RequiredCommandValues) {
        $normalizedValue = ([string]$value).Replace('\', '/')
        if (-not $normalizedCommand.Contains($normalizedValue, [StringComparison]::OrdinalIgnoreCase) -and -not $sidecarText.Contains($normalizedValue, [StringComparison]::OrdinalIgnoreCase)) {
          Add-Failure "$Label service '$Name' does not include required command value: $value"
        }
      }
    }
    try {
      if (-not (Test-ServiceFailureRestart $Name)) {
        Add-Failure "$Label service '$Name' does not configure automatic restart in its failure actions"
      }
    } catch { Add-Failure "$Label service '$Name' failure actions could not be read: $($_.Exception.Message)" }
  } catch { Add-Failure "$Label service '$Name' could not be read: $($_.Exception.Message)" }
}

function Assert-GracefulStopTimeout([int]$MinimumSeconds = 90) {
  try {
    $control = Get-ItemProperty -Path 'HKLM:\SYSTEM\CurrentControlSet\Control' -Name WaitToKillServiceTimeout -ErrorAction Stop
    $timeoutMilliseconds = [int64]$control.WaitToKillServiceTimeout
    if ($timeoutMilliseconds -lt ($MinimumSeconds * 1000)) {
      Add-Failure "Windows WaitToKillServiceTimeout is $timeoutMilliseconds ms; at least $($MinimumSeconds * 1000) ms is required for release drain"
    }
  } catch { Add-Failure "Windows WaitToKillServiceTimeout could not be read: $($_.Exception.Message)" }
}

function Assert-ServiceDependency([string]$DependentName, [string]$DependencyName) {
  if (-not $DependentName -or -not $DependencyName) { return }
  try {
    $dependent = Get-Service -Name $DependentName -ErrorAction Stop
    $dependencies = @($dependent.ServicesDependedOn | ForEach-Object { $_.Name })
    if ($dependencies -notcontains $DependencyName) {
      Add-Failure "Watcher service '$DependentName' does not depend on Caddy service '$DependencyName'"
    }
  } catch { Add-Failure "Could not verify that service '$DependentName' depends on '$DependencyName': $($_.Exception.Message)" }
}
Assert-ServiceRunning $CaddyServiceName 'Caddy' $CaddyConfigPath
$watcherRequiredCommandValues = @('-CaddyExe', '-CaddyConfigPath')
if ($caddy) { $watcherRequiredCommandValues += ([IO.Path]::GetFullPath($caddy.Source)).Replace('\', '/') }
$watcherRequiredCommandValues += @('-NodeExe', $nodePath)
$watcherRequiredCommandValues += $CaddyConfigPath
if ($state -and $state.siteAddress) { $watcherRequiredCommandValues += @('-SiteAddress', [string]$state.siteAddress) }
Assert-ServiceRunning $WatcherServiceName 'Watcher' (Join-Path $ProjectRoot 'scripts\windows\Watch-AIBJActiveRelease.ps1') $watcherRequiredCommandValues
Assert-ServiceDependency $WatcherServiceName $CaddyServiceName
if ($CaddyServiceName -or $WatcherServiceName) { Assert-GracefulStopTimeout }
if (-not $CaddyServiceName) {
  if ($RequireProductionChecks) { Add-Failure 'RequireProductionChecks requires CaddyServiceName; service-manager state was not checked' }
  else { Add-Warning 'CaddyServiceName was not supplied; service-manager state was not checked' }
}
if (-not $WatcherServiceName) {
  if ($RequireProductionChecks) { Add-Failure 'RequireProductionChecks requires WatcherServiceName; service-manager state was not checked' }
  else { Add-Warning 'WatcherServiceName was not supplied; service-manager state was not checked' }
}

$result = [ordered]@{
  status = if ($failures.Count -eq 0) { 'passed' } else { 'failed' }
  releaseId = $releaseId
  failures = @($failures)
  warnings = @($warnings)
  endpoints = @($endpointResults)
  requireProductionChecks = [bool]$RequireProductionChecks
  checkedAt = (Get-Date).ToUniversalTime().ToString('o')
}
$result | ConvertTo-Json -Depth 6
if ($failures.Count -gt 0) { exit 2 }
