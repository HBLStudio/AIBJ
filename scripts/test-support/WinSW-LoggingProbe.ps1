param(
  [Parameter(Mandatory)][string]$Directory,
  [Parameter(Mandatory)][ValidateSet('Inspect','SizeTime','Size','Wrapper')][string]$Mode
)
$ErrorActionPreference = 'Stop'
$Directory = [IO.Path]::GetFullPath($Directory)
[Reflection.Assembly]::LoadFrom((Join-Path $Directory 'log4net.dll')) | Out-Null
[Reflection.Assembly]::LoadFrom((Join-Path $Directory 'System.Diagnostics.EventLog.dll')) | Out-Null
$core = [Reflection.Assembly]::LoadFrom((Join-Path $Directory 'WinSW.Core.dll'))
if ($Mode -eq 'Inspect') {
  $main = [Reflection.Assembly]::LoadFrom((Join-Path $Directory 'WinSW.dll'))
  @{
    attributes = @($main.GetCustomAttributesData() | ForEach-Object {$_.AttributeType.FullName})
    constructors = @($core.GetType('WinSW.RollingSizeTimeLogAppender').GetConstructors() | ForEach-Object {$_.ToString()})
    log4net = [log4net.LogManager].Assembly.FullName
  } | ConvertTo-Json -Compress
  exit
}
if ($Mode -eq 'Wrapper') {
  Add-Type -ReferencedAssemblies @((Join-Path $Directory 'log4net.dll'),(Join-Path $PSHOME 'ref\System.Collections.dll'),(Join-Path $PSHOME 'ref\netstandard.dll')) -CompilerOptions '/nowarn:1701' -TypeDefinition @'
public sealed class ProbeAppenderErrors : log4net.Core.IErrorHandler {
  public readonly System.Collections.Generic.List<string> Messages = new System.Collections.Generic.List<string>();
  public void Error(string message) { Messages.Add(message); }
  public void Error(string message, System.Exception exception) { Messages.Add(message + ": " + exception.Message); }
  public void Error(string message, System.Exception exception, log4net.Core.ErrorCode code) { Messages.Add(message + ": " + exception.Message); }
}
'@
  $errors = [ProbeAppenderErrors]::new()
  $repository = [log4net.LogManager]::CreateRepository('Synthetic-WinSW-Logging')
  $layout = [log4net.Layout.PatternLayout]::new('%message%newline')
  $layout.ActivateOptions()
  $appender = [log4net.Appender.FileAppender]::new()
  $appender.File = Join-Path $Directory 'Synthetic.wrapper.log'
  $appender.AppendToFile = $true
  $appender.ImmediateFlush = $true
  $appender.LockingModel = [log4net.Appender.FileAppender+MinimalLock]::new()
  $appender.Layout = $layout
  $appender.ErrorHandler = $errors
  $appender.ActivateOptions()
  [log4net.Config.BasicConfigurator]::Configure($repository, $appender) | Out-Null
  $logger = [log4net.LogManager]::GetLogger('Synthetic-WinSW-Logging','Probe')
  Write-Output 'ready'
  while ($null -ne ($command = [Console]::ReadLine())) {
    if ($command -eq 'stop') { break }
    if ($command -notmatch '^write ([0-9]+) ([0-9]+)$') { throw 'Invalid probe command' }
    $start = [int]$Matches[1]; $count = [int]$Matches[2]
    for ($i = $start; $i -lt $start + $count; $i++) {
      $logger.Info(('{0:D6}:中文:{1}' -f $i, ('x' * 500)))
    }
    Write-Output "written $start $count"
  }
  [log4net.LogManager]::ShutdownRepository('Synthetic-WinSW-Logging')
  @{errors=@($errors.Messages.ToArray())} | ConvertTo-Json -Compress
  exit
}
$references = @(
  (Join-Path $Directory 'WinSW.Core.dll'),
  (Join-Path $Directory 'System.Diagnostics.EventLog.dll'),
  (Join-Path $PSHOME 'ref\System.Collections.dll')
)
Add-Type -ReferencedAssemblies $references -CompilerOptions '/nowarn:1701' -TypeDefinition @'
public sealed class ProbeEventLogger : WinSW.IEventLogger {
  public readonly System.Collections.Generic.List<string> Messages = new System.Collections.Generic.List<string>();
  public void LogEvent(string message) { Messages.Add(message); }
  public void LogEvent(string message, System.Diagnostics.EventLogEntryType type) { Messages.Add(message); }
}
'@
$events = [ProbeEventLogger]::new()
$name = 'Synthetic'
if ($Mode -eq 'SizeTime') {
  $handler = [WinSW.RollingSizeTimeLogAppender]::new($Directory,$name,$false,$true,'.out.log','.err.log',1024,'yyyyMMdd',$null,$null,'yyyyMM')
} else {
  $handler = [WinSW.SizeBasedRollingLogAppender]::new($Directory,$name,$false,$true,'.out.log','.err.log',1024,2)
}
$handler.EventLogger = $events
$text = (0..39 | ForEach-Object { '{0:D6}:{1}' -f $_, ('x' * 200) }) -join "`n"
$text += "`n"
$reader = [IO.StreamReader]::new([IO.MemoryStream]::new([Text.Encoding]::UTF8.GetBytes($text)))
$method = $handler.GetType().GetMethod('CopyStreamWithRotation',[Reflection.BindingFlags]'NonPublic,Instance')
$method.Invoke($handler,@($reader,'.out.log')) | Out-Null
@{events=@($events.Messages.ToArray());files=@(Get-ChildItem -LiteralPath $Directory -Filter '*.log' | Select-Object Name,Length)} | ConvertTo-Json -Depth 3 -Compress
