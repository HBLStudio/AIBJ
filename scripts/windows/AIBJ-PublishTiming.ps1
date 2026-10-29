$script:AibjPublishStopwatch = [Diagnostics.Stopwatch]::StartNew()

function Invoke-AibjPublishPhase([string]$Name, [scriptblock]$Action) {
  Write-Host "[publish] $Name started"
  $timer = [Diagnostics.Stopwatch]::StartNew()
  $status = 'failed'
  try {
    & $Action
    $status = 'succeeded'
  } finally {
    Write-Host ("[publish] {0} {1} in {2:n1}s" -f $Name, $status, $timer.Elapsed.TotalSeconds)
  }
}
