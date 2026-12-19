[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$projectId = 'progear-disposable-rev2-auth-v11'
$repoOps = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$repoRoot = (Resolve-Path (Join-Path $repoOps '..')).Path
$tempRoot = [IO.Path]::GetFullPath((Join-Path $env:TEMP $projectId))
$projectRoot = Join-Path $tempRoot 'supabase'
$container = "supabase_db_$projectId"
$apiPort = 59851
$dbPort = 59852
$rev2Root = Join-Path $repoOps 'supabase\omnispace_sync\v1.3-rev2\sql'

if (Test-Path -LiteralPath $tempRoot) {
    throw 'Disposable project directory already exists. Refusing to overwrite any previous acceptance environment.'
}
foreach ($port in 59850..59859) {
    $listener = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue
    if ($listener) { throw "Required disposable local port $port is already in use; no project was created." }
}
if (docker ps --format '{{.Names}}' | Where-Object { $_ -eq $container }) {
    throw 'Disposable project container already exists; refusing to reuse it.'
}

New-Item -ItemType Directory -Path $projectRoot | Out-Null
New-Item -ItemType Directory -Path (Join-Path $projectRoot 'migrations') | Out-Null
Copy-Item -LiteralPath (Join-Path $repoOps 'supabase\config.jsonc') -Destination (Join-Path $projectRoot 'config.jsonc')
Copy-Item -Path (Join-Path $repoOps 'supabase\migrations\*.sql') -Destination (Join-Path $projectRoot 'migrations')
$config = Get-Content -LiteralPath (Join-Path $projectRoot 'config.jsonc') -Raw
$config = $config -replace '"project_id"\s*:\s*"[^"]+"', '"project_id": "progear-disposable-rev2-auth-v11"'
$config = $config.Replace('5432','5945').Replace('8083','5986').Replace('5945','5985')
$config = [regex]::Replace($config,'"schemas"\s*:\s*\[[^\]]*\]','"schemas": ["public", "omnispace_sync"]',1)
$config = [regex]::Replace($config,'(?s)("edge_runtime"\s*:\s*\{.*?"enabled"\s*:\s*)true','$1false',1)
$config = [regex]::Replace($config,'(?s)("analytics"\s*:\s*\{.*?"enabled"\s*:\s*)true','$1false',1)
$config = [regex]::Replace($config,'(?s)("realtime"\s*:\s*\{.*?"enabled"\s*:\s*)true','$1false',1)
$config = [regex]::Replace($config,'(?s)("studio"\s*:\s*\{.*?"enabled"\s*:\s*)true','$1false',1)
$config = [regex]::Replace($config,'(?s)("storage"\s*:\s*\{.*?"enabled"\s*:\s*)true','$1false',1)
$config = [regex]::Replace($config,'(?s)("auth"\s*:\s*\{.*?"email"\s*:\s*\{.*?"enabled"\s*:\s*)false','$1true',1)
Set-Content -LiteralPath (Join-Path $projectRoot 'config.jsonc') -Value $config -Encoding utf8

# PostgREST is configured to expose omnispace_sync. Create the empty schema
# after Postgres is healthy but before PostgREST's startup health check; the
# reviewed rev2 SQL fills it only after the supported migration replay.
$startCommand = "npx supabase start --workdir `"$tempRoot`" >NUL 2>&1"
$startProcess = Start-Process -FilePath $env:ComSpec -ArgumentList @('/c', $startCommand) -WindowStyle Hidden -PassThru
$schemaBootstrapped = $false
for ($attempt = 0; $attempt -lt 90 -and -not $startProcess.HasExited; $attempt++) {
    $state = & docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' $container 2>$null
    if ($LASTEXITCODE -eq 0 -and $state -eq 'healthy') {
        $bootstrap = "CREATE SCHEMA IF NOT EXISTS omnispace_sync; NOTIFY pgrst, 'reload schema';"
        $bootstrap | & docker exec -i $container psql -X -v ON_ERROR_STOP=1 -U postgres -d postgres | Out-Null
        if ($LASTEXITCODE -ne 0) { throw 'Could not bootstrap the empty local-only sync schema.' }
        $schemaBootstrapped = $true
        break
    }
    Start-Sleep -Seconds 2
}
if (-not $schemaBootstrapped) {
    Stop-Process -Id $startProcess.Id -Force -ErrorAction SilentlyContinue
    throw 'Disposable database did not become available for isolated local startup.'
}
$startProcess | Wait-Process -Timeout 240 -ErrorAction SilentlyContinue
if (-not $startProcess.HasExited) {
    Stop-Process -Id $startProcess.Id -Force -ErrorAction SilentlyContinue
    throw 'Disposable local services did not become healthy within the startup window.'
}
if ($startProcess.ExitCode -ne 0) {
    throw 'Local Supabase could not start. The CLI output was withheld because it may contain local API keys.'
}

$configText = Get-Content -LiteralPath (Join-Path $projectRoot 'config.jsonc') -Raw
if ($configText -notmatch '"project_id"\s*:\s*"progear-disposable-rev2-auth-v11"' -or
    $configText -notmatch '"port"\s*:\s*59851' -or
    $configText -notmatch '"port"\s*:\s*59852' -or
    $configText -notmatch '(?s)"auth"\s*:\s*\{.*?"email"\s*:\s*\{.*?"enabled"\s*:\s*true') {
    throw 'Disposable local project identity or port verification failed.'
}
$labels = ((& docker inspect --format '{{json .Config.Labels}}' $container 2>&1 | Out-String) | ConvertFrom-Json)
if ($labels.'com.supabase.cli.project' -cne $projectId -or
    [IO.Path]::GetFullPath($labels.'com.supabase.cli.workdir').TrimEnd('\') -ine $tempRoot.TrimEnd('\')) {
    throw 'Disposable database container labels do not match the dedicated project directory.'
}
$published = & docker port $container '5432/tcp' 2>&1 | Out-String
if ($LASTEXITCODE -ne 0 -or $published -notmatch ':59852\s*(\r?\n|$)') {
    throw 'Disposable database port is not bound as expected.'
}

$null = & npx supabase migration up --local --workdir $tempRoot 2>&1
if ($LASTEXITCODE -ne 0) {
    throw 'The fresh disposable database migration replay failed. CLI output was withheld.'
}

$files = @(
    '010_progear_change_tracking.sql',
    '020_omnispace_api_adapter.sql',
    '030_omnispace_sync_access.sql'
)
foreach ($file in $files) {
    $sqlPath = Join-Path $rev2Root $file
    if (-not (Test-Path -LiteralPath $sqlPath -PathType Leaf)) { throw "Required local rev2 file is missing: $file" }
    Get-Content -LiteralPath $sqlPath -Raw | & docker exec -i $container psql -X -v ON_ERROR_STOP=1 -U postgres -d postgres
    if ($LASTEXITCODE -ne 0) { throw "Local rev2 replay failed at $file." }
}

Write-Output "PASS: fresh disposable local project created at $tempRoot."
Write-Output "Target: project=$projectId api=127.0.0.1:$apiPort database=127.0.0.1:$dbPort"
Write-Output 'PASS: active migrations and local-only OmniSpace rev2 files were applied; no seed or operational dataset was loaded.'
Write-Output 'Local Supabase status keys were kept out of output.'






