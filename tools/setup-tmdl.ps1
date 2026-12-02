#requires -Version 7.2
param(
  [Parameter(Mandatory = $true)]
  [string]$Destination,
  [string]$Package
)

$ErrorActionPreference = 'Stop'
$expectedHash = '21D3A2E4419ADA03672F69FC7BDC986D3C6E050DE2BB8F509F55A28F2BB1CB6B'
$packageUrl = 'https://api.nuget.org/v3-flatcontainer/microsoft.analysisservices/19.118.3/microsoft.analysisservices.19.118.3.nupkg'
$target = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Destination)
if (Test-Path -LiteralPath $target) { throw "Choose a new directory: $target" }
$parent = [IO.Path]::GetDirectoryName($target)
[void][IO.Directory]::CreateDirectory($parent)
$staging = [IO.Directory]::CreateDirectory((Join-Path $parent ('.pbip-tmdl-' + [Guid]::NewGuid().ToString('N'))))

try {
  if ($Package) {
    $archivePath = (Get-Item -LiteralPath $Package).FullName
  } else {
    $archivePath = Join-Path $staging.FullName 'microsoft.analysisservices.nupkg'
    $downloader = Get-Command curl -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($downloader) {
      & $downloader.Source --disable --fail --location --silent --show-error --connect-timeout 10 --max-time 60 --output $archivePath $packageUrl
      if ($LASTEXITCODE -ne 0) { throw 'NuGet download failed. To use an existing package, pass -Package <path>.' }
    } else {
      Invoke-WebRequest -Uri $packageUrl -OutFile $archivePath -TimeoutSec 60
    }
  }
  if ((Get-FileHash -LiteralPath $archivePath -Algorithm SHA256).Hash -ne $expectedHash) {
    throw 'Microsoft.AnalysisServices 19.118.3 package checksum does not match.'
  }

  $library = Join-Path $staging.FullName 'library'
  [void][IO.Directory]::CreateDirectory($library)
  $archive = [IO.Compression.ZipFile]::OpenRead($archivePath)
  try {
    foreach ($entry in $archive.Entries) {
      if ($entry.FullName -cmatch '^lib/net6\.0/Microsoft\.AnalysisServices(?:\.[A-Za-z0-9]+)*\.dll$') {
        [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, (Join-Path $library $entry.Name))
      }
    }
  } finally {
    $archive.Dispose()
  }
  if (-not (Test-Path -LiteralPath (Join-Path $library 'Microsoft.AnalysisServices.Tabular.dll'))) {
    throw 'The package does not contain the standalone Tabular serializer.'
  }

  [IO.Directory]::Move($library, $target)
  $target
} finally {
  $staging.Delete($true)
}
