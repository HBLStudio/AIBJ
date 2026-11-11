$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSHOME 'Modules\Microsoft.PowerShell.Utility') -Force
Import-Module (Join-Path $PSHOME 'Modules\Microsoft.PowerShell.Management') -Force
try {
  $health = $null
  try { $health = Invoke-RestMethod -Uri 'http://127.0.0.1:8794/health' -TimeoutSec 2 } catch {}
  if ($null -ne $health -and $health.app -ne 'aibj-wps-images') { throw '端口已被其他程序占用' }
  if ($null -ne $health -and $health.version -ne '1.0.0') { throw '请先退出旧版图片助手再重试' }
  if ($null -eq $health) {
    Start-Process -FilePath (Join-Path $PSScriptRoot 'node.exe') -ArgumentList @(('"' + (Join-Path $PSScriptRoot 'helper.mjs') + '"')) -WorkingDirectory $PSScriptRoot -WindowStyle Hidden
    for ($attempt = 0; $attempt -lt 20; $attempt++) {
      Start-Sleep -Milliseconds 250
      try { $health = Invoke-RestMethod -Uri 'http://127.0.0.1:8794/health' -TimeoutSec 1; break } catch {}
    }
  }
  if ($null -eq $health -or $health.app -ne 'aibj-wps-images') { throw '助手未启动' }
  Start-Process 'http://127.0.0.1:8794/'
} catch {
  Add-Type -AssemblyName System.Windows.Forms
  [void][Windows.Forms.MessageBox]::Show('图片助手未能启动。请检查是否完整安装、端口是否被占用，再从开始菜单重试。', 'AIBJ图片助手')
  exit 1
}
