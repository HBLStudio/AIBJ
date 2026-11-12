function New-HelperInstallDialog([bool]$IsUpdate, $Settings = $null) {
  Add-Type -AssemblyName System.Windows.Forms
  Add-Type -AssemblyName System.Drawing
  $form = New-Object Windows.Forms.Form
  $form.Text = '安装 AIBJ图片助手'
  $form.ClientSize = New-Object Drawing.Size(520, 330)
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
  $startup = New-Object Windows.Forms.CheckBox
  $startup.Name = 'StartAtLogin'
  $startup.Text = '开机后台启动（登录电脑后自动运行）'
  $startup.SetBounds(20, 95, 480, 30)
  $startup.Checked = $true
  $form.Controls.Add($startup)
  $trust = New-Object Windows.Forms.CheckBox
  $trust.Name = 'TrustOfficialSite'
  $trust.Text = '信任正式网站，记住本次选择'
  $trust.SetBounds(20, 133, 480, 30)
  $trust.Checked = $true
  $form.Controls.Add($trust)
  $site = New-Object Windows.Forms.Label
  $site.Text = 'https://mongo.u622068.nyat.app:19092'
  $site.SetBounds(42, 168, 460, 27)
  $form.Controls.Add($site)
  $hint = New-Object Windows.Forms.Label
  $hint.SetBounds(20, 204, 480, 47)
  $hint.Text = '两项均可不选。点击“确认安装”后才生效；取消或关闭窗口不会安装或更改设置。'
  if ($IsUpdate) {
    $form.Text = '更新 AIBJ图片助手'
    if ($null -ne $Settings) {
      $startup.Checked = [bool]$Settings.startAtLogin
      $trust.Checked = $script:HelperOfficialOrigin -in @($Settings.trustedOrigins)
    }
    $startup.Enabled = $false
    $trust.Enabled = $false
    $hint.Text = '本次为更新：保留已有开机启动选择和网站信任。需要调整时请安装后打开助手管理页。'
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
      Startup = $form.Controls['StartAtLogin'].Checked
      Trust = $form.Controls['TrustOfficialSite'].Checked
    }
  } finally { $form.Dispose() }
}

function New-HelperRunningDialog {
  Add-Type -AssemblyName System.Windows.Forms
  Add-Type -AssemblyName System.Drawing
  $form = New-Object Windows.Forms.Form
  $form.Text = '请先退出正在运行的图片助手'
  $form.ClientSize = New-Object Drawing.Size(540, 215)
  $form.StartPosition = 'CenterScreen'
  $form.FormBorderStyle = 'FixedDialog'
  $form.MaximizeBox = $false
  $form.MinimizeBox = $false
  $form.AutoScaleMode = 'Dpi'
  $form.Font = New-Object Drawing.Font('Microsoft YaHei UI', 10)
  $label = New-Object Windows.Forms.Label
  $label.Text = '图片助手正在运行。请打开管理页，点击“退出本次运行”，然后返回此窗口点击“已退出，重试”。已有网站信任和开机启动选择会保留。'
  $label.SetBounds(20, 20, 500, 90)
  $form.Controls.Add($label)
  $open = New-Object Windows.Forms.Button
  $open.Text = '打开管理页'
  $open.SetBounds(20, 145, 140, 38)
  $open.Add_Click({ Start-Process -FilePath 'http://127.0.0.1:8794/' })
  $retry = New-Object Windows.Forms.Button
  $retry.Text = '已退出，重试'
  $retry.SetBounds(220, 145, 155, 38)
  $retry.DialogResult = [Windows.Forms.DialogResult]::Retry
  $cancel = New-Object Windows.Forms.Button
  $cancel.Text = '取消'
  $cancel.SetBounds(390, 145, 130, 38)
  $cancel.DialogResult = [Windows.Forms.DialogResult]::Cancel
  $form.Controls.AddRange(@($open, $retry, $cancel))
  $form.AcceptButton = $retry
  $form.CancelButton = $cancel
  return $form
}

function Wait-HelperStopped($Context, [switch]$NonInteractive) {
  while ($true) {
    try { Assert-HelperStopped $Context; return $true }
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
  $form = New-Object Windows.Forms.Form
  $form.Text = '正在安装 AIBJ图片助手'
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

function Show-HelperSetupFailure([string]$Action, [string]$Message) {
  Add-Type -AssemblyName System.Windows.Forms
  $advice = '请重新打开安装文件重试；如仍失败，请联系维护人员。'
  if ($Message -match '正在运行|主动退出|退出旧版') { $advice = '请打开图片助手管理页，退出本次运行后重试。' }
  elseif ($Message -match '设置正由其他操作') { $advice = '另一个设置或安装操作尚未结束，请稍后重试。' }
  elseif ($Message -match '安装包|文件大小') { $advice = '安装文件不完整，请重新下载后重试。' }
  $log = Join-Path ([IO.Path]::GetTempPath()) ('AIBJ-Image-Setup-' + [guid]::NewGuid().ToString('N') + '.log')
  try { [IO.File]::WriteAllText($log, $Message, [Text.UTF8Encoding]::new($true)) } catch { $log = '' }
  $text = $Action + '未完成。' + "`n`n" + $advice
  if ($log) { $text += "`n`n" + '需要协助时，请将此记录提供给维护人员：' + "`n" + $log }
  [Windows.Forms.MessageBox]::Show($text, 'AIBJ图片助手', 'OK', 'Warning') | Out-Null
  Write-Output 'AIBJ_SETUP_HANDLED'
}
