param(
  [Parameter(Mandatory)][string]$Server,
  [Parameter(Mandatory)][string]$Database,
  [Parameter(Mandatory)][string]$AdomdAssembly,
  [Parameter(Mandatory)][string[]]$Query
)

$ErrorActionPreference = 'Stop'
$assembly = [Reflection.Assembly]::LoadFrom((Resolve-Path -LiteralPath $AdomdAssembly).Path)
$connectionType = $assembly.GetType('Microsoft.AnalysisServices.AdomdClient.AdomdConnection', $true)
$builder = [System.Data.Common.DbConnectionStringBuilder]::new()
$builder['Data Source'] = $Server
$builder['Initial Catalog'] = $Database
$connection = [Activator]::CreateInstance($connectionType, @($builder.ConnectionString))
$results = @()
try {
  $connection.Open()
  foreach ($file in $Query) {
    $command = $connection.CreateCommand()
    try {
      $command.CommandText = Get-Content -LiteralPath $file -Raw
      $command.CommandTimeout = 90
      $reader = $command.ExecuteReader()
      try {
        $fields = @{}
        for ($i = 0; $i -lt $reader.FieldCount; $i++) {
          $fields[$reader.GetName($i).Trim('[', ']')] = $i
        }
        foreach ($field in 'Metric', 'Actual', 'Expected', 'Pass') {
          if (-not $fields.ContainsKey($field)) { throw "Query needs a $field result column: $file" }
        }
        $checks = @(while ($reader.Read()) {
          @{
            metric = $reader.GetValue($fields.Metric)
            actual = if (-not $reader.IsDBNull($fields.Actual)) { $reader.GetValue($fields.Actual) }
            expected = if (-not $reader.IsDBNull($fields.Expected)) { $reader.GetValue($fields.Expected) }
            ok = $reader.GetValue($fields.Pass) -is [bool] -and $reader.GetBoolean($fields.Pass)
          }
        })
        if (!$checks.Count) { throw "Query returned no metric checks: $file" }
        if ($reader.NextResult()) { throw "Query must return a single result set: $file" }
        $results += @{ query = Split-Path -Leaf $file; checks = $checks }
      } finally {
        $reader.Dispose()
      }
    } finally {
      $command.Dispose()
    }
  }
  $ok = @($results.checks | Where-Object { -not $_.ok }).Count -eq 0
  @{ ok = $ok; queries = $results } | ConvertTo-Json -Depth 7
  if (-not $ok) { exit 1 }
} finally {
  $connection.Dispose()
}
