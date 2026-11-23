function Get-AibjReadinessMutex {
  param([string]$Name, [string]$ProjectRoot, [string]$PublisherSid, [string]$WatcherSid)
  $report=[ordered]@{ Name=$Name; OpenState='unknown'; WatcherGrant='unknown'; PublisherGrant='unknown'
    Rules=@(); SourcePolicy=@(); CrossIdentityAccess='unknown'
    RequiredRights='Synchronize,Modify,ReadPermissions'; RequiredOrders=@('发布账号先创建，守护随后打开','守护先创建，发布账号随后打开')
    Evidence='仅以读取权限打开已存在对象；不创建、不等待、不释放或修改互斥。静态规则不代替两个身份双顺序实测。' }
  foreach ($file in @('Publish-AIBJ.ps1','Recover-AIBJActiveRelease.ps1','Rollback-AIBJ.ps1','AIBJ-HostMaintenance.ps1','Enter-AIBJMaintenance.ps1','Exit-AIBJMaintenance.ps1')) {
    $status='unknown'
    try {
      $path=Join-Path $ProjectRoot "scripts/windows/$file"
      $ast=Read-AibjReadinessAst $path
      $constructors=@($ast.FindAll({ param($node)
        $node -is [Management.Automation.Language.InvokeMemberExpressionAst] -and
        $node.Static -and $node.Member.Value -ieq 'new' -and
        $node.Expression -is [Management.Automation.Language.TypeExpressionAst] -and
        $node.Expression.TypeName.FullName -in @('Threading.Mutex','System.Threading.Mutex')
      }, $true))
      if (@($constructors | Where-Object { $_.Arguments.Count -lt 4 }).Count) { $status='defaultDacl' }
    } catch { }
    $report.SourcePolicy += [pscustomobject]@{ File=$file; Status=$status }
  }
  if ($Name -notmatch '^(Global|Local)\\[A-Za-z0-9._-]{1,160}$') { $report.Name=$null; return [pscustomobject]$report }
  $handle=$null
  try {
    Add-Type -AssemblyName System.Threading.AccessControl
    $handle=[Threading.MutexAcl]::OpenExisting($Name, [Security.AccessControl.MutexRights]::ReadPermissions)
    $acl=[Threading.ThreadingAclExtensions]::GetAccessControl($handle)
    $rules=@($acl.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier]))
    $report.Rules=@($rules | ForEach-Object {
      [pscustomobject]@{ Sid=$_.IdentityReference.Value; Rights="$($_.MutexRights)"; Type="$($_.AccessControlType)" }
    })
    $report.OpenState='observed'
    foreach ($pair in @(@('WatcherGrant',$WatcherSid),@('PublisherGrant',$PublisherSid))) {
      $allow=0; $deny=0
      foreach ($rule in $rules | Where-Object { $_.IdentityReference.Value -eq $pair[1] }) {
        if ($rule.AccessControlType -eq 'Allow') { $allow=$allow -bor [int]$rule.MutexRights }
        else { $deny=$deny -bor [int]$rule.MutexRights }
      }
      $required=[int][Security.AccessControl.MutexRights]'Synchronize,Modify,ReadPermissions'
      $report[$pair[0]]=if ($deny -band $required) { 'denyObserved' }
        elseif (($allow -band $required) -eq $required) { 'explicitAllowObserved' } else { 'absent' }
    }
  } catch [Threading.WaitHandleCannotBeOpenedException] { $report.OpenState='absent' }
    catch [UnauthorizedAccessException] { $report.OpenState='accessDenied' }
    catch { $report.OpenState='unknown' }
  finally { if ($handle) { $handle.Dispose() } }
  return [pscustomobject]$report
}
