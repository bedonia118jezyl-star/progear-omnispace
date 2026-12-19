[CmdletBinding()]
param([switch]$ResumePartial)

$ErrorActionPreference = 'Stop'
$projectId = 'progear-disposable-auth-acceptance-v8'
$projectRoot = 'C:\Users\aidas\AppData\Local\Temp\progear-disposable-auth-acceptance-v8'
$supabaseRoot = Join-Path $projectRoot 'supabase'
$container = "supabase_db_$projectId"
$api = 'http://127.0.0.1:59551'
$opsRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$configPath = Join-Path $supabaseRoot 'config.jsonc'

if (-not (Test-Path -LiteralPath $configPath -PathType Leaf)) { throw 'Disposable project configuration is missing.' }
$configText = Get-Content -LiteralPath $configPath -Raw
if ($configText -notmatch '"project_id"\s*:\s*"progear-disposable-auth-acceptance-v8"') { throw 'Refusing Auth tests: disposable project ID mismatch.' }
$labels = ((& docker inspect --format '{{json .Config.Labels}}' $container 2>&1 | Out-String) | ConvertFrom-Json)
if ($labels.'com.supabase.cli.project' -cne $projectId -or
    [IO.Path]::GetFullPath($labels.'com.supabase.cli.workdir').TrimEnd('\') -ine $projectRoot.TrimEnd('\')) {
    throw 'Refusing Auth tests: Docker labels do not match the disposable project.'
}
$published = & docker port $container '5432/tcp' 2>&1 | Out-String
if ($LASTEXITCODE -ne 0 -or $published -notmatch ':59552\s*(\r?\n|$)') { throw 'Refusing Auth tests: disposable database port mismatch.' }

$statusLines = @(& npx supabase status --workdir $projectRoot -o json 2>&1)
if ($LASTEXITCODE -ne 0) { throw 'Could not read the disposable local Supabase status.' }
$statusText = (($statusLines | ForEach-Object { [string]$_ }) -join "`n")
foreach ($keyName in @('ANON_KEY','SERVICE_ROLE_KEY','PUBLISHABLE_KEY')) {
    if ($statusText -notmatch ('"' + $keyName + '"\s*:\s*"([^"]+)"')) { throw 'Local status JSON is unavailable.' }
    Set-Variable -Name "status_$keyName" -Value $Matches[1]
}
$anon = [string]$status_ANON_KEY
$service = [string]$status_SERVICE_ROLE_KEY
$publishable = [string]$status_PUBLISHABLE_KEY
if (-not $anon -or -not $service -or -not $publishable) { throw 'Disposable local API keys are unavailable.' }

$names = @('PROGEAR_ENV','PROGEAR_ENV_FILE','SUPABASE_PROJECT_REF','SUPABASE_URL','SUPABASE_SECRET_KEY','SUPABASE_PUBLISHABLE_KEY','PG_LOCAL_ANON_KEY','PG_LOCAL_SERVICE_KEY','PG_LOCAL_RESUME_PARTIAL','PROGEAR_ENABLE_PAYMENT_SCHEDULER')
$old = @{}
foreach ($name in $names) { $old[$name] = [Environment]::GetEnvironmentVariable($name,'Process') }
try {
    $env:PROGEAR_ENV = 'local'
    $env:PROGEAR_ENV_FILE = ''
    $env:SUPABASE_PROJECT_REF = $projectId
    $env:SUPABASE_URL = $api
    $env:SUPABASE_SECRET_KEY = $service
    $env:SUPABASE_PUBLISHABLE_KEY = $publishable
    $env:PG_LOCAL_ANON_KEY = $anon
    $env:PG_LOCAL_SERVICE_KEY = $service
    if ($ResumePartial) { $env:PG_LOCAL_RESUME_PARTIAL = '1' }
    else { Remove-Item Env:PG_LOCAL_RESUME_PARTIAL -ErrorAction SilentlyContinue }
    Remove-Item Env:PROGEAR_ENABLE_PAYMENT_SCHEDULER -ErrorAction SilentlyContinue
    Push-Location $opsRoot
    try { & .\.venv\Scripts\python.exe scripts\disposable_auth_acceptance_v8.py; if ($LASTEXITCODE -ne 0) { throw 'Disposable local Auth acceptance failed.' } }
    finally { Pop-Location }
} finally {
    foreach ($name in $names) {
        if ($null -eq $old[$name]) { Remove-Item "Env:$name" -ErrorAction SilentlyContinue }
        else { Set-Item "Env:$name" -Value $old[$name] }
    }
}

