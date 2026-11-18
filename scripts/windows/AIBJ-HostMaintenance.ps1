function Get-AibjHostServiceSid([string]$ServiceName) {
  if (Get-Command Get-AibjServiceSid -ErrorAction SilentlyContinue) {
    return Get-AibjServiceSid $ServiceName
  }
  $hash = [Security.Cryptography.SHA1]::HashData([Text.Encoding]::Unicode.GetBytes($ServiceName.ToUpperInvariant()))
  $parts = for ($index = 0; $index -lt 5; $index++) { [BitConverter]::ToUInt32($hash, 4 * $index) }
  return 'S-1-5-80-' + ($parts -join '-')
}

function Get-AibjHostPublisherSid([string]$ProjectRoot) {
  $currentSid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
  if ([string]::IsNullOrWhiteSpace($ProjectRoot)) { return $currentSid }
  $policyPath = Join-Path $ProjectRoot '.aibj-host-permissions.json'
  if (-not (Test-Path -LiteralPath $policyPath -PathType Leaf)) { return $currentSid }
  try {
    $policy = Get-Content -Raw -LiteralPath $policyPath | ConvertFrom-Json
  } catch {
    throw "Host permission policy could not be read while preparing the publish mutex: $policyPath"
  }
  $publisherSid = [string]$policy.PublisherSid
  if ($publisherSid -notmatch '^S-\d-\d+(?:-\d+)+$') {
    throw "Host permission policy contains an invalid publisher SID: $policyPath"
  }
  return $publisherSid
}

function Assert-AibjHostMutexPolicy {
  param(
    [Parameter(Mandatory)][Threading.Mutex]$Mutex,
    [Parameter(Mandatory)][string]$PublisherSid,
    [Parameter(Mandatory)][string]$WatcherSid
  )
  $security = [Threading.ThreadingAclExtensions]::GetAccessControl($Mutex)
  $rules = @($security.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier]))
  $requiredCrossIdentityRights = [int][Security.AccessControl.MutexRights]'Modify,Synchronize'
  $requiredEntries = @(
    [pscustomobject]@{ Sid='S-1-5-18'; Rights=[int][Security.AccessControl.MutexRights]::FullControl; Label='SYSTEM' }
    [pscustomobject]@{ Sid='S-1-5-32-544'; Rights=[int][Security.AccessControl.MutexRights]::FullControl; Label='Administrators' }
    [pscustomobject]@{ Sid=$PublisherSid; Rights=$requiredCrossIdentityRights; Label='publisher' }
    [pscustomobject]@{ Sid=$WatcherSid; Rights=$requiredCrossIdentityRights; Label='watcher' }
  )
  foreach ($entry in $requiredEntries) {
    $allow = 0
    $deny = 0
    foreach ($rule in $rules | Where-Object {
      $_.IdentityReference.Value -eq $entry.Sid -and -not $_.IsInherited
    }) {
      if ($rule.AccessControlType -eq [Security.AccessControl.AccessControlType]::Allow) {
        $allow = $allow -bor [int]$rule.MutexRights
      } else {
        $deny = $deny -bor [int]$rule.MutexRights
      }
    }
    if (($deny -band $entry.Rights) -ne 0 -or ($allow -band $entry.Rights) -ne $entry.Rights) {
      throw "Named mutex does not grant the required explicit rights to $($entry.Label): $($entry.Sid)"
    }
  }
  $broadAllow = @($rules | Where-Object {
    $_.AccessControlType -eq [Security.AccessControl.AccessControlType]::Allow -and
    $_.IdentityReference.Value -in @('S-1-1-0','S-1-5-11','S-1-5-32-545')
  })
  if ($broadAllow.Count) {
    throw 'Named mutex has an explicit broad allow rule for Everyone, Authenticated Users or Users.'
  }
  return $security
}

