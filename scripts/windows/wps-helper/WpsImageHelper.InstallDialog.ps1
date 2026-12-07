function Initialize-HelperWindowsForms {
  if ($script:HelperWindowsFormsReady) { return }
  Add-Type -AssemblyName System.Windows.Forms -ErrorAction Stop
  Add-Type -AssemblyName System.Drawing -ErrorAction Stop
  $script:HelperWindowsFormsReady = $true
}

function New-HelperInstallDialog([bool]$IsUpdate, $Settings = $null) {
  Initialize-HelperWindowsForms
  $form = New-Object Windows.Forms.Form
  $form.Text = '安装尚达 PCM 图片助手'
  $form.ClientSize = New-Object Drawing.Size(520, 310)
  $form.StartPosition = 'CenterScreen'
  $form.FormBorderStyle = 'FixedDialog'
  $form.MaximizeBox = $false
  $form.MinimizeBox = $false
  $form.AutoScaleMode = 'Dpi'
  $form.Font = New-Object Drawing.Font('Microsoft YaHei UI', 10)
  $label = New-Object Windows.Forms.Label
  $label.SetBounds(20, 18, 480, 68)
  $label.Text = '安装到当前用户目录，无需管理员权限。仅在授权网站发起粘贴时读取WPS当前引用的原图，不读取工作簿，不扫描目录。'
  $form.Controls.Add($label)
  $startup = New-Object Windows.Forms.Label
  $startup.Name = 'StartupRequired'
  $startup.Text = '开机后台启动（必备，登录电脑后自动运行）'
  $startup.SetBounds(20, 95, 480, 30)
  $form.Controls.Add($startup)
  $trust = New-Object Windows.Forms.CheckBox
  $trust.Name = 'TrustOfficialSite'
  $trust.Text = '信任正式网站，记住本次选择'
  $trust.SetBounds(20, 132, 480, 30)
  $trust.Checked = $true
  $form.Controls.Add($trust)
  $site = New-Object Windows.Forms.Label
  $site.Text = 'https://mongo.u622068.nyat.app:19092'
  $site.SetBounds(42, 166, 460, 27)
  $form.Controls.Add($site)
  $hint = New-Object Windows.Forms.Label
  $hint.SetBounds(20, 200, 480, 55)
  $hint.Text = '可取消勾选网站信任。确认安装后设置才生效。'
  if ($IsUpdate) {
    $form.Text = '更新尚达 PCM 图片助手'
    if ($null -ne $Settings) {
      $trust.Checked = $script:HelperOfficialOrigin -in @($Settings.trustedOrigins)
    }
    $trust.Enabled = $false
    $hint.Text = '更新会补齐必备的开机后台启动，并保留已保存的网站信任。网站信任安装后仍可在助手管理页撤销。'
  }
  $form.Controls.Add($hint)
  $accept = New-Object Windows.Forms.Button
  $accept.Text = '确认安装'
  if ($IsUpdate) { $accept.Text = '确认更新' }
  $accept.SetBounds(270, 270, 110, 36)
  $accept.DialogResult = [Windows.Forms.DialogResult]::OK
  $cancel = New-Object Windows.Forms.Button
  $cancel.Text = '取消'
  $cancel.SetBounds(390, 270, 110, 36)
  $cancel.DialogResult = [Windows.Forms.DialogResult]::Cancel
  $form.Controls.AddRange(@($accept, $cancel))
  $form.AcceptButton = $accept
  $form.CancelButton = $cancel
  return $form
}

function Show-HelperInstallDialog([bool]$IsUpdate, $Settings = $null) {
  $form = New-HelperInstallDialog $IsUpdate $Settings
  try {
    $confirmed = $form.ShowDialog() -eq [Windows.Forms.DialogResult]::OK
    return @{
      Confirmed = $confirmed
      Trust = $form.Controls['TrustOfficialSite'].Checked
    }
  } finally { $form.Dispose() }
}

function New-HelperRunningDialog {
  Initialize-HelperWindowsForms
  $form = New-Object Windows.Forms.Form
  $form.Text = '正在结束旧版图片助手'
  $form.ClientSize = New-Object Drawing.Size(540, 205)
  $form.StartPosition = 'CenterScreen'
  $form.FormBorderStyle = 'FixedDialog'
  $form.MaximizeBox = $false
  $form.MinimizeBox = $false
  $form.AutoScaleMode = 'Dpi'
  $form.Font = New-Object Drawing.Font('Microsoft YaHei UI', 10)
  $label = New-Object Windows.Forms.Label
  $label.Text = '安装程序正在自动结束旧版图片助手，不需要你打开管理页。如果超过一分钟仍未完成，请重新启动电脑后再双击安装文件。'
  $label.SetBounds(20, 20, 500, 90)
  $form.Controls.Add($label)
  $retry = New-Object Windows.Forms.Button
  $retry.Text = '重试自动退出'
  $retry.SetBounds(190, 140, 155, 38)
  $retry.DialogResult = [Windows.Forms.DialogResult]::Retry
  $cancel = New-Object Windows.Forms.Button
  $cancel.Text = '取消'
  $cancel.SetBounds(390, 140, 130, 38)
  $cancel.DialogResult = [Windows.Forms.DialogResult]::Cancel
  $form.Controls.AddRange(@($retry, $cancel))
  $form.AcceptButton = $retry
  $form.CancelButton = $cancel
  return $form
}

function Wait-HelperStopped($Context, [switch]$NonInteractive) {
  while ($true) {
    try { Stop-HelperForInstall $Context; Assert-HelperStopped $Context; return $true }
    catch {
      if ($NonInteractive) { throw }
      $form = New-HelperRunningDialog
      try {
        if ($form.ShowDialog() -ne [Windows.Forms.DialogResult]::Retry) { return $false }
      } finally { $form.Dispose() }
    }
  }
}

