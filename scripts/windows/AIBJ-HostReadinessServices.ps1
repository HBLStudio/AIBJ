function Get-AibjReadinessService([string]$Name, [string]$Directory, $Context) {
  $key = if ($Name -eq 'AIBJ-Watcher') { 'watcher' } else { 'caddy' }
  $role = if ($key -eq 'watcher') { '守护服务' } else { '网页代理服务' }
  $xmlPath = Join-Path $Directory "$Name.xml"
  $wrapperPath = Join-Path $Directory "$Name.exe"
  $row = [ordered]@{ Name=$Name; XmlStatus='unknown'; InstalledStatus='unknown'; State=$null; CurrentAccount=$null
    TargetAccount="NT SERVICE\$Name"; TargetSid=(Get-AibjServiceSid $Name); InstalledWrapperMatches=$false }
  $xml = $null
  try {
    $xml = Read-AibjReadinessXml $xmlPath
    if ((Get-AibjReadinessXmlValue $xml 'id') -ne $Name) { throw 'Service identifier mismatch.' }
    $row.XmlStatus='known'
  } catch { $xml=$null }
  try {
    $service = Get-CimInstance -ClassName Win32_Service -Filter "Name='$Name'" -ErrorAction Stop
    if ($service) {
      $row.InstalledStatus='observed'
      if ($service.State -in @('Running','Stopped','Start Pending','Stop Pending','Paused')) { $row.State=$service.State }
      if ($service.StartName -is [string] -and $service.StartName -match '^[\w .\\@-]{1,180}$') { $row.CurrentAccount=$service.StartName }
      $wrapper = @(Split-AibjReadinessArguments $service.PathName)
      # The executable is first in the SCM command line, independent of its remaining arguments.
      $actual = if ($wrapper.Count) { ConvertTo-AibjReadinessPath $wrapper[0] $Context } else { $null }
      $expected = ConvertTo-AibjReadinessPath $wrapperPath $Context
      if ($actual -and $expected -and $actual -ieq $expected) {
        [void](Assert-AibjOrdinaryPath $actual)
        $row.InstalledWrapperMatches=$true
      }
    } else { $row.InstalledStatus='missing' }
  } catch { $row.InstalledStatus='unknown' }
  [void](Add-AibjReadinessPath $Context "$key.wrapper" $wrapperPath $role 'ReadAndExecute' '服务包装程序')
  [void](Add-AibjReadinessPath $Context "$key.xml" $xmlPath $role 'Read' '服务配置文件')
  $exe = ConvertTo-AibjReadinessPath (Get-AibjReadinessXmlValue $xml 'executable') $Context
  if ($exe -and [IO.Path]::GetExtension($exe) -ine '.exe') { $exe=$null }
  [void](Add-AibjReadinessPath $Context "$key.executable" $exe $role 'ReadAndExecute' '服务配置中的执行程序')
  [void](Add-AibjReadinessPath $Context "$key.dependencies" $(if ($exe) { Split-Path -Parent $exe }) $role 'ReadAndExecute' '执行程序所在目录及依赖' -Tree)
  $working = ConvertTo-AibjReadinessPath (Get-AibjReadinessXmlValue $xml 'workingdirectory') $Context
  [void](Add-AibjReadinessPath $Context "$key.working" $working $role 'ReadAndExecute' '服务工作目录')
  [void](Add-AibjReadinessPath $Context "$key.logs" (Get-AibjReadinessXmlValue $xml 'logpath') $role 'Modify' '服务包装日志目录')
  return [pscustomobject]@{ Report=[pscustomobject]$row; Xml=$xml; Tokens=@(Split-AibjReadinessArguments (Get-AibjReadinessXmlValue $xml 'arguments')); Working=$working }
}

