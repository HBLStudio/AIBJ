# Input is data only. Never evaluate service arguments, scripts or environment values.
function Read-AibjReadinessText([string]$Path, [int]$Limit = 1048576) {
  if ([IO.Path]::GetFileName($Path) -match '^\.env($|\.)') { throw 'Secret content is excluded.' }
  [void](Assert-AibjOrdinaryPath $Path)
  $stream = [IO.File]::Open($Path, 'Open', 'Read', 'Read')
  try {
    if ($stream.Length -gt $Limit) { throw 'Input exceeds inventory limit.' }
    $reader = [IO.StreamReader]::new($stream, [Text.Encoding]::UTF8, $true, 4096, $true)
    try { return $reader.ReadToEnd() } finally { $reader.Dispose() }
  } finally { $stream.Dispose() }
}

function ConvertTo-AibjReadinessPath([string]$Value, $Context, [string]$BasePath = '') {
  if (-not $Value -or $Value.Length -gt 4096 -or $Value -match '[\x00-\x1f"%${}<>|?*]' -or $Value -match '^[a-z]+://') { return $null }
  # Do not borrow the operator's PATH, profile or environment.
  if (-not [IO.Path]::IsPathFullyQualified($Value)) {
    if (-not $BasePath -or $Value -notmatch '[\\/]') { return $null }
    $Value = [IO.Path]::Combine($BasePath, $Value)
  }
  try {
    $full = [IO.Path]::GetFullPath($Value)
    if ($full -notmatch '^[A-Za-z]:\\' -or $full.Substring(2).Contains(':')) { return $null }
    if (Test-AibjPathWithin $full $Context.LogicalRoot) {
      $full = [IO.Path]::GetFullPath([IO.Path]::Combine($Context.PhysicalRoot, [IO.Path]::GetRelativePath($Context.LogicalRoot, $full)))
    }
    return $full
  } catch { return $null }
}

