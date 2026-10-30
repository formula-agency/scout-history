[CmdletBinding()]
param(
    [string]$EnvPath
)

$ErrorActionPreference = 'Stop'
if ([string]::IsNullOrWhiteSpace($EnvPath)) {
    $EnvPath = Join-Path (Split-Path $PSScriptRoot -Parent) '..\Каталог офферов\scout.env'
}
$resolved = [IO.Path]::GetFullPath($EnvPath)
if (-not (Test-Path -LiteralPath $resolved -PathType Leaf)) {
    throw 'Не найден scout.env рабочего каталога. Передайте -EnvPath или задайте SCOUT_TOKEN в окружении.'
}

$token = $null
foreach ($line in [IO.File]::ReadAllLines($resolved)) {
    if ($line -match '^\s*(?:export\s+)?(?:NEOPIC_TOKEN|SCOUT_TOKEN|SCOUT_API_TOKEN)\s*=\s*(.+?)\s*$') {
        $token = $Matches[1].Trim().Trim('"').Trim("'")
        break
    }
}
if ([string]::IsNullOrWhiteSpace($token)) {
    foreach ($line in [IO.File]::ReadAllLines($resolved)) {
        if ($line.Trim() -and -not $line.TrimStart().StartsWith('#') -and $line -notmatch '=') {
            $token = $line.Trim().Trim('"').Trim("'")
            break
        }
    }
}
if ([string]::IsNullOrWhiteSpace($token)) { throw 'В scout.env не найден токен.' }

$previous = [Environment]::GetEnvironmentVariable('SCOUT_TOKEN', 'Process')
$env:SCOUT_TOKEN = $token
$code = 1
try {
    & node (Join-Path $PSScriptRoot 'fetch-scout.mjs')
    $code = $LASTEXITCODE
}
finally {
    if ($null -eq $previous) { Remove-Item Env:\SCOUT_TOKEN -ErrorAction SilentlyContinue }
    else { $env:SCOUT_TOKEN = $previous }
    $token = $null
}
exit $code