function Get-AibjReadinessWatcher($Service, $Context) {
  $tokens = $Service.Tokens
  $child = Get-AibjReadinessOption $tokens '--command'
  $childPath = ConvertTo-AibjReadinessPath $child.Value $Context $Service.Working
  [void](Add-AibjReadinessPath $Context 'watcher.childExecutable' $childPath '守护服务' 'ReadAndExecute' '日志包装实际启动的守护程序')
  $managedLog = Get-AibjReadinessOption $tokens '--log-dir'
  $managedLogPath = ConvertTo-AibjReadinessPath $managedLog.Value $Context $Service.Working
  $managedFallback = Get-AibjReadinessOption $tokens '--fallback-dir'
  $managedFallbackPath = ConvertTo-AibjReadinessPath $managedFallback.Value $Context $Service.Working
  [void](Add-AibjReadinessPath $Context 'watcher.managedLogs' $managedLogPath '守护服务' 'Modify' '包装器实际写入的受管日志目录')
  [void](Add-AibjReadinessPath $Context 'watcher.managedFallbackLogs' $managedFallbackPath '守护服务' 'Modify' '包装器主目录失败时使用的有界备用日志目录')
  $fileOption = Get-AibjReadinessOption $tokens '-File'
  $scriptFile = ConvertTo-AibjReadinessPath $fileOption.Value $Context $Service.Working
  $ast = $null
  try { if ($scriptFile) { $ast = Read-AibjReadinessAst $scriptFile } } catch { }
  [void](Add-AibjReadinessPath $Context 'watcher.script' $scriptFile '守护服务' 'ReadAndExecute' '服务启动脚本')
  $rootOption=Get-AibjReadinessOption $tokens '-ProjectRoot'
  $watchRoot=if ($rootOption.Present) { ConvertTo-AibjReadinessPath $rootOption.Value $Context $Service.Working } else { $null }
  if (-not $rootOption.Present -and $ast) {
    $rootParam=@($ast.ParamBlock.Parameters | Where-Object { $_.Name.VariablePath.UserPath -ieq 'ProjectRoot' })
    if ($rootParam.Count -eq 1 -and $rootParam[0].DefaultValue.Extent.Text -match
        '^\(Split-Path -Parent \(Split-Path -Parent \$PSScriptRoot\)\)$') {
      $watchRoot=Split-Path -Parent (Split-Path -Parent (Split-Path -Parent $scriptFile))
    } else { $watchRoot=ConvertTo-AibjReadinessPath (Get-AibjReadinessParameter $ast 'ProjectRoot') $Context }
  }
  if (-not (Test-AibjReadinessPathBinding $ast 'ProjectRoot')) { $watchRoot=$null }
  [void](Add-AibjReadinessPath $Context 'watcher.project' $watchRoot '守护服务' 'ReadAndExecute' '实际启动参数或脚本目录推导的项目根')
  $variables = @{ ProjectRoot=$watchRoot; WorkingDirectory=$Service.Working }
  $resolved = @{}
  foreach ($name in @('NodeExe','CaddyExe','CaddyConfigPath','DatabaseStartScript','StatePath','LogDirectory')) {
    $option = Get-AibjReadinessOption $tokens "-$name"
    $value = $option.Value
    if (-not $option.Present) {
      $value = Get-AibjReadinessParameter $ast $name
      if (-not $value) { $value=Get-AibjReadinessDefault $ast $name $variables }
    }
    if (-not (Test-AibjReadinessPathBinding $ast $name)) { $value=$null }
    $resolved[$name] = ConvertTo-AibjReadinessPath $value $Context $Service.Working
  }
  [void](Add-AibjReadinessPath $Context 'watcher.node' $resolved.NodeExe '守护服务' 'ReadAndExecute' '服务参数或脚本默认校验程序')
  [void](Add-AibjReadinessPath $Context 'watcher.nodeDependencies' $(if ($resolved.NodeExe) { Split-Path -Parent $resolved.NodeExe }) '守护服务' 'ReadAndExecute' '校验程序所在目录' -Tree)
  [void](Add-AibjReadinessPath $Context 'watcher.proxyConfig' $resolved.CaddyConfigPath '守护服务' 'Modify' '恢复时校验与重载的代理配置')
  [void](Add-AibjReadinessPath $Context 'watcher.state' $resolved.StatePath '守护服务' 'Modify' '版本与守护状态位置')
  [void](Add-AibjReadinessPath $Context 'watcher.runtimeLogs' $resolved.LogDirectory '守护服务' 'Modify' '守护运行日志')
  $mutexOption = Get-AibjReadinessOption $tokens '-MutexName'
  $mutexName = if ($mutexOption.Present) { $mutexOption.Value } else { Get-AibjReadinessParameter $ast 'MutexName' }
  if (-not (Test-AibjReadinessPathBinding $ast 'MutexName')) { $mutexName=$null }
  if ($mutexName -notmatch '^(Global|Local)\\[A-Za-z0-9._-]{1,160}$') { $mutexName=$null }
  $databaseWorking=$Service.Working
  if ($ast) {
    $moves=@($ast.FindAll({ param($n)
      $n -is [Management.Automation.Language.CommandAst] -and
        $n.GetCommandName() -in @('Push-Location','Set-Location','cd','chdir','sl')
    }, $true))
    if ($moves.Count) {
      $databaseWorking=if ($moves.Count -eq 1 -and $moves[0].Extent.Text -match '^Push-Location\s+\$ProjectRoot$') { $watchRoot } else { $null }
    }
  } else { $databaseWorking=$null }
  return [pscustomobject]@{ Paths=$resolved; MutexName=$mutexName; DatabaseWorking=$databaseWorking; ProjectRoot=$watchRoot }
}

