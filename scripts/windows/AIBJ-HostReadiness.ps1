. (Join-Path $PSScriptRoot 'AIBJ-HostPermissions.ps1')
foreach ($module in @('Input','Paths','Services','Caddy','Mutex')) {
  . (Join-Path $PSScriptRoot "AIBJ-HostReadiness$module.ps1")
}

function Get-AibjServiceReadiness {
  [CmdletBinding()]
  param(
    [Parameter(Mandatory)][string]$ProjectRoot,
    [string]$ServiceDirectory = 'C:\ProgramData\AIBJ\services',
    [string]$PublisherSid = ([Security.Principal.WindowsIdentity]::GetCurrent().User.Value),
    [ValidateRange(1,10000)][int]$MaxAclEntries = 200
  )
  $context=@{
    LogicalRoot=[IO.Path]::GetFullPath($ProjectRoot); PhysicalRoot=$null
    PublisherSid=$PublisherSid; WatcherSid=(Get-AibjServiceSid 'AIBJ-Watcher'); CaddySid=(Get-AibjServiceSid 'AIBJ-Caddy')
    Policy=$null; Paths=[Collections.Generic.List[object]]::new(); MaxAclEntries=$MaxAclEntries
  }
  $checks=[Collections.Generic.List[object]]::new()
  $boundary='unknown'
  try {
    $context.PhysicalRoot=Get-AibjPhysicalRoot $ProjectRoot
    try { Assert-AibjProjectBoundary $context.PhysicalRoot $PublisherSid; $boundary='pass' } catch { $boundary='fail' }
  } catch {
    return [pscustomobject]@{
      SchemaVersion=1; Mode='ReadOnly'; Ready=$false; ApplyEnabled=$false; Services=@(); Paths=@()
      Checks=@([pscustomobject]@{ Code='project.physicalRoot'; Status='unknown'; Detail='项目物理根无法安全解析；未继续盘点。' })
    }
  }
  $checks.Add([pscustomobject]@{ Code='project.boundary'; Status=$boundary; Detail='物理根和上级目录的可信所有者与写权限检查；别名根不能代替物理根。' })
  $policy=Read-AibjReadinessPolicy $context
  $checks.Add([pscustomobject]@{ Code='policy.enabled'; Status=$(if ($policy.Status -eq 'known' -and $policy.Enabled) { 'pass' } elseif ($policy.Status -eq 'fail') { 'fail' } else { 'unknown' }); Detail=$policy.Reason })
  $directory=ConvertTo-AibjReadinessPath $ServiceDirectory $context
  if (-not $directory) { $directory=Join-Path $context.PhysicalRoot '__unresolved_service_directory__' }
  $watchService=Get-AibjReadinessService 'AIBJ-Watcher' $directory $context
  $caddyService=Get-AibjReadinessService 'AIBJ-Caddy' $directory $context
  $services=@($watchService.Report,$caddyService.Report)
  $checks.Add([pscustomobject]@{ Code='services.installation'; Status=$(if (@($services | Where-Object { -not $_.InstalledWrapperMatches }).Count) { 'fail' } else { 'pass' }); Detail='仅核对已安装服务的包装路径；未更改身份或状态。' })
  $checks.Add([pscustomobject]@{ Code='services.configuration'; Status=$(if (@($services | Where-Object XmlStatus -ne 'known').Count) { 'unknown' } else { 'pass' }); Detail='服务配置安全解析与标识匹配。' })
  $watcher=Get-AibjReadinessWatcher $watchService $context
  $database=Get-AibjReadinessDatabase $watcher $watchService $context
  $release=Get-AibjReadinessRelease $watcher $context
  $caddy=Get-AibjReadinessCaddy $caddyService $watcher $context
  $mutex=Get-AibjReadinessMutex -Name $watcher.MutexName -ProjectRoot $context.PhysicalRoot -PublisherSid $PublisherSid -WatcherSid $context.WatcherSid
  $checks.Add([pscustomobject]@{ Code='paths.location'; Status=$(if (@($context.Paths | Where-Object Status -eq 'missing').Count) { 'fail' } elseif (@($context.Paths | Where-Object Status -ne 'known').Count) { 'unknown' } else { 'pass' }); Detail='程序、依赖与资料路径逐项定位；缺失或不安全路径保留未知。' })
  $checks.Add([pscustomobject]@{ Code='paths.aclInventory'; Status=$(if (@($context.Paths | Where-Object { -not $_.Acl -or $_.Acl.Status -ne 'observed' }).Count) { 'unknown' } else { 'pass' }); Detail='有界静态扫描；遇链接、读取拒绝或达到上限时不得称完整。' })
  $checks.Add([pscustomobject]@{ Code='paths.policyCoverage'; Status=$(if (@($context.Paths | Where-Object { $_.Policy.Status -eq 'uncovered' }).Count) { 'fail' } elseif (@($context.Paths | Where-Object { $_.Policy.Status -ne 'declared' }).Count) { 'unknown' } else { 'pass' }); Detail='策略声明覆盖与实际路径对照；不等于完整权限验收。' })
  $checks.Add([pscustomobject]@{ Code='mutex.sharedPolicy'; Status=$(if (@($mutex.SourcePolicy | Where-Object Status -eq 'defaultDacl').Count -or $mutex.WatcherGrant -eq 'absent' -or $mutex.PublisherGrant -eq 'absent') { 'fail' } else { 'unknown' }); Detail='默认互斥权限未定义跨身份共享准入；须维护窗口验证两种创建顺序。' })
  $checks.Add([pscustomobject]@{ Code='caddy.storage'; Status=$(if ($caddy.Storage.Status -eq 'known') { 'pass' } else { 'unknown' }); Detail='仅接受明确配置的实际存储位置，不猜当前用户或服务配置目录。' })
  $checks.Add([pscustomobject]@{ Code='caddy.runtimeControl'; Status='unknown'; Detail='当前代理控制配置及目标身份重载未实测；本入口不发送控制请求。' })
  $checks.Add([pscustomobject]@{ Code='identities.execution'; Status='unknown'; Detail='目标身份的程序、依赖、数据库启动、数据写入均未实测；当前用户访问不作通过证据。' })
  $checks.Add([pscustomobject]@{ Code='maintenance.acceptance'; Status='unknown'; Detail='独立低权限真实启动、数据库归属、互斥双顺序和恢复验收须在维护窗口完成。' })
  return [pscustomobject]@{
    SchemaVersion=1; Mode='ReadOnly'; ObservedAtUtc=[DateTime]::UtcNow.ToString('o')
    Ready=(@($checks | Where-Object Status -ne 'pass').Count -eq 0); ApplyEnabled=$false
    LogicalRoot=$context.LogicalRoot; PhysicalRoot=$context.PhysicalRoot
    PublisherCandidateSid=$PublisherSid; PublisherIdentitySource='调用参数；缺省为当前盘点账号，仅是候选身份'
    Policy=$policy; Services=$services; Paths=@($context.Paths); Database=$database; Release=$release; Caddy=$caddy; Mutex=$mutex
    MaintenanceAcceptance=[pscustomobject]@{ Status='unknown'; Required='维护窗口独立身份验收；本报告不授予迁移许可。' }
    Checks=@($checks); Scope='独立只读准备盘点；不改变原迁移入口的禁用门禁。未启动程序、服务或预览，未读取秘密内容。'
  }
}
