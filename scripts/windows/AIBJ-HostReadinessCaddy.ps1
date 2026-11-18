function Get-AibjReadinessCaddyfileGlobalLines([string]$Text) {
  $lines = $Text -split '\r?\n'
  $firstContent = -1
  for ($index = 0; $index -lt $lines.Count; $index++) {
    $trimmed = $lines[$index].Trim()
    if (-not $trimmed -or $trimmed.StartsWith('#')) { continue }
    $firstContent = $index
    break
  }
  if ($firstContent -lt 0 -or $lines[$firstContent].Trim() -ne '{') { return $null }

  $depth = 0
  $globalLines = [Collections.Generic.List[string]]::new()
  for ($index = $firstContent; $index -lt $lines.Count; $index++) {
    $trimmed = $lines[$index].Trim()
    $opens = ([regex]::Matches($trimmed, '\{')).Count
    $closes = ([regex]::Matches($trimmed, '\}')).Count
    if ($index -eq $firstContent) {
      $depth = 1
      continue
    }
    $nextDepth = $depth + $opens - $closes
    if ($depth -eq 1 -and $nextDepth -gt 0 -and $trimmed -and -not $trimmed.StartsWith('#')) {
      $globalLines.Add($trimmed)
    }
    $depth = $nextDepth
    if ($depth -eq 0) { break }
  }
  if ($depth -ne 0) { return $null }
  return @($globalLines)
}

