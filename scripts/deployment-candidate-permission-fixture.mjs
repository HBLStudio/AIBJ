// The deployment drill exercises the real publish/control-path behavior at the
// ACL boundary. Real DACL validation belongs to the host-permissions tests.
export const candidatePermissionFixture = `
function Invoke-AibjCandidatePermissions {
  param([string]$ProjectRoot, [string]$ReleaseDirectory)
  if (-not (Test-Path -LiteralPath (Join-Path $ReleaseDirectory '.runtime/manifest.json'))) {
    throw 'Candidate ACL gate must run after the runtime seal.'
  }
  if (-not $ReleaseDirectory.EndsWith('.staging')) { throw 'Candidate ACL gate must run before finalization.' }
  if ($env:AIBJ_DRILL_REJECT_CANDIDATE -eq '1') { throw 'injected_candidate_permissions_failure' }
  if ($env:AIBJ_DRILL_STRICT_CANDIDATE -ne '1') { return [pscustomobject]@{ Enabled=$false; ControlDirectory=$null } }
  $control = Join-Path $ReleaseDirectory '.control'
  [void][IO.Directory]::CreateDirectory($control)
  return [pscustomobject]@{ Enabled=$true; ControlDirectory=$control }
}
`