function New-AibjHostMutex {
  param(
    [string]$Name = 'Global\AIBJ-Publish',
    [string]$ProjectRoot = ''
  )
  if ($Name -notmatch '^(Local|Global)\\[A-Za-z0-9._-]{1,160}$') {
    throw "Invalid AIBJ mutex name: $Name"
  }
  Add-Type -AssemblyName System.Threading.AccessControl
  $publisherSid = Get-AibjHostPublisherSid $ProjectRoot
  $watcherSid = Get-AibjHostServiceSid 'AIBJ-Watcher'
  $security = [Security.AccessControl.MutexSecurity]::new()
  $entries = @(
    [pscustomobject]@{ Sid='S-1-5-18'; Rights=[Security.AccessControl.MutexRights]::FullControl }
    [pscustomobject]@{ Sid='S-1-5-32-544'; Rights=[Security.AccessControl.MutexRights]::FullControl }
    [pscustomobject]@{ Sid=$publisherSid; Rights=[Security.AccessControl.MutexRights]'Modify,Synchronize' }
    [pscustomobject]@{ Sid=$watcherSid; Rights=[Security.AccessControl.MutexRights]'Modify,Synchronize' }
  )
  foreach ($entry in $entries) {
    $rule = [Security.AccessControl.MutexAccessRule]::new(
      [Security.Principal.SecurityIdentifier]::new($entry.Sid),
      $entry.Rights,
      [Security.AccessControl.AccessControlType]::Allow
    )
    [void]$security.AddAccessRule($rule)
  }
  $createdNew = $false
  $mutex = [Threading.MutexAcl]::Create($false, $Name, [ref]$createdNew, $security)
  try {
    [void](Assert-AibjHostMutexPolicy -Mutex $mutex -PublisherSid $publisherSid -WatcherSid $watcherSid)
    return $mutex
  } catch {
    $mutex.Dispose()
    throw
  }
}

function Enter-AibjHostMutex(
  [string]$Name = 'Global\AIBJ-Publish',
  [string]$ProjectRoot = ''
) {
  $mutex = New-AibjHostMutex -Name $Name -ProjectRoot $ProjectRoot
  try { $acquired = $mutex.WaitOne(0) } catch [Threading.AbandonedMutexException] { $acquired = $true }
  if (-not $acquired) { $mutex.Dispose(); throw 'Another publish, recovery or maintenance operation is active.' }
  return $mutex
}

function Assert-AibjHostMaintenance([string]$ProjectRoot) {
  $markerPath = Join-Path $ProjectRoot 'deploy/maintenance.json'
  if (-not (Test-Path -LiteralPath $markerPath)) { throw 'Enter the existing maintenance workflow and verify drain first.' }
  [void](Assert-AibjOrdinaryPath $markerPath)
  $marker = Get-Content -Raw -LiteralPath $markerPath | ConvertFrom-Json
  if ($marker.enteredBy -ne 'Enter-AIBJMaintenance.ps1') { throw 'Unexpected maintenance marker.' }
  foreach ($name in 'AIBJ-Watcher', 'AIBJ-Caddy') {
    $service = Get-Service -Name $name -ErrorAction Stop
    if ($service.Status -ne 'Stopped') { throw "Service must be fully stopped: $name ($($service.Status))." }
  }
  $statePath = Join-Path $ProjectRoot 'deploy/state.json'
  [void](Assert-AibjOrdinaryPath $statePath)
  $state = Get-Content -Raw -LiteralPath $statePath | ConvertFrom-Json
  foreach ($key in 'apiPid', 'workerPid') {
    $value = $state.$key
    if ($null -eq $value -or "$value" -notmatch '^\d+$') { throw "Invalid process state: $key. Verify drain explicitly." }
    if ([long]$value -gt [int]::MaxValue) { throw "Invalid process identifier: $key" }
    if ([int]$value -gt 0 -and (Get-Process -Id ([int]$value) -ErrorAction SilentlyContinue)) { throw 'An API or Worker process remains; complete drain before changing permissions or identity.' }
  }
  if ($state.apiPort) {
    $listener = @(Get-NetTCPConnection -State Listen -LocalPort ([int]$state.apiPort) -ErrorAction SilentlyContinue)
    if ($listener.Count) { throw 'The active API port still has a listener; drain has not been verified.' }
  }
}
