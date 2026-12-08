$ErrorActionPreference = 'Stop'
if ($PSVersionTable.PSVersion.Major -le 5) {
  Import-Module (Join-Path $PSHOME 'Modules\Microsoft.PowerShell.Utility') -Force
  Import-Module (Join-Path $PSHOME 'Modules\Microsoft.PowerShell.Management') -Force
}
$script:HelperOfficialOrigin = 'https://mongo.u622068.nyat.app:19092'
$script:HelperStartupName = 'AIBJWpsImageHelper'
$script:HelperRunKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
$script:HelperTaskValueName = 'AIBJWpsImageHelperTask'
$script:HelperRootFiles = @(
  'Start-AIBJWpsImageHelper.ps1', 'Set-AIBJWpsImageHelperStartup.ps1', 'Watch-AIBJWpsImageHelper.ps1',
  'Tray-AIBJWpsImageHelper.ps1',
  'Uninstall-AIBJWpsImageHelper.ps1', 'WpsImageHelper.Common.ps1',
  'Launch-AIBJWpsImageHelper.vbs', 'Uninstall-AIBJWpsImageHelper.vbs', 'WpsImageHelper.InstallDialog.ps1', '卸载图片助手.cmd', '使用说明.txt',
  'current.json', 'installation.json', 'settings.json', 'test-context.json', 'stop-this-session.json'
)