function Get-AibjReadinessDatabase($Watcher, $Service, $Context) {
  $scriptPath=$Watcher.Paths.DatabaseStartScript
  [void](Add-AibjReadinessPath $Context 'database.script' $scriptPath '守护服务' 'ReadAndExecute' '守护实际选择的数据库启动脚本')
  $ast=$null
  try { if ($scriptPath) { $ast=Read-AibjReadinessAst $scriptPath } } catch { }
  $variables=@{ WorkingDirectory=$Watcher.DatabaseWorking; ProjectRoot=$Watcher.ProjectRoot }
  $program=ConvertTo-AibjReadinessPath (Get-AibjReadinessAssignment $ast 'pgCtl' $variables) $Context
  $data=ConvertTo-AibjReadinessPath (Get-AibjReadinessAssignment $ast 'clusterPath' $variables) $Context
  [void](Add-AibjReadinessPath $Context 'database.program' $program '守护服务及其数据库子进程' 'ReadAndExecute' '数据库启动脚本中的控制程序')
  $bin=if ($program) { Split-Path -Parent $program }
  [void](Add-AibjReadinessPath $Context 'database.server' $(if ($bin) { Join-Path $bin 'postgres.exe' }) '数据库子进程' 'ReadAndExecute' '控制程序同目录服务器；存在不代表完整安装')
  [void](Add-AibjReadinessPath $Context 'database.dependencies' $(if ($bin) { Split-Path -Parent $bin }) '数据库子进程' 'ReadAndExecute' '数据库安装目录，包含运行库与共享资料' -Tree)
  [void](Add-AibjReadinessPath $Context 'database.data' $data '数据库子进程' 'Modify' '启动脚本中的实际数据库目录')
  $port=$null
  $pidEvidence='unknown'
  if ($data) {
    try {
      $lines=(Read-AibjReadinessText (Join-Path $data 'postmaster.pid') 4096) -split '\r?\n'
      $declared=ConvertTo-AibjReadinessPath $lines[1] $Context
      if ($declared -ieq $data -and $lines[3] -match '^\d{1,5}$' -and [int]$lines[3] -in 1..65535) {
        $port=[int]$lines[3]; $pidEvidence='observed'
      }
    } catch { }
  }
  return [pscustomobject]@{ ProcessFilePort=$port; ProcessFileStatus=$pidEvidence
    InstanceIdentity='unknown'; TargetIdentityStart='unknown'
    Evidence='目录来自实际启动脚本；端口仅来自该目录的进程记录文件，未证明进程存活、归属、扩展加载或目标身份可启动。未用系统数据库服务替代本实例。' }
}

