param(
  [Parameter(Mandatory = $true)]
  [string]$ModelFolder
)

$ErrorActionPreference = 'Stop'

$candidates = @()
$process = Get-Process PBIDesktop -ErrorAction SilentlyContinue | Select-Object -First 1
if ($process -and $process.Path) {
  $candidates += Join-Path (Split-Path $process.Path) 'Microsoft.PowerBI.Tabular.dll'
}
$candidates += 'C:\Program Files\Microsoft Power BI Desktop\bin\Microsoft.PowerBI.Tabular.dll'

if (Get-Command Get-AppxPackage -ErrorAction SilentlyContinue) {
  $package = Get-AppxPackage -Name Microsoft.MicrosoftPowerBIDesktop -ErrorAction SilentlyContinue |
    Sort-Object Version -Descending |
    Select-Object -First 1
  if ($package -and $package.InstallLocation) {
    $candidates += Join-Path $package.InstallLocation 'bin\Microsoft.PowerBI.Tabular.dll'
  }
}

$loaded = $false
$reason = 'Power BI Desktop was not found'
foreach ($candidate in ($candidates | Select-Object -Unique)) {
  if (-not (Test-Path -LiteralPath $candidate -ErrorAction SilentlyContinue)) { continue }
  try {
    Add-Type -Path $candidate
    $loaded = $true
    break
  } catch {
    $reason = 'The local Power BI Desktop Tabular assembly could not be loaded'
  }
}

if (-not $loaded) {
  @{ ok = $false; skipped = $true; reason = $reason } | ConvertTo-Json -Compress
  exit 0
}

try {
  $model = [Microsoft.AnalysisServices.Tabular.TmdlSerializer]::DeserializeModelFromFolder($ModelFolder)
  @{
    ok = $true
    tables = $model.Tables.Count
    relationships = $model.Relationships.Count
  } | ConvertTo-Json -Compress
} catch {
  @{
    ok = $false
    error = $_.Exception.Message
  } | ConvertTo-Json -Compress
}