function Get-AibjReadinessCaddy($Service, $Watcher, $Context) {
  $child = Get-AibjReadinessOption $Service.Tokens '--command'
  $childPath = ConvertTo-AibjReadinessPath $child.Value $Context $Service.Working
  [void](Add-AibjReadinessPath $Context 'caddy.childExecutable' $childPath '网页代理服务' 'ReadAndExecute' '日志包装实际启动的网页代理程序')
  $managedLog = Get-AibjReadinessOption $Service.Tokens '--log-dir'
  $managedLogPath = ConvertTo-AibjReadinessPath $managedLog.Value $Context $Service.Working
  $managedFallback = Get-AibjReadinessOption $Service.Tokens '--fallback-dir'
  $managedFallbackPath = ConvertTo-AibjReadinessPath $managedFallback.Value $Context $Service.Working
  [void](Add-AibjReadinessPath $Context 'caddy.managedLogs' $managedLogPath '网页代理服务' 'Modify' '包装器实际写入的受管日志目录')
  [void](Add-AibjReadinessPath $Context 'caddy.managedFallbackLogs' $managedFallbackPath '网页代理服务' 'Modify' '包装器主目录失败时使用的有界备用日志目录')
  $configOption=Get-AibjReadinessOption $Service.Tokens '--config'
  $config=ConvertTo-AibjReadinessPath $configOption.Value $Context $Service.Working
  $adapter=Get-AibjReadinessOption $Service.Tokens '--adapter'
  $resume=Get-AibjReadinessOption $Service.Tokens '--resume'
  $storage=[ordered]@{ Status='unknown'; Source='未确认实际存储；不按当前用户配置目录推测服务目录。'; Path=$null }
  $control=[ordered]@{ Status='unknown'; Address=$null; Source='配置尚未解析' }
  $configStatus='unknown'
  $environment=@()
  try {
    foreach ($name in @('XDG_DATA_HOME','XDG_CONFIG_HOME','APPDATA','CADDY_ADMIN')) {
      $nodes=$Service.Xml.SelectNodes("/service/env[@name='$name']")
      if ($nodes.Count -eq 1) {
        # Only selected path hints are retained. Never enumerate arbitrary service variables.
        $location=if ($name -ne 'CADDY_ADMIN') { ConvertTo-AibjReadinessPath $nodes[0].GetAttribute('value') $Context } else { $null }
        $environment += [pscustomobject]@{ Name=$name; Location=$location; Status=$(if ($location) { 'declared' } else { 'unknown' }) }
      }
    }
    if (-not $config -or $resume.Present) { throw 'Configuration path unknown or resume semantics unresolved.' }
    $text=Read-AibjReadinessText $config 1048576
    if (-not $adapter.Present -or $adapter.Value -eq 'json') {
      $json=$text | ConvertFrom-Json -AsHashtable -ErrorAction Stop
      if ($json -isnot [Collections.IDictionary]) { throw 'Configuration must be an object.' }
      $configStatus='known'
      if ($json.storage.module -eq 'file_system' -and $json.storage.root -is [string]) {
        $location=ConvertTo-AibjReadinessPath $json.storage.root $Context
        if ($location) { $storage.Status='known'; $storage.Path=$location; $storage.Source='服务实际指定的配置文件中明确的文件存储目录' }
      }
      if ($json.admin.disabled -eq $true) {
        $control.Status='disabled'; $control.Source='配置明确关闭控制入口'
      } elseif ($json.admin.listen -is [string] -and $json.admin.listen -match '^(localhost|127\.0\.0\.1|\[::1\]):\d{1,5}$') {
        $control.Status='declared'; $control.Address=$json.admin.listen; $control.Source='服务实际指定的配置文件'
      } elseif (-not $json.Contains('admin') -or $null -eq $json.admin) {
        $control.Status='default'; $control.Address='localhost:2019'; $control.Source='配置未覆盖默认值；并非当前监听证据'
      }
    } elseif ($adapter.Value -eq 'caddyfile') {
      # Caddyfile adaptation is deliberately not executed. Parse only direct
      # global options that explicitly name the storage and admin endpoints.
      $globalLines = Get-AibjReadinessCaddyfileGlobalLines $text
      if ($null -eq $globalLines) {
        $lines=($text -split '\r?\n' | Where-Object { $_.Trim() -and $_ -notmatch '^\s*#' }) -join "`n"
        if ($lines -notmatch '(^|\n)\s*import\s' -and $lines -notmatch '^\s*\{') {
          $configStatus='observed'
          $control.Status='default'; $control.Address='localhost:2019'; $control.Source='未见全局选项；默认地址提示，未执行配置适配或确认当前监听'
        }
      } else {
        $configStatus='known'
        $storagePattern='^\s*storage\s+file_system\s+(?:"(?<quoted>[^"]+)"|(?<bare>\S+))\s*$'
        $storageMatches=@($globalLines | ForEach-Object { [regex]::Match($_, $storagePattern) } | Where-Object Success)
        if ($storageMatches.Count -eq 1) {
          $storageMatch=$storageMatches[0]
          $storageValue=if ($storageMatch.Groups['quoted'].Success) { $storageMatch.Groups['quoted'].Value } else { $storageMatch.Groups['bare'].Value }
          $location=ConvertTo-AibjReadinessPath $storageValue $Context
          if ($location) {
            $storage.Status='known'
            $storage.Path=$location
            $storage.Source='服务实际指定的 Caddyfile 全局存储目录'
          }
        }
        $adminPattern='^\s*admin\s+(?<address>(?:localhost|127\.0\.0\.1|\[::1\]):\d{1,5})\s*$'
        $adminMatches=@($globalLines | ForEach-Object { [regex]::Match($_, $adminPattern) } | Where-Object Success)
        $adminDisabled=@($globalLines | Where-Object { $_ -match '^\s*admin\s+off\s*$' })
        if ($adminDisabled.Count -eq 1 -and $adminMatches.Count -eq 0) {
          $control.Status='disabled'
          $control.Source='Caddyfile 全局选项明确关闭控制入口'
        } elseif ($adminMatches.Count -eq 1 -and $adminDisabled.Count -eq 0) {
          $control.Status='declared'
          $control.Address=$adminMatches[0].Groups['address'].Value
          $control.Source='服务实际指定的 Caddyfile 全局选项'
        } elseif ($adminMatches.Count -eq 0 -and $adminDisabled.Count -eq 0) {
          $control.Status='default'
          $control.Address='localhost:2019'
          $control.Source='Caddyfile 未覆盖默认地址；并非当前监听证据'
        }
      }
    }
  } catch { }
  [void](Add-AibjReadinessPath $Context 'caddy.config' $config '网页代理服务' 'Read' '服务参数中的实际代理配置')
  [void](Add-AibjReadinessPath $Context 'caddy.storage' $storage.Path '网页代理服务' 'Modify' $storage.Source)
  $matches=if ($config -and $Watcher.Paths.CaddyConfigPath) { $config -ieq $Watcher.Paths.CaddyConfigPath } else { $null }
  return [pscustomobject]@{
    ConfigurationStatus=$configStatus; WatcherConfigurationMatches=$matches; EnvironmentPathHints=$environment
    Storage=[pscustomobject]$storage; ConfiguredControl=[pscustomobject]$control
    ActiveControl=[pscustomobject]@{ Status='unknown'; Reason='未访问控制接口；磁盘配置不能证明当前进程配置。' }
    TargetIdentityReload='unknown'
    Acceptance='维护窗口须以目标服务身份核对实际存储、写入、当前控制配置及重载；本入口不发送控制请求。'
  }
}