function Show-HelperSetupProgress {
  try { Initialize-HelperWindowsForms } catch { return $null }
  $form = New-Object Windows.Forms.Form
  $form.Text = '正在安装尚达 PCM 图片助手'
  $form.ClientSize = New-Object Drawing.Size(440, 145)
  $form.StartPosition = 'CenterScreen'
  $form.FormBorderStyle = 'FixedDialog'
  $form.ControlBox = $false
  $form.Font = New-Object Drawing.Font('Microsoft YaHei UI', 10)
  $label = New-Object Windows.Forms.Label
  $label.Text = '正在准备图片助手，请稍候…'
  $label.SetBounds(20, 20, 400, 35)
  $bar = New-Object Windows.Forms.ProgressBar
  $bar.Style = 'Marquee'
  $bar.SetBounds(20, 75, 400, 22)
  $form.Controls.AddRange(@($label, $bar))
  $form.Show()
  $form.Refresh()
  [Windows.Forms.Application]::DoEvents()
  return $form
}

function Show-HelperSetupComplete([string]$Message = '图片助手已安装好，可以回去粘贴图片了。') {
  try { Initialize-HelperWindowsForms } catch { return }
  $form = New-Object Windows.Forms.Form
  $form.Text = '安装完成'
  $form.ClientSize = New-Object Drawing.Size(440, 145)
  $form.StartPosition = 'CenterScreen'
  $form.FormBorderStyle = 'FixedDialog'
  $form.MaximizeBox = $false
  $form.MinimizeBox = $false
  $form.ControlBox = $false
  $form.Font = New-Object Drawing.Font('Microsoft YaHei UI', 10)
  $mark = New-Object Windows.Forms.Label
  $mark.Text = '✓'
  $mark.ForeColor = [Drawing.Color]::FromArgb(22, 112, 82)
  $mark.Font = New-Object Drawing.Font('Microsoft YaHei UI', 24, [Drawing.FontStyle]::Bold)
  $mark.SetBounds(20, 32, 52, 52)
  $label = New-Object Windows.Forms.Label
  $label.Text = $Message
  $label.SetBounds(78, 44, 340, 40)
  $form.Controls.AddRange(@($mark, $label))
  try {
    $form.Show()
    $form.Refresh()
    $deadline = [DateTime]::UtcNow.AddSeconds(2.5)
    while ([DateTime]::UtcNow -lt $deadline) {
      [Windows.Forms.Application]::DoEvents()
      Start-Sleep -Milliseconds 50
    }
  } finally { $form.Dispose() }
}

function New-HelperSetupFailureDialog([string]$Action, [string]$Message, [string]$Diagnostics) {
  Initialize-HelperWindowsForms
  $advice = '请重新打开助手的安装或卸载窗口重试。'
  if ($Message -match '正在运行|自动退出|旧版') { $advice = '请重新启动电脑后，再双击安装文件重试。' }
  elseif ($Message -match '设置正由其他操作') { $advice = '请关闭其他图片助手的安装或卸载窗口，再打开一次重试。' }
  elseif ($Message -match '安装包|文件大小') { $advice = '安装文件不完整，请重新下载后重试。' }
  $form = New-Object Windows.Forms.Form
  $form.Text = '尚达 PCM 图片助手' + $Action + '未完成'
  $form.ClientSize = New-Object Drawing.Size(580, 330)
  $form.StartPosition = 'CenterScreen'
  $form.FormBorderStyle = 'FixedDialog'
  $form.MaximizeBox = $false
  $form.MinimizeBox = $false
  $form.AutoScaleMode = 'Dpi'
  $form.Font = New-Object Drawing.Font('Microsoft YaHei UI', 10)

  $hint = New-Object Windows.Forms.Label
  $hint.Text = $advice + "`r`n如需协助，复制详情发给维护人员。"
  $hint.SetBounds(20, 18, 540, 58)
  $details = New-Object Windows.Forms.TextBox
  $details.Name = 'FailureDetails'
  $details.AccessibleName = '失败详情'
  $details.Multiline = $true
  $details.ReadOnly = $true
  $details.ScrollBars = 'Vertical'
  $details.Text = $Diagnostics
  $details.SetBounds(20, 78, 540, 184)
  $copy = New-Object Windows.Forms.Button
  $copy.Name = 'CopyFailureDetails'
  $copy.Text = '复制详情'
  $copy.SetBounds(20, 276, 115, 36)
  $copy.Add_Click({
    param($sender, $eventArgs)
    $content = $sender.Parent.Controls['FailureDetails']
    try {
      [Windows.Forms.Clipboard]::SetText($content.Text)
      $sender.Text = '已复制'
    } catch {
      $content.SelectAll()
      $content.Focus() | Out-Null
      $sender.Text = '请按 Ctrl+C'
    }
  })
  $close = New-Object Windows.Forms.Button
  $close.Text = '关闭'
  $close.SetBounds(450, 276, 110, 36)
  $close.DialogResult = [Windows.Forms.DialogResult]::Cancel
  $form.Controls.AddRange(@($hint, $details, $copy, $close))
  $form.CancelButton = $close
  $form.ActiveControl = $copy
  return $form
}

function Show-HelperSetupFailure([string]$Action, [string]$Message, [string]$Diagnostics = $Message) {
  try { Initialize-HelperWindowsForms } catch { return }
  $form = New-HelperSetupFailureDialog $Action $Message $Diagnostics
  try { $form.ShowDialog() | Out-Null } finally { $form.Dispose() }
  Write-Output 'AIBJ_SETUP_HANDLED'
}