function Split-AibjReadinessArguments([string]$Text) {
  if (-not ('Aibj.ReadinessArgv' -as [type])) {
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
namespace Aibj {
  public static class ReadinessArgv {
    [DllImport("shell32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    public static extern IntPtr CommandLineToArgvW(string commandLine, out int count);
    [DllImport("kernel32.dll")] public static extern IntPtr LocalFree(IntPtr memory);
  }
}
'@
  }
  if ($Text.Length -gt 32768) { return @() }
  $count = 0
  $memory = [Aibj.ReadinessArgv]::CommandLineToArgvW('inventory.exe ' + $Text, [ref]$count)
  if ($memory -eq [IntPtr]::Zero) { return @() }
  try {
    for ($i = 1; $i -lt $count; $i++) {
      [Runtime.InteropServices.Marshal]::PtrToStringUni([Runtime.InteropServices.Marshal]::ReadIntPtr($memory, $i * [IntPtr]::Size))
    }
  } finally { [void][Aibj.ReadinessArgv]::LocalFree($memory) }
}

function Get-AibjReadinessOption([string[]]$Tokens, [string]$Name) {
  $found = @()
  for ($i = 0; $i -lt $Tokens.Count; $i++) {
    if ($Tokens[$i] -ieq $Name) {
      $found += if ($i + 1 -lt $Tokens.Count -and $Tokens[$i+1] -notmatch '^-') { $Tokens[$i+1] } else { $null }
    } elseif ($Tokens[$i].StartsWith($Name + '=', [StringComparison]::OrdinalIgnoreCase) -or
              $Tokens[$i].StartsWith($Name + ':', [StringComparison]::OrdinalIgnoreCase)) {
      $found += $Tokens[$i].Substring($Name.Length + 1)
    }
  }
  return [pscustomobject]@{ Present = $found.Count -gt 0; Value = $(if ($found.Count -eq 1) { $found[0] } else { $null }) }
}

function Read-AibjReadinessXml([string]$Path) {
  $text = Read-AibjReadinessText $Path 262144
  $settings = [Xml.XmlReaderSettings]::new()
  $settings.DtdProcessing = [Xml.DtdProcessing]::Prohibit
  $settings.XmlResolver = $null
  $settings.MaxCharactersInDocument = 262144
  $reader = [Xml.XmlReader]::Create([IO.StringReader]::new($text), $settings)
  try {
    $doc = [Xml.XmlDocument]::new()
    $doc.XmlResolver = $null
    $doc.Load($reader)
    # WinSW has a <name> child: PowerShell's XML adapter shadows .Name.
    if ($doc.get_DocumentElement().get_Name() -ne 'service') { throw 'Unexpected service configuration.' }
    foreach ($name in @('id','executable','arguments','workingdirectory','logpath')) {
      $count=$doc.SelectNodes('/service/' + $name).Count
      if ($count -gt 1 -or ($name -in @('id','executable') -and $count -ne 1)) { throw 'Missing or duplicate service configuration element.' }
    }
    return ,$doc
  } finally { $reader.Dispose() }
}

function Get-AibjReadinessXmlValue($Xml, [string]$Name) {
  if (-not $Xml) { return $null }
  $nodes = $Xml.SelectNodes('/service/' + $Name)
  if ($nodes.Count -ne 1) { return $null }
  return $nodes[0].InnerText
}

function Read-AibjReadinessAst([string]$Path) {
  $text = Read-AibjReadinessText $Path
  $tokens = $null
  $errors = $null
  $ast = [Management.Automation.Language.Parser]::ParseInput($text, [ref]$tokens, [ref]$errors)
  if ($errors.Count) { throw 'Script cannot be statically parsed.' }
  return $ast
}

function Get-AibjReadinessLiteral($Ast, [hashtable]$Variables) {
  if ($null -eq $Ast) { return $null }
  switch ($Ast.GetType().Name) {
    'StringConstantExpressionAst' { return $Ast.Value }
    'ConstantExpressionAst' { return $Ast.Value }
    'VariableExpressionAst' { return $Variables[$Ast.VariablePath.UserPath] }
    'CommandExpressionAst' { return Get-AibjReadinessLiteral $Ast.Expression $Variables }
    'ParenExpressionAst' { return Get-AibjReadinessLiteral $Ast.Pipeline $Variables }
    'StatementBlockAst' {
      if ($Ast.Statements.Count -eq 1) { return Get-AibjReadinessLiteral $Ast.Statements[0] $Variables }
    }
    'PipelineAst' {
      if ($Ast.PipelineElements.Count -eq 1) { return Get-AibjReadinessLiteral $Ast.PipelineElements[0] $Variables }
    }
    'CommandAst' {
      $parts = $Ast.CommandElements
      if ($Ast.InvocationOperator -ne 'Unknown') { return $null }
      if ($parts.Count -eq 1 -and $parts[0].Value -ieq 'Get-Location') { return $Variables['WorkingDirectory'] }
      if ($parts.Count -eq 3 -and $parts[0].Value -ieq 'Join-Path') {
        $parent = Get-AibjReadinessLiteral $parts[1] $Variables
        $child = Get-AibjReadinessLiteral $parts[2] $Variables
        if ($parent -is [string] -and $parent -and $child -is [string]) { return [IO.Path]::Combine($parent, $child) }
      }
    }
  }
  return $null
}

function Get-AibjReadinessAssignment($Ast, [string]$Name, [hashtable]$Variables) {
  if (-not $Ast) { return $null }
  $assignments = @($Ast.FindAll({
    param($node)
    $node -is [Management.Automation.Language.AssignmentStatementAst] -and
      $node.Left -is [Management.Automation.Language.VariableExpressionAst] -and
      $node.Left.VariablePath.UserPath -ieq $Name
  }.GetNewClosure(), $true))
  # Multiple assignments, including a dynamic override, are ambiguous.
  if ($assignments.Count -ne 1 -or $assignments[0].Operator -ne 'Equals') { return $null }
  $container=if ($Ast -is [Management.Automation.Language.ScriptBlockAst]) { $Ast.EndBlock } else { $Ast }
  if ($assignments[0].Parent -ne $container) { return $null }
  return Get-AibjReadinessLiteral $assignments[0].Right $Variables
}

function Get-AibjReadinessParameter($Ast, [string]$Name) {
  if (-not $Ast -or -not $Ast.ParamBlock) { return $null }
  $params = @($Ast.ParamBlock.Parameters | Where-Object { $_.Name.VariablePath.UserPath -ieq $Name })
  if ($params.Count -eq 1) { return Get-AibjReadinessLiteral $params[0].DefaultValue @{} }
  return $null
}

function Get-AibjReadinessDefault($Ast, [string]$Name, [hashtable]$Variables) {
  if (-not $Ast) { return $null }
  $assignments=@($Ast.FindAll({ param($n)
    $n -is [Management.Automation.Language.AssignmentStatementAst] -and
      $n.Left -is [Management.Automation.Language.VariableExpressionAst] -and
      $n.Left.VariablePath.UserPath -ieq $Name
  }.GetNewClosure(), $true))
  $defaults=@($Ast.FindAll({ param($n)
    $n -is [Management.Automation.Language.IfStatementAst]
  }, $true) | Where-Object {
    $_.Parent -eq $Ast.EndBlock -and -not $_.ElseClause -and
      $_.Clauses.Count -eq 1 -and $_.Clauses[0].Item1.Extent.Text -match
      ('^(\[string\]::IsNullOrWhiteSpace\(\$' + $Name + '\)|-not\s+\$' + $Name + ')$')
  })
  if ($defaults.Count -ne 1) { return $null }
  $value=Get-AibjReadinessAssignment $defaults[0].Clauses[0].Item2 $Name $Variables
  if (-not $value) { return $null }
  foreach ($assignment in $assignments) {
    if ($assignment.Extent.StartOffset -ge $defaults[0].Extent.StartOffset -and
        $assignment.Extent.EndOffset -le $defaults[0].Extent.EndOffset) { continue }
    # The actual watcher normalizes an existing path after selecting the default.
    # Any other reassignment invalidates this limited static interpretation.
    if ($assignment.Parent -ne $Ast.EndBlock -or
        $assignment.Right.Extent.Text -notmatch ('^\[IO\.Path\]::GetFullPath\(\$' + $Name + '\)$')) { return $null }
  }
  return $value
}

function Test-AibjReadinessPathBinding($Ast, [string]$Name) {
  if (-not $Ast) { return $false }
  $assignments=@($Ast.FindAll({ param($n)
    $n -is [Management.Automation.Language.AssignmentStatementAst] -and
      $n.Left -is [Management.Automation.Language.VariableExpressionAst] -and
      $n.Left.VariablePath.UserPath -ieq $Name
  }.GetNewClosure(), $true))
  foreach ($assignment in $assignments) {
    if ($assignment.Operator -ne 'Equals') { return $false }
    $guard=$assignment.Parent.Parent
    if ($guard -is [Management.Automation.Language.IfStatementAst] -and
        $guard.Parent -eq $Ast.EndBlock -and $guard.Clauses.Count -eq 1 -and -not $guard.ElseClause -and
        $guard.Clauses[0].Item2 -eq $assignment.Parent -and $guard.Clauses[0].Item1.Extent.Text -match
          ('^(\[string\]::IsNullOrWhiteSpace\(\$' + $Name + '\)|-not\s+\$' + $Name + ')$')) { continue }
    if ($assignment.Parent -ne $Ast.EndBlock) { return $false }
    $expression=$assignment.Right.Extent.Text
    if ($expression -match ('^\[IO\.Path\]::GetFullPath\(\$' + $Name + '\)$')) { continue }
    if ($Name -eq 'ProjectRoot' -and $expression -ieq '(Resolve-Path $ProjectRoot).Path') { continue }
    if ($Name -eq 'NodeExe' -and $expression -ieq '[IO.Path]::GetFullPath($nodeCommand.Source)') {
      $commandAssignments=@($Ast.FindAll({ param($n)
        $n -is [Management.Automation.Language.AssignmentStatementAst] -and
          $n.Left -is [Management.Automation.Language.VariableExpressionAst] -and
          $n.Left.VariablePath.UserPath -ieq 'nodeCommand'
      }, $true))
      if ($commandAssignments.Count -eq 1 -and $commandAssignments[0].Parent -eq $Ast.EndBlock -and
          $commandAssignments[0].Operator -eq 'Equals' -and
          $commandAssignments[0].Extent.EndOffset -lt $assignment.Extent.StartOffset -and
          $commandAssignments[0].Right.Extent.Text -ieq 'Get-Command $NodeExe -ErrorAction Stop') { continue }
    }
    return $false
  }
  return $true
}
