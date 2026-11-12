function New-HelperInstallDialog([bool]$IsUpdate) {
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
  $startup.Text = '开机后台启动（不打开网页或控制台）'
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
    $startup.Enabled = $false
    $trust.Enabled = $false
    $hint.Text = '本次为更新：保留已有开机启动选择和网站信任。需要调整时请安装后打开助手管理页。'
  }
  $form.Controls.Add($hint)
  $accept = New-Object Windows.Forms.Button
  $accept.Text = '确认安装'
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

function Show-HelperInstallDialog([bool]$IsUpdate) {
  $form = New-HelperInstallDialog $IsUpdate
  try {
    $confirmed = $form.ShowDialog() -eq [Windows.Forms.DialogResult]::OK
    return @{
      Confirmed = $confirmed
      Startup = $form.Controls['StartAtLogin'].Checked
      Trust = $form.Controls['TrustOfficialSite'].Checked
    }
  } finally { $form.Dispose() }
}
