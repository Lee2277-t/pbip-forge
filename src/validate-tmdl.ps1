param(
  [Parameter(Mandatory = $true)]
  [string]$ModelFolder,
  [string]$LibraryFolder,
  [switch]$IncludeFields
)

$ErrorActionPreference = 'Stop'

$loaded = $false
$validator = 'Power BI TMDL serializer'
if ($LibraryFolder) {
  $validator = 'Microsoft.AnalysisServices TMDL serializer'
  try {
    if ($PSVersionTable.PSVersion -lt [version]'7.2') { throw 'PowerShell 7.2 or later is required' }
    Add-Type -LiteralPath (Join-Path $LibraryFolder 'Microsoft.AnalysisServices.Core.dll')
    Add-Type -LiteralPath (Join-Path $LibraryFolder 'Microsoft.AnalysisServices.Tabular.dll')
    $loaded = $true
  } catch {
    $reason = "Could not load the standalone serializer: $($_.Exception.Message)"
  }
} else {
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

  $reason = 'Power BI Desktop was not found'
  foreach ($candidate in ($candidates | Select-Object -Unique)) {
    if (-not (Test-Path -LiteralPath $candidate -ErrorAction SilentlyContinue)) { continue }
    try {
      Add-Type -LiteralPath $candidate
      $loaded = $true
      break
    } catch {
      $reason = 'The local Power BI Desktop Tabular assembly could not be loaded'
    }
  }
}

if (-not $loaded) {
  @{ ok = $false; skipped = $true; reason = $reason } | ConvertTo-Json -Compress
  exit 0
}

try {
  $model = [Microsoft.AnalysisServices.Tabular.TmdlSerializer]::DeserializeModelFromFolder($ModelFolder)
  $result = @{
    ok = $true
    tables = $model.Tables.Count
    relationships = $model.Relationships.Count
    validator = $validator
    validatorVersion = [Microsoft.AnalysisServices.Tabular.TmdlSerializer].Assembly.GetName().Version.ToString()
  }
  if ($IncludeFields) {
    $result.fields = @(
      foreach ($table in $model.Tables) {
        @{
          name = $table.Name
          columns = @($table.Columns | ForEach-Object { $_.Name })
          measures = @($table.Measures | ForEach-Object { $_.Name })
        }
      }
    )
  }
  $result | ConvertTo-Json -Compress -Depth 5
} catch {
  @{
    ok = $false
    error = $_.Exception.GetBaseException().Message
  } | ConvertTo-Json -Compress
}
