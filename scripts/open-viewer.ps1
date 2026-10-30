param([switch]$NoBrowser)

$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$url = 'http://127.0.0.1:4317'

function Test-Viewer {
    try {
        $meta = Invoke-RestMethod -Uri "$url/api/meta" -TimeoutSec 3
        return $null -ne $meta.loaded -and $null -ne $meta.total
    }
    catch { return $false }
}

try {
    if (-not (Test-Viewer)) {
        $node = (Get-Command node -ErrorAction Stop).Source
        $data = Join-Path $root 'data'
        if (-not (Test-Path -LiteralPath $data)) { $null = New-Item -ItemType Directory -Path $data }
        $process = Start-Process -FilePath $node -ArgumentList 'server.mjs' -WorkingDirectory $root -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $data 'viewer.out.log') -RedirectStandardError (Join-Path $data 'viewer.err.log')
        $ready = $false
        for ($i = 0; $i -lt 30; $i++) {
            Start-Sleep -Milliseconds 500
            if (Test-Viewer) { $ready = $true; break }
            if ($process.HasExited) { break }
        }
        if (-not $ready) { throw 'Viewer did not start. Check data/viewer.err.log and port 4317.' }
    }
    if (-not $NoBrowser) { Start-Process $url }
}
catch {
    Write-Error $_.Exception.Message
    exit 1
}