function Get-HelperFullPath([string]$Path) {
  if (-not [IO.Path]::IsPathRooted($Path) -or $Path -match '^[\\/]{2}|::') { throw '请使用本机绝对路径' }
  $full = [IO.Path]::GetFullPath($Path).TrimEnd('\', '/')
  if ($full.Substring(2).Contains(':')) { throw '路径无效' }
  $item = $full
  while ($item) {
    if (Test-Path -LiteralPath $item) {
      if ((Get-Item -LiteralPath $item -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw '助手目录不允许使用链接或重定向路径' }
    }
    $parent = [IO.Path]::GetDirectoryName($item)
    if ($parent -eq $item) { break }
    $item = $parent
  }
  return $full
}

function Get-HelperChild([string]$Root, [string]$Relative) {
  if (-not $Relative -or $Relative -match '(^[\\/]|:|(^|[\\/])\.\.?([\\/]|$))') { throw '安装包文件路径无效' }
  $full = Get-HelperFullPath (Join-Path $Root $Relative)
  if (-not $full.StartsWith($Root.TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase)) { throw '文件超出助手目录' }
  return $full
}

function Get-HelperContext([string]$InstallRoot, [switch]$TestMode, [string]$TestRegistryFile) {
  if (-not $InstallRoot) { $InstallRoot = Join-Path $env:LOCALAPPDATA 'AIBJ\WpsImageHelper' }
  $root = Get-HelperFullPath $InstallRoot
  foreach ($protected in @([IO.Path]::GetPathRoot($root), $env:USERPROFILE, $env:LOCALAPPDATA, $env:APPDATA, $env:TEMP, $env:SystemRoot, $env:ProgramFiles, ${env:ProgramFiles(x86)})) {
    if ($protected -and $root -eq $protected.TrimEnd('\')) { throw '不能将系统目录或用户目录作为助手安装目录' }
  }
  foreach ($protectedTree in @($env:SystemRoot, $env:ProgramFiles, ${env:ProgramFiles(x86)})) {
    if ($protectedTree -and $root.StartsWith($protectedTree.TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase)) { throw '请安装到当前用户的独立目录' }
  }
  $testContext = Get-HelperChild $root 'test-context.json'
  if (Test-Path -LiteralPath $testContext) {
    $saved = Get-Content -LiteralPath $testContext -Raw -Encoding UTF8 | ConvertFrom-Json
    if (-not $TestRegistryFile) { $TestRegistryFile = $saved.registryFile }
    $TestMode = $true
  }
  if ($TestRegistryFile -and -not $TestMode) { throw '隔离注册表文件必须同时指定 -TestMode' }
  if ($TestMode) {
    if (-not $TestRegistryFile) { throw '隔离测试必须指定 -TestRegistryFile' }
    $registry = Get-HelperFullPath $TestRegistryFile
    $realRoot = [IO.Path]::GetFullPath((Join-Path $env:LOCALAPPDATA 'AIBJ\WpsImageHelper'))
    if ($root -eq $realRoot -or $root.StartsWith($realRoot + '\', [StringComparison]::OrdinalIgnoreCase)) { throw '隔离测试不能使用真实安装目录' }
    if ($registry.StartsWith($root + '\', [StringComparison]::OrdinalIgnoreCase)) { throw '隔离注册表文件应放在安装目录之外' }
    if ($registry -eq $root -or $registry -notlike '*.json') { throw '隔离注册表配置必须使用独立的 JSON 文件' }
  } else { $registry = $null }
  return @{ Root = $root; TestMode = [bool]$TestMode; RegistryFile = $registry }
}

function Read-HelperSettings([string]$Root) {
  $file = Get-HelperChild $Root 'settings.json'
  if (-not (Test-Path -LiteralPath $file)) { return @{ version = 1; trustedOrigins = @(); startAtLogin = $false } }
  $settings = Get-Content -LiteralPath $file -Raw -Encoding UTF8 | ConvertFrom-Json
  if ($settings.version -ne 1 -or $settings.startAtLogin -isnot [bool] -or $settings.trustedOrigins -isnot [array]) { throw '图片助手设置无效，请保留原文件并检查' }
  foreach ($origin in $settings.trustedOrigins) {
    if ($origin -isnot [string] -or -not $origin) { throw '图片助手网站信任设置无效' }
  }
  $result = @{}
  foreach ($property in $settings.PSObject.Properties) { $result[$property.Name] = $property.Value }
  $result.trustedOrigins = @($settings.trustedOrigins)
  return $result
}

function Enter-HelperSettingsLock([string]$Root) {
  $file = Get-HelperChild $Root 'settings.json.lock'
  try { return [IO.File]::Open($file, [IO.FileMode]::CreateNew, [IO.FileAccess]::ReadWrite, [IO.FileShare]::None) }
  catch { throw '图片助手设置正由其他操作使用或无法写入，请稍后重试；原设置未更改' }
}

function Exit-HelperSettingsLock($Lock) {
  if ($null -ne $Lock) {
    $file = $Lock.Name
    $Lock.Dispose()
    Remove-Item -LiteralPath $file
  }
}

function Resolve-HelperInstallRoot([string]$RequestedRoot) {
  if (-not $RequestedRoot) { return '' }
  $root = Get-HelperFullPath $RequestedRoot
  if (Test-Path -LiteralPath (Get-HelperChild $root 'installation.json')) { return $root }
  $parent = [IO.Path]::GetDirectoryName($root)
  if ([IO.Path]::GetFileName($parent) -eq 'versions') {
    $candidate = [IO.Path]::GetDirectoryName($parent)
    $currentFile = Get-HelperChild $candidate 'current.json'
    if (Test-Path -LiteralPath $currentFile) {
      $current = Get-Content -LiteralPath $currentFile -Raw -Encoding UTF8 | ConvertFrom-Json
      if ((Get-HelperChild $candidate $current.directory) -eq $root) { return $candidate }
    }
  }
  throw '未找到此版本对应的有效安装目录，请先安装图片助手'
}

function Write-HelperText([string]$Path, [string]$Text) {
  $null = Get-HelperFullPath $Path
  $tempFile = $Path + '.' + [guid]::NewGuid().ToString('N') + '.tmp'
  try {
    $stream = [IO.File]::Open($tempFile, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
    try {
      $bytes = [Text.UTF8Encoding]::new($false).GetBytes($Text)
      $stream.Write($bytes, 0, $bytes.Length)
      $stream.Flush($true)
    } finally { $stream.Dispose() }
    if (Test-Path -LiteralPath $Path) { [IO.File]::Replace($tempFile, $Path, [NullString]::Value) }
    else { [IO.File]::Move($tempFile, $Path) }
  } finally {
    if (Test-Path -LiteralPath $tempFile) { Remove-Item -LiteralPath $tempFile }
  }
}

function Write-HelperJson([string]$Path, $Value) {
  Write-HelperText $Path ($Value | ConvertTo-Json -Depth 12)
}

function Assert-HelperOwnedRoot($Context) {
  $root = $Context.Root
  $marker = Get-HelperChild $root 'installation.json'
  if (-not (Test-Path -LiteralPath $marker)) { throw '未找到有效安装标记，请勿删除该目录' }
  $data = Get-Content -LiteralPath $marker -Raw -Encoding UTF8 | ConvertFrom-Json
  if ($data.app -ne 'aibj-wps-images' -or $data.installRoot -ne $root) { throw '安装目录与安装标记不符' }
}

function Get-HelperStartupValue($Context) {
  if ($Context.TestMode) {
    if (-not (Test-Path -LiteralPath $Context.RegistryFile)) { return $null }
    $data = Get-Content -LiteralPath $Context.RegistryFile -Raw -Encoding UTF8 | ConvertFrom-Json
    return $data.AIBJWpsImageHelper
  }
  if (-not (Test-Path -LiteralPath $script:HelperRunKey)) { return $null }
  $properties = Get-ItemProperty -LiteralPath $script:HelperRunKey
  $property = $properties.PSObject.Properties[$script:HelperStartupName]
  if ($null -eq $property) { return $null }
  return $property.Value
}

function Set-HelperStartupValue($Context, $Value) {
  if ($Context.TestMode) {
    $data = @{}
    if (Test-Path -LiteralPath $Context.RegistryFile) {
      $existing = Get-Content -LiteralPath $Context.RegistryFile -Raw -Encoding UTF8 | ConvertFrom-Json
      foreach ($property in $existing.PSObject.Properties) { $data[$property.Name] = $property.Value }
    }
    if ($null -eq $Value) { $data.Remove($script:HelperStartupName) }
    else { $data[$script:HelperStartupName] = $Value }
    Write-HelperJson $Context.RegistryFile $data
  } elseif ($null -eq $Value) {
    if ($null -ne (Get-HelperStartupValue $Context)) {
      Remove-ItemProperty -LiteralPath $script:HelperRunKey -Name $script:HelperStartupName
      if ($null -ne (Get-HelperStartupValue $Context)) { throw '无法移除当前用户启动项' }
    }
  } else {
    if (-not (Test-Path -LiteralPath $script:HelperRunKey)) { New-Item -Path $script:HelperRunKey | Out-Null }
    New-ItemProperty -LiteralPath $script:HelperRunKey -Name $script:HelperStartupName -PropertyType String -Value $Value -Force | Out-Null
  }
}

function Get-HelperScheduledTaskName {
  $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
  return 'AIBJ-WpsImageHelper-' + ($sid -replace '[^A-Za-z0-9_-]', '_')
}

function Get-HelperScheduledTaskValue($Context) {
  if ($Context.TestMode) {
    if (-not (Test-Path -LiteralPath $Context.RegistryFile)) { return $null }
    $data = Get-Content -LiteralPath $Context.RegistryFile -Raw -Encoding UTF8 | ConvertFrom-Json
    return $data.PSObject.Properties[$script:HelperTaskValueName].Value
  }
  $taskName = Get-HelperScheduledTaskName
  $task = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
  if (-not $task) { return $null }
  return Export-ScheduledTask -TaskName $taskName
}

function Set-HelperScheduledTaskValue($Context, [bool]$Enabled, [string]$PreviousXml = '') {
  if ($Context.TestMode) {
    $data = @{}
    if (Test-Path -LiteralPath $Context.RegistryFile) {
      $existing = Get-Content -LiteralPath $Context.RegistryFile -Raw -Encoding UTF8 | ConvertFrom-Json
      foreach ($property in $existing.PSObject.Properties) { $data[$property.Name] = $property.Value }
    }
    if ($Enabled) { $data[$script:HelperTaskValueName] = ('"' + (Get-HelperChild $Context.Root 'Launch-AIBJWpsImageHelper.vbs') + '" -Background -Wait') }
    else { $data.Remove($script:HelperTaskValueName) }
    Write-HelperJson $Context.RegistryFile $data
    return
  }
  $taskName = Get-HelperScheduledTaskName
  $existing = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
  if ($existing) {
    $expected = Get-HelperChild $Context.Root 'Launch-AIBJWpsImageHelper.vbs'
    if (-not ($existing.Actions | Where-Object { $_.Arguments -and $_.Arguments -match [regex]::Escape($expected) })) {
      throw '同名的Windows登录任务不属于图片助手，未作修改'
    }
  }
  if ($Enabled) {
    if ($PreviousXml) {
      Register-ScheduledTask -TaskName $taskName -Xml $PreviousXml -Force | Out-Null
      return
    }
    $wscript = Join-Path $env:SystemRoot 'System32\wscript.exe'
    $action = New-ScheduledTaskAction -Execute $wscript -Argument ('"' + (Get-HelperChild $Context.Root 'Launch-AIBJWpsImageHelper.vbs') + '" -Background -Wait')
    $trigger = New-ScheduledTaskTrigger -AtLogOn -User ([Security.Principal.WindowsIdentity]::GetCurrent().Name)
    $principal = New-ScheduledTaskPrincipal -UserId ([Security.Principal.WindowsIdentity]::GetCurrent().Name) -LogonType Interactive -RunLevel Limited
    $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1)
    Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Description '尚达 PCM 图片助手登录启动与异常恢复' -Force | Out-Null
  } elseif ($existing) {
    Unregister-ScheduledTask -TaskName $taskName -Confirm:$false
  }
}

function Start-HelperScheduledTask($Context) {
  if ($Context.TestMode) { return }
  $task = Get-ScheduledTask -TaskName (Get-HelperScheduledTaskName) -ErrorAction Stop
  if ($task.State -ne 'Running') { Start-ScheduledTask -TaskName $task.TaskName }
}

function Get-HelperBackgroundLaunchArguments($Context) {
  $launcher = Get-HelperChild $Context.Root 'Launch-AIBJWpsImageHelper.vbs'
  if (-not (Test-Path -LiteralPath $launcher -PathType Leaf)) { throw '图片助手启动入口缺失，请重新安装' }
  return '"' + $launcher + '" -Background'
}

function Read-HelperScheduledTaskXml([string]$TaskName) {
  $file = Join-Path $env:SystemRoot ('System32\Tasks\' + $TaskName)
  if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { return @{ Exists = $false; Xml = '' } }
  try { return @{ Exists = $true; Xml = [IO.File]::ReadAllText($file) } } catch { return @{ Exists = $true; Xml = '' } }
}

function Test-HelperStartupEnabled($Context) {
  $launcher = Get-HelperChild $Context.Root 'Launch-AIBJWpsImageHelper.vbs'
  if ($Context.TestMode) {
    $task = Get-HelperScheduledTaskValue $Context
    if ($task -and $task -match [regex]::Escape($launcher)) { return $true }
    $run = Get-HelperStartupValue $Context
    if ($run -and $run -match [regex]::Escape($launcher)) { return $true }
    return $false
  }
  $taskName = Get-HelperScheduledTaskName
  $taskFile = Read-HelperScheduledTaskXml $taskName
  if ($taskFile.Exists -and $taskFile.Xml) {
    $enabled = $true
    if ($taskFile.Xml -match '(?s)<Settings>.*?<Enabled>\s*([^<]+?)\s*</Enabled>') { $enabled = ($Matches[1] -eq 'true') }
    $logonTrigger = [regex]::Match($taskFile.Xml, '(?s)<LogonTrigger>.*?<UserId>\s*([^<]+?)\s*</UserId>')
    $currentUser = [Security.Principal.WindowsIdentity]::GetCurrent()
    $triggerUser = if ($logonTrigger.Success) { $logonTrigger.Groups[1].Value } else { '' }
    $triggerMatches = $triggerUser -and (
      $triggerUser -eq $currentUser.User.Value -or
      $triggerUser -eq $currentUser.Name
    )
    if ($enabled -and $triggerMatches -and $taskFile.Xml.IndexOf($launcher, [StringComparison]::OrdinalIgnoreCase) -ge 0) { return $true }
  } elseif ($taskFile.Exists) {
    try {
      $task = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
      if ($task -and $task.Settings.Enabled -and ($task.Actions | Where-Object { $_.Arguments -and $_.Arguments -match [regex]::Escape($launcher) })) { return $true }
    } catch {}
  }
  $run = Get-HelperStartupValue $Context
  if ($run -and $run -match [regex]::Escape($launcher)) { return $true }
  return $false
}

function Test-HelperSupervisorRunning {
  $mutex = New-Object Threading.Mutex($false, 'Local\AIBJWpsImageHelperSupervisor')
  $ownsMutex = $false
  try {
    try { $ownsMutex = $mutex.WaitOne(0) } catch [Threading.AbandonedMutexException] { $ownsMutex = $true }
    return -not $ownsMutex
  } finally {
    if ($ownsMutex) { try { $mutex.ReleaseMutex() } catch {} }
    $mutex.Dispose()
  }
}

function Test-HelperTrayRunning {
  $mutex = New-Object Threading.Mutex($false, 'Local\AIBJWpsImageHelperTray')
  $ownsMutex = $false
  try {
    try { $ownsMutex = $mutex.WaitOne(0) } catch [Threading.AbandonedMutexException] { $ownsMutex = $true }
    return -not $ownsMutex
  } finally {
    if ($ownsMutex) { try { $mutex.ReleaseMutex() } catch {} }
    $mutex.Dispose()
  }
}

function Get-HelperHealth([int]$Port = 8794, [int]$TimeoutMilliseconds = 800) {
  return Invoke-HelperHealthRequest -Port $Port -TimeoutMilliseconds $TimeoutMilliseconds
}

if (-not (Get-Command -Name Invoke-HelperHealthRequest -CommandType Function -ErrorAction SilentlyContinue)) {
  function Invoke-HelperHealthRequest([int]$Port = 8794, [int]$TimeoutMilliseconds = 800) {
    $timeout = [Math]::Max(100, $TimeoutMilliseconds)
    $client = New-Object Net.Sockets.TcpClient
    try {
      $connect = $client.BeginConnect('127.0.0.1', $Port, $null, $null)
      if (-not $connect.AsyncWaitHandle.WaitOne($timeout)) { return $null }
      try { $client.EndConnect($connect) } catch { return $null }
      $stream = $client.GetStream()
      $stream.ReadTimeout = $timeout
      $stream.WriteTimeout = $timeout
      $request = 'GET /health HTTP/1.1' + "`r`n" + 'Host: 127.0.0.1:' + $Port + "`r`n" + 'Accept: application/json' + "`r`n" + 'Connection: close' + "`r`n`r`n"
      $payload = [Text.Encoding]::ASCII.GetBytes($request)
      $stream.Write($payload, 0, $payload.Length)
      $buffer = New-Object byte[] 4096
      $memory = New-Object IO.MemoryStream
      try {
        while ($memory.Length -le 65536) {
          try { $read = $stream.Read($buffer, 0, $buffer.Length) } catch { break }
          if ($read -le 0) { break }
          $memory.Write($buffer, 0, $read)
        }
        $text = [Text.Encoding]::UTF8.GetString($memory.ToArray())
      } finally { $memory.Dispose() }
      $split = $text.IndexOf("`r`n`r`n")
      if ($split -lt 0) { return $null }
      if ($text.Substring(0, $text.IndexOf("`r`n")) -notmatch ' 200 ') { return $null }
      $headerText = $text.Substring(0, $split)
      $body = $text.Substring($split + 4)
      if ($headerText -match '(?im)^Transfer-Encoding:\s*chunked') {
        $decoded = New-Object Text.StringBuilder
        $position = 0
        while ($position -lt $body.Length) {
          $lineEnd = $body.IndexOf("`r`n", $position)
          if ($lineEnd -lt 0) { break }
          $size = 0
          if (-not [int]::TryParse($body.Substring($position, $lineEnd - $position), [Globalization.NumberStyles]::HexNumber, $null, [ref]$size)) { break }
          if ($size -le 0) { break }
          $chunkStart = $lineEnd + 2
          if ($chunkStart + $size -gt $body.Length) { break }
          [void]$decoded.Append($body.Substring($chunkStart, $size))
          $position = $chunkStart + $size + 2
        }
        $body = $decoded.ToString()
      }
      if (-not $body.Trim()) { return $null }
      return ($body | ConvertFrom-Json)
    } catch { return $null } finally { $client.Close() }
  }
}

function Test-HelperPortOccupied([int]$Port = 8794) {
  $client = New-Object Net.Sockets.TcpClient
  try {
    $connect = $client.BeginConnect('127.0.0.1', $Port, $null, $null)
    if ($connect.AsyncWaitHandle.WaitOne(300)) {
      try { $client.EndConnect($connect); return $true } catch { return $false }
    }
    return $false
  } finally { $client.Close() }
}

function Request-HelperStop($Context) {
  if ($Context.TestMode) { return }
  $base = 'http://127.0.0.1:8794'
  $health = Get-HelperHealth
  if (-not $health -or $health.app -ne 'aibj-wps-images') { return }
  try {
    $page = Invoke-WebRequest -Uri ($base + '/') -UseBasicParsing -TimeoutSec 4
    $nonce = [regex]::Match([string]$page.Content, 'data-nonce="([a-f0-9]{64})"').Groups[1].Value
    if (-not $nonce) { throw '未取得退出授权' }
    $body = ConvertTo-Json -Compress -InputObject @{ nonce = $nonce }
    Invoke-WebRequest -Uri ($base + '/quit') -Method Post -Headers @{ Origin = $base } -ContentType 'application/json' -Body $body -UseBasicParsing -TimeoutSec 6 | Out-Null
  } catch {
    throw ('旧版图片助手未能自动退出：' + $_.Exception.Message + '。请重新启动电脑后再安装，原版本未更改。')
  }
}

function Stop-HelperForInstall($Context, [int]$TimeoutSeconds = 75, [switch]$IgnoreTray) {
  if ($Context.TestMode) { return }
  if (Test-Path -LiteralPath $Context.Root -PathType Container) {
    $stopFile = Get-HelperChild $Context.Root 'stop-this-session.json'
    if (-not (Test-Path -LiteralPath $stopFile)) {
      Write-HelperJson $stopFile @{ requestedAt = [DateTime]::UtcNow.ToString('o') }
    }
  }
  $stopRequested = $false
  $deadline = [DateTime]::UtcNow.AddSeconds($TimeoutSeconds)
  while ([DateTime]::UtcNow -lt $deadline) {
    $health = Get-HelperHealth
    if ($health -and $health.app -eq 'aibj-wps-images') {
      if (-not $stopRequested) {
        Request-HelperStop $Context
        $stopRequested = $true
      }
    } else {
      $running = Test-HelperSupervisorRunning
      if (-not $running -and ($IgnoreTray -or -not (Test-HelperTrayRunning))) { return }
    }
    Start-Sleep -Milliseconds 500
  }
  if ($stopRequested) { throw '旧版图片助手已收到退出请求，但尚未完全停止。请稍等后重新双击安装文件。' }
  throw '旧版图片助手正在启动且未能自动停止。请重新启动电脑后再安装，原版本未更改。'
}

function Start-HelperBackground($Context, [string]$StartupMode, [switch]$Installed) {
  if ($Context.TestMode) { return }
  $arguments = Get-HelperBackgroundLaunchArguments $Context
  if ($Installed) { $arguments += ' -Installed' }
  $wscript = Join-Path $env:SystemRoot 'System32\wscript.exe'
  Start-Process -FilePath $wscript -ArgumentList $arguments -WindowStyle Hidden
}

function Sync-HelperStartup($Context, [bool]$Enabled) {
  $previousTask = Get-HelperScheduledTaskValue $Context
  $previousRun = Get-HelperStartupValue $Context
  if ($previousRun) {
    $legacyLauncher = Get-HelperChild $Context.Root 'Launch-AIBJWpsImageHelper.vbs'
    if ($previousRun -notmatch [regex]::Escape('"' + $legacyLauncher + '"')) { throw '同名的Windows登录启动项不属于图片助手，未作修改' }
  }
  $taskChanged = $false
  $runWriteAttempted = $false
  try {
    try { Set-HelperScheduledTaskValue $Context $Enabled }
    catch {
      if (-not $Enabled -or $previousTask -or $_.FullyQualifiedErrorId -notmatch '^HRESULT 0x80070005,Register-ScheduledTask(?:,|$)') { throw }
      $wscript = Join-Path $env:SystemRoot 'System32\wscript.exe'
      $command = '"' + $wscript + '" ' + (Get-HelperBackgroundLaunchArguments $Context)
      if ($command.Length -gt 260) { throw '当前用户启动命令过长，无法登记图片助手的后台启动' }
      $runWriteAttempted = $true
      Set-HelperStartupValue $Context $command
      if ((Get-HelperStartupValue $Context) -cne $command) { throw '未能登记当前用户的图片助手启动项' }
      return 'CurrentUser'
    }
    $taskChanged = $true
    if ($Enabled -and -not $Context.TestMode) {
      $registered = Get-ScheduledTask -TaskName (Get-HelperScheduledTaskName) -ErrorAction Stop
      if (-not $registered -or -not $registered.Settings.Enabled) { throw 'Windows登录任务未能启用' }
    }
    $runWriteAttempted = $true
    Set-HelperStartupValue $Context $null
    if ($Enabled) { return 'ScheduledTask' }
  } catch {
    $failure = $_
    $restoreErrors = @()
    if ($taskChanged) {
      try {
        if ($Context.TestMode) { Set-HelperScheduledTaskValue $Context ([bool]$previousTask) }
        elseif ($previousTask) { Set-HelperScheduledTaskValue $Context $true $previousTask }
        else { Set-HelperScheduledTaskValue $Context $false }
      } catch { $restoreErrors += $_.ToString() }
    }
    if ($runWriteAttempted) {
      try { Set-HelperStartupValue $Context $previousRun } catch { $restoreErrors += $_.ToString() }
    }
    if ($restoreErrors.Count) { $failure.Exception.Data['AIBJStartupRollbackError'] = $restoreErrors -join [Environment]::NewLine }
    throw $failure
  }
}

function Get-HelperMenuDirectory($Context) {
  if ($Context.TestMode) { return Join-Path ([IO.Path]::GetDirectoryName($Context.RegistryFile)) 'isolated-menu' }
  return [Environment]::GetFolderPath('Programs')
}

function Assert-HelperStopped($Context) {
  if ($Context.TestMode) { return }
  $health = Get-HelperHealth
  if ($health -and $health.app -eq 'aibj-wps-images') { throw '旧版图片助手仍在运行，请稍等后重新双击安装文件' }
  $deadline = [DateTime]::UtcNow.AddSeconds(20)
  while ($true) {
    if (-not (Test-HelperSupervisorRunning)) { return }
    if ([DateTime]::UtcNow -ge $deadline) { throw '图片助手后台看护器尚未退出，请稍等后重试' }
    Start-Sleep -Milliseconds 250
  }
}
