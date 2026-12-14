param([int]$Listen, [int]$Target, [int]$Delay, [string]$Ready, [string]$Log)
$ErrorActionPreference = 'Stop'
try {
  Add-Type -TypeDefinition (Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot 'slowDoor.cs'))
  [SlowDoor]::Run($Listen, $Target, $Delay, $Ready, $Log)
} catch {
  Add-Content -LiteralPath $Log -Value ("door failed: " + $_.Exception.ToString())
  exit 1
}