function Get-AibjReadinessRelease($Watcher, $Context) {
  $release=$null; $node=$null; $stateStatus='unknown'; $manifestStatus='unknown'
  try {
    if (-not $Watcher.Paths.StatePath) { throw 'State unknown.' }
    $state=Read-AibjReadinessText $Watcher.Paths.StatePath 262144 | ConvertFrom-Json -AsHashtable -ErrorAction Stop
    $release=ConvertTo-AibjReadinessPath $state.releaseDir $Context
    if (-not $release -or -not (Test-AibjPathWithin $release (Join-Path $Context.PhysicalRoot 'releases'))) { throw 'Release outside project.' }
    [void](Assert-AibjOrdinaryPath $release)
    $stateStatus='known'
    $manifest=Read-AibjReadinessText (Join-Path $release '.runtime/manifest.json') 8388608 | ConvertFrom-Json -AsHashtable -ErrorAction Stop
    if ($manifest.schemaVersion -ne 1 -or $manifest.nodePath -isnot [string] -or [IO.Path]::IsPathRooted($manifest.nodePath)) { throw 'Invalid runtime manifest.' }
    $node=ConvertTo-AibjReadinessPath ([IO.Path]::Combine($release, $manifest.nodePath)) $Context
    if (-not $node -or -not (Test-AibjPathWithin $node (Join-Path $release '.runtime')) -or [IO.Path]::GetFileName($node) -ine 'node.exe') { $node=$null; throw 'Invalid sealed runtime path.' }
    $manifestStatus='known'
  } catch { }
  [void](Add-AibjReadinessPath $Context 'release.node' $node '接口及后台任务子进程' 'ReadAndExecute' '活动版本封存清单中的实际执行程序')
  [void](Add-AibjReadinessPath $Context 'release.runtime' $(if ($release) { Join-Path $release '.runtime' }) '接口及后台任务子进程' 'ReadAndExecute' '封存执行程序及运行辅助' -Tree)
  [void](Add-AibjReadinessPath $Context 'release.code' $(if ($release) { Join-Path $release 'dist' }) '接口及后台任务子进程' 'ReadAndExecute' '活动版本接口与后台任务程序' -Tree)
  [void](Add-AibjReadinessPath $Context 'release.dependencies' $(if ($release) { Join-Path $release 'node_modules' }) '接口及后台任务子进程' 'ReadAndExecute' '活动版本独立运行依赖' -Tree)
  $businessData=$null
  try {
    $support=Read-AibjReadinessAst (Join-Path $Watcher.ProjectRoot 'scripts/windows/AIBJ-RecoverSupport.ps1')
    $values=@(foreach ($table in $support.FindAll({ param($n) $n -is [Management.Automation.Language.HashtableAst] }, $true)) {
      foreach ($pair in $table.KeyValuePairs) {
        if ((Get-AibjReadinessLiteral $pair.Item1 @{}) -ceq 'BUSINESS_DATA_DIR') { $pair.Item2 }
      }
    })
    if ($values.Count -eq 1) {
      $businessData=ConvertTo-AibjReadinessPath (Get-AibjReadinessLiteral $values[0] @{ ProjectRoot=$Watcher.ProjectRoot }) $Context
    }
  } catch { }
  [void](Add-AibjReadinessPath $Context 'release.businessData' $businessData '接口及后台任务子进程' 'Modify' '实际恢复辅助中的业务资料目录配置；动态值保持未知')
  return [pscustomobject]@{ StateStatus=$stateStatus; ManifestStatus=$manifestStatus; Integrity='unknown'; TargetIdentityStart='unknown'
    Evidence='仅定位封存执行程序和依赖；未执行校验器、业务入口或子进程。业务目录静态读取实际恢复辅助，未读取运行秘密配置。' }
}
