[CmdletBinding()]
param(
  [switch]$OpenManagement,
  [switch]$Installed,
  [switch]$SmokeTest,
  [switch]$RequestStopOnly,
  [string]$InstallRoot = $PSScriptRoot,
  [switch]$TestMode,
  [string]$TestRegistryFile = ''
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'WpsImageHelper.Common.ps1')
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Net.Http
[Windows.Forms.Application]::EnableVisualStyles()

$context = Get-HelperContext $InstallRoot -TestMode:$TestMode -TestRegistryFile $TestRegistryFile
Assert-HelperOwnedRoot $context
if ($RequestStopOnly) {
  try {
    Stop-HelperForInstall $context -IgnoreTray | Out-Null
    exit 0
  } catch {
    exit 1
  }
}
$current = Get-Content -LiteralPath (Get-HelperChild $context.Root 'current.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$versionRoot = Get-HelperChild $context.Root $current.directory
$manifest = Get-Content -LiteralPath (Get-HelperChild $versionRoot 'manifest.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$script:version = [string]$manifest.version
$script:lastSnapshot = $null
$script:startedAt = [DateTime]::UtcNow
$script:stopFile = Get-HelperChild $context.Root 'stop-this-session.json'
$script:startupEnabledCache = $null
$script:startupEnabledCheckedAt = [DateTime]::MinValue
$healthHandler = New-Object Net.Http.HttpClientHandler
$healthHandler.UseProxy = $false
$script:healthClient = New-Object Net.Http.HttpClient($healthHandler)
$script:healthClient.Timeout = [TimeSpan]::FromMilliseconds(1500)
$script:healthTask = $null
$script:healthTaskStartedAt = [DateTime]::MinValue
$script:healthCache = $null
$script:healthLastCompletedAt = [DateTime]::MinValue
$script:repairProcess = $null
$script:repairStartedAt = [DateTime]::MinValue
$script:managementPending = $false
$script:managementDeadline = [DateTime]::MinValue
$script:exitProcess = $null
$script:lastWatcherStartAt = [DateTime]::MinValue
$script:menuOpen = $false
$script:lastStatusKey = ''

function Open-HelperManagement {
  Start-HelperWatcher
  $deadline = [DateTime]::UtcNow.AddSeconds(20)
  while ([DateTime]::UtcNow -lt $deadline) {
    $health = Get-HelperHealth
    if ($health -and $health.app -eq 'aibj-wps-images') { break }
    Start-Sleep -Milliseconds 500
  }
  try { Start-Process -FilePath 'http://127.0.0.1:8794/' } catch {
    [Windows.Forms.MessageBox]::Show('图片助手还没有启动好，请稍后再试。', '尚达 PCM 图片助手') | Out-Null
  }
}

function Request-HelperManagement {
  try { Start-HelperWatcher } catch {
    $script:icon.ShowBalloonTip(6000, '尚达 PCM 图片助手', $_.Exception.Message, [Windows.Forms.ToolTipIcon]::Warning)
    return
  }
  $script:managementPending = $true
  $script:managementDeadline = [DateTime]::UtcNow.AddSeconds(20)
  Start-HelperHealthProbe
  Complete-HelperManagement
}

function Complete-HelperManagement {
  if (-not $script:managementPending) { return }
  if ($script:healthCache -and $script:healthCache.app -eq 'aibj-wps-images') {
    $script:managementPending = $false
    try { Start-Process -FilePath 'http://127.0.0.1:8794/' } catch {
      $script:icon.ShowBalloonTip(6000, '尚达 PCM 图片助手', '浏览器没有打开，请双击托盘图标重试。', [Windows.Forms.ToolTipIcon]::Warning)
    }
    return
  }
  if ([DateTime]::UtcNow -ge $script:managementDeadline) {
    $script:managementPending = $false
    $script:icon.ShowBalloonTip(8000, '尚达 PCM 图片助手', '图片助手还没有启动好，请稍后再双击托盘图标。', [Windows.Forms.ToolTipIcon]::Warning)
  }
}

function Start-HelperWatcher {
  if ($TestMode -or (Test-HelperSupervisorRunning)) { return }
  $watcher = Get-HelperChild $context.Root 'Watch-AIBJWpsImageHelper.ps1'
  if (-not (Test-Path -LiteralPath $watcher -PathType Leaf)) { throw '图片助手后台程序缺失，请重新安装' }
  $powerShell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
  $arguments = '-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + $watcher + '"'
  Start-Process -FilePath $powerShell -ArgumentList $arguments -WindowStyle Hidden
}

function Get-HelperStartupEnabledCached {
  if ($null -ne $script:startupEnabledCache -and ([DateTime]::UtcNow - $script:startupEnabledCheckedAt).TotalSeconds -lt 120) {
    return $script:startupEnabledCache
  }
  $script:startupEnabledCache = Test-HelperStartupEnabled $context
  $script:startupEnabledCheckedAt = [DateTime]::UtcNow
  return $script:startupEnabledCache
}

function Start-HelperHealthProbe {
  if ($null -ne $script:healthTask) { return }
  try {
    $script:healthTaskStartedAt = [DateTime]::UtcNow
    $script:healthTask = $script:healthClient.GetStringAsync('http://127.0.0.1:8794/health')
  } catch {
    $script:healthTask = $null
    $script:healthCache = $null
  }
}

function Update-HelperHealthCache {
  if ($null -eq $script:healthTask) {
    if (([DateTime]::UtcNow - $script:healthLastCompletedAt).TotalSeconds -ge 2) { Start-HelperHealthProbe }
    return
  }
  if (-not $script:healthTask.IsCompleted) { return }
  $task = $script:healthTask
  $script:healthTask = $null
  $script:healthLastCompletedAt = [DateTime]::UtcNow
  try {
    if ($task.Status -eq [Threading.Tasks.TaskStatus]::RanToCompletion) {
      $health = $task.Result | ConvertFrom-Json
      if ($health.app -eq 'aibj-wps-images' -and [string]$health.version -match '^\d+\.\d+\.\d+$') { $script:healthCache = $health }
      else { $script:healthCache = $null }
    } else {
      $script:healthCache = $null
    }
  } catch {
    $script:healthCache = $null
  }
}

function New-HelperTrayIcon([Drawing.Color]$Color, [string]$Glyph) {
  $bitmap = New-Object Drawing.Bitmap(32, 32)
  $graphics = [Drawing.Graphics]::FromImage($bitmap)
  try {
    $graphics.SmoothingMode = [Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $graphics.Clear([Drawing.Color]::Transparent)
    $brush = New-Object Drawing.SolidBrush($Color)
    try { $graphics.FillEllipse($brush, 2, 2, 28, 28) } finally { $brush.Dispose() }
    $font = New-Object Drawing.Font('Segoe UI', 17, [Drawing.FontStyle]::Bold, [Drawing.GraphicsUnit]::Pixel)
    try {
      $format = New-Object Drawing.StringFormat
      $format.Alignment = [Drawing.StringAlignment]::Center
      $format.LineAlignment = [Drawing.StringAlignment]::Center
      $white = [Drawing.Brushes]::White
      $graphics.DrawString($Glyph, $font, $white, (New-Object Drawing.RectangleF(0, 0, 32, 32)), $format)
      $format.Dispose()
    } finally { $font.Dispose() }
    $handle = $bitmap.GetHicon()
    $icon = [Drawing.Icon]::FromHandle($handle)
    try { return $icon.Clone() } finally { $icon.Dispose() }
  } finally {
    $graphics.Dispose()
    $bitmap.Dispose()
  }
}

function Get-HelperTraySnapshot($health, [bool]$startupEnabled) {
  if ($health -and $health.app -eq 'aibj-wps-images') {
    if ($health.version -eq $script:version) {
      if ($startupEnabled) {
        return @{ Kind = 'Running'; Label = '运行正常'; Detail = '可以正常粘贴 WPS 原图'; StartupEnabled = $true; Level = 'green' }
      }
      return @{ Kind = 'Running'; Label = '运行正常，自启未开启'; Detail = '图片助手正在运行，但下次登录电脑后不会自动启动'; StartupEnabled = $false; Level = 'yellow' }
    }
    return @{ Kind = 'Update'; Label = '需要更新'; Detail = ('当前版本 ' + $health.version + '，需要更新到 ' + $script:version); StartupEnabled = $startupEnabled; Level = 'yellow' }
  }
  if ($health -and $health.app -ne 'aibj-wps-images') {
    return @{ Kind = 'Conflict'; Label = '端口被占用'; Detail = '本机 8794 端口被其他程序占用，图片助手暂时无法启动'; StartupEnabled = $startupEnabled; Level = 'red' }
  }
  if (([DateTime]::UtcNow - $script:healthLastCompletedAt).TotalSeconds -lt 10 -and $script:healthLastCompletedAt -ne [DateTime]::MinValue) {
    return @{ Kind = 'Unresponsive'; Label = '暂无响应'; Detail = '图片助手没有正常响应，可以右键选择「重新打开助手」'; StartupEnabled = $startupEnabled; Level = 'red' }
  }
  if (([DateTime]::UtcNow - $script:startedAt).TotalSeconds -lt 25) {
    return @{ Kind = 'Starting'; Label = '正在启动'; Detail = '正在打开图片助手，请稍候'; StartupEnabled = $startupEnabled; Level = 'yellow' }
  }
  return @{ Kind = 'Stopped'; Label = '未运行'; Detail = '图片助手没有运行，双击托盘图标可以重新打开'; StartupEnabled = $startupEnabled; Level = 'red' }
}

function Set-HelperTrayStatus($Snapshot) {
  $script:lastSnapshot = $Snapshot
  $key = '{0}|{1}|{2}|{3}|{4}' -f [string]$Snapshot.Kind, [string]$Snapshot.Label, [string]$Snapshot.Detail, [string]$Snapshot.StartupEnabled, [string]$Snapshot.Level
  if ($key -eq $script:lastStatusKey) { return }
  $script:statusItem.Text = '图片助手：' + $Snapshot.Label
  $script:statusItem.ForeColor = if ($Snapshot.Level -eq 'green') { [Drawing.Color]::FromArgb(22, 112, 82) } elseif ($Snapshot.Level -eq 'yellow') { [Drawing.Color]::FromArgb(158, 103, 0) } else { [Drawing.Color]::FromArgb(180, 47, 47) }
  $script:detailItem.Text = $Snapshot.Detail
  $script:detailItem.Visible = [bool]$Snapshot.Detail
  $script:startupItem.Text = '开机自启：' + $(if ($Snapshot.StartupEnabled) { '已开启' } else { '未开启，需要修复' })
  $script:startupItem.ForeColor = if ($Snapshot.StartupEnabled) { [Drawing.Color]::FromArgb(68, 82, 76) } else { [Drawing.Color]::FromArgb(158, 103, 0) }
  $script:repairItem.Visible = -not $Snapshot.StartupEnabled
  $script:restartItem.Visible = $Snapshot.Kind -ne 'Running'
  $script:icon.Icon = if ($Snapshot.Level -eq 'green') { $script:greenIcon } elseif ($Snapshot.Level -eq 'yellow') { $script:yellowIcon } else { $script:redIcon }
  $script:icon.Text = '图片助手' + $Snapshot.Label + '｜开机自启' + $(if ($Snapshot.StartupEnabled) { '已开启' } else { '未开启' })
  $script:lastStatusKey = $key
}

function Update-HelperTrayStatus {
  try {
    if (Test-Path -LiteralPath $script:stopFile) {
      if ($null -eq $script:exitProcess) {
        Close-HelperTray
        return
      }
    }
    Update-HelperHealthCache
    if (-not $script:healthCache -and ([DateTime]::UtcNow - $script:startedAt).TotalSeconds -gt 3 -and ([DateTime]::UtcNow - $script:lastWatcherStartAt).TotalSeconds -ge 15) {
      $script:lastWatcherStartAt = [DateTime]::UtcNow
      try { Start-HelperWatcher } catch {}
    }
    Complete-HelperManagement
    Complete-HelperStartupRepair
    if (-not $script:menuOpen) {
      Set-HelperTrayStatus (Get-HelperTraySnapshot $script:healthCache (Get-HelperStartupEnabledCached))
    }
  } catch {
    Set-HelperTrayStatus @{ Kind = 'Error'; Label = '检查失败'; Detail = $_.Exception.Message; StartupEnabled = $false; Level = 'red' }
  }
}

function Close-HelperTray {
  if ($script:timer) { $script:timer.Stop() }
  if ($script:icon) { $script:icon.Visible = $false }
  [Windows.Forms.Application]::Exit()
}

function Start-HelperStartupRepair {
  if ($null -ne $script:repairProcess) { return }
  try {
    $setter = Get-HelperChild $context.Root 'Set-AIBJWpsImageHelperStartup.ps1'
    $powerShell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
    $arguments = '-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + $setter + '" -Enabled -InstallRoot "' + $context.Root + '"'
    $script:repairProcess = Start-Process -FilePath $powerShell -ArgumentList $arguments -WindowStyle Hidden -PassThru
    $script:repairStartedAt = [DateTime]::UtcNow
    $script:repairItem.Enabled = $false
    $script:repairItem.Text = '正在修复开机自启…'
    $script:icon.ShowBalloonTip(4000, '尚达 PCM 图片助手', '正在修复开机自启，菜单可以继续使用。', [Windows.Forms.ToolTipIcon]::Info)
  } catch {
    $script:icon.ShowBalloonTip(8000, '尚达 PCM 图片助手', '开机自启没有修复成功，请重新运行安装文件。', [Windows.Forms.ToolTipIcon]::Warning)
  }
}

function Complete-HelperStartupRepair {
  if ($null -eq $script:repairProcess) { return }
  $finished = $false
  try { $finished = $script:repairProcess.HasExited } catch { $finished = $true }
  if (-not $finished -and ([DateTime]::UtcNow - $script:repairStartedAt).TotalSeconds -lt 30) { return }
  $exitCode = $null
  if ($finished) { try { $exitCode = $script:repairProcess.ExitCode } catch {} }
  $script:repairProcess = $null
  $script:repairItem.Enabled = $true
  $script:repairItem.Text = '修复开机自启'
  $script:startupEnabledCheckedAt = [DateTime]::MinValue
  $enabled = Get-HelperStartupEnabledCached
  if ($finished -and $exitCode -eq 0 -and $enabled) {
    $script:icon.ShowBalloonTip(5000, '尚达 PCM 图片助手', '开机自启已修复。', [Windows.Forms.ToolTipIcon]::Info)
  } else {
    $script:icon.ShowBalloonTip(8000, '尚达 PCM 图片助手', '开机自启没有修复成功，请重新运行安装文件。', [Windows.Forms.ToolTipIcon]::Warning)
  }
}

function Start-HelperExit {
  if ($null -ne $script:exitProcess) { return }
  try {
    if (-not (Test-Path -LiteralPath $script:stopFile)) {
      Write-HelperJson $script:stopFile @{ requestedAt = [DateTime]::UtcNow.ToString('o') }
    }
    $powerShell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
    $arguments = '-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + $PSCommandPath + '" -RequestStopOnly -InstallRoot "' + $context.Root + '"'
    $script:exitProcess = Start-Process -FilePath $powerShell -ArgumentList $arguments -WindowStyle Hidden -PassThru
    $script:icon.Visible = $false
    Close-HelperTray
  } catch {
    $script:exitProcess = $null
    $script:icon.ShowBalloonTip(10000, '尚达 PCM 图片助手', '图片助手暂时没有退出，请稍后再试。', [Windows.Forms.ToolTipIcon]::Warning)
  }
}

function Copy-HelperDiagnostics {
  $snapshot = $script:lastSnapshot
  $lines = @(
    '尚达 PCM 图片助手 ' + $script:version,
    '状态：' + $(if ($snapshot) { $snapshot.Label } else { '尚未检查' }),
    '说明：' + $(if ($snapshot) { $snapshot.Detail } else { '' }),
    '开机自启：' + $(if ($snapshot -and $snapshot.StartupEnabled) { '已开启' } else { '未开启' }),
    '安装目录：' + $context.Root,
    '检查时间：' + [DateTime]::Now.ToString('yyyy-MM-dd HH:mm:ss')
  )
  try {
    [Windows.Forms.Clipboard]::SetText(($lines -join [Environment]::NewLine))
    $script:icon.ShowBalloonTip(4000, '尚达 PCM 图片助手', '状态信息已复制。', [Windows.Forms.ToolTipIcon]::Info)
  } catch {
    $script:icon.ShowBalloonTip(5000, '尚达 PCM 图片助手', '暂时无法复制，请稍后再试。', [Windows.Forms.ToolTipIcon]::Warning)
  }
}

$trayMutexName = if ($TestMode) { 'Local\AIBJWpsImageHelperTray-Test-' + [guid]::NewGuid().ToString('N') } else { 'Local\AIBJWpsImageHelperTray' }
$trayMutex = New-Object Threading.Mutex($false, $trayMutexName)
$ownsTray = $false
try {
  try { $ownsTray = $trayMutex.WaitOne(0) } catch [Threading.AbandonedMutexException] { $ownsTray = $true }
  if (-not $ownsTray) {
    if ($OpenManagement) { Open-HelperManagement }
    exit 0
  }
  if (Test-Path -LiteralPath $script:stopFile) { Remove-Item -LiteralPath $script:stopFile -Force }
  Start-HelperWatcher

  $script:greenIcon = New-HelperTrayIcon ([Drawing.Color]::FromArgb(22, 112, 82)) '✓'
  $script:yellowIcon = New-HelperTrayIcon ([Drawing.Color]::FromArgb(201, 138, 24)) '!'
  $script:redIcon = New-HelperTrayIcon ([Drawing.Color]::FromArgb(190, 52, 52)) '×'
  $menu = New-Object Windows.Forms.ContextMenuStrip
  $menu.Font = New-Object Drawing.Font('Microsoft YaHei UI', 9)
  $menu.Add_Opening({ $script:menuOpen = $true })
  $menu.Add_Closed({ $script:menuOpen = $false; Update-HelperTrayStatus })

  $script:statusItem = New-Object Windows.Forms.ToolStripMenuItem
  $script:statusItem.Font = New-Object Drawing.Font($menu.Font, [Drawing.FontStyle]::Bold)
  $script:statusItem.Enabled = $false
  $script:detailItem = New-Object Windows.Forms.ToolStripMenuItem
  $script:detailItem.Enabled = $false
  $script:startupItem = New-Object Windows.Forms.ToolStripMenuItem
  $script:startupItem.Enabled = $false
  $script:repairItem = New-Object Windows.Forms.ToolStripMenuItem '修复开机自启'
  $script:repairItem.Add_Click({ Start-HelperStartupRepair })
  $script:openItem = New-Object Windows.Forms.ToolStripMenuItem '打开图片助手'
  $script:openItem.Font = New-Object Drawing.Font($menu.Font, [Drawing.FontStyle]::Bold)
  $script:openItem.Add_Click({ Request-HelperManagement })
  $script:restartItem = New-Object Windows.Forms.ToolStripMenuItem '重新打开助手'
  $script:restartItem.Add_Click({
    try {
      Start-HelperWatcher
      $script:startedAt = [DateTime]::UtcNow
      Update-HelperTrayStatus
    } catch { $script:icon.ShowBalloonTip(6000, '尚达 PCM 图片助手', $_.Exception.Message, [Windows.Forms.ToolTipIcon]::Warning) }
  })
  $copyItem = New-Object Windows.Forms.ToolStripMenuItem '复制诊断信息'
  $copyItem.Add_Click({ Copy-HelperDiagnostics })
  $exitItem = New-Object Windows.Forms.ToolStripMenuItem '退出本次运行'
  $exitItem.Add_Click({ Start-HelperExit })
  [void]$menu.Items.Add($script:statusItem)
  [void]$menu.Items.Add($script:detailItem)
  [void]$menu.Items.Add($script:startupItem)
  [void]$menu.Items.Add($script:repairItem)
  [void]$menu.Items.Add((New-Object Windows.Forms.ToolStripSeparator))
  [void]$menu.Items.Add($script:openItem)
  [void]$menu.Items.Add($script:restartItem)
  [void]$menu.Items.Add($copyItem)
  [void]$menu.Items.Add((New-Object Windows.Forms.ToolStripSeparator))
  [void]$menu.Items.Add($exitItem)

  $script:icon = New-Object Windows.Forms.NotifyIcon
  $script:icon.Icon = $script:redIcon
  $script:icon.Text = '图片助手'
  $script:icon.ContextMenuStrip = $menu
  $script:icon.Visible = $true
  $script:icon.Add_MouseDoubleClick({ Request-HelperManagement })

  $script:timer = New-Object Windows.Forms.Timer
  $script:timer.Interval = 1000
  $script:timer.Add_Tick({ Update-HelperTrayStatus })
  $script:timer.Start()
  Start-HelperHealthProbe
  Update-HelperTrayStatus
  if ($OpenManagement) { Request-HelperManagement }
  if ($Installed) {
    $script:icon.ShowBalloonTip(8000, '尚达 PCM 图片助手', '图片助手已安装好，可以回去粘贴图片了。', [Windows.Forms.ToolTipIcon]::Info)
  }
  if ($SmokeTest) {
    Write-Output ('AIBJ_TRAY_OK ' + $script:lastSnapshot.Label)
    $script:timer.Stop()
    $script:icon.Visible = $false
    [Windows.Forms.Application]::Exit()
  } else { [Windows.Forms.Application]::Run() }
} finally {
  if ($script:timer) { $script:timer.Stop(); $script:timer.Dispose() }
  if ($script:icon) { $script:icon.Visible = $false; $script:icon.Dispose() }
  if ($script:healthClient) { $script:healthClient.Dispose() }
  if ($menu) { $menu.Dispose() }
  foreach ($icon in @($script:greenIcon, $script:yellowIcon, $script:redIcon)) { if ($icon) { $icon.Dispose() } }
  if ($ownsTray) { try { $trayMutex.ReleaseMutex() } catch {} }
  $trayMutex.Dispose()
}
