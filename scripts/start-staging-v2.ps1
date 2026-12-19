[CmdletBinding()]
param()
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$frontendFile = Join-Path $root '.env.staging-v2.local'
$defaultFrontendFile = Join-Path $root '.env.local'
$backendFile = Join-Path $root 'omnispace-operations\.env.staging-v2'
$expectedRef = 'wdhtqcsfprttjfidvyzq'
$oldRef = 'corcfscscbttapyppyjy'
$frontendOrigin = 'http://127.0.0.1:3004'
$apiOrigin = 'http://127.0.0.1:8000'

function Read-EnvProfile([string]$Path) {
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { throw "Required environment profile is missing: $Path" }
    $result = @{}
    foreach ($line in [System.IO.File]::ReadAllLines($Path)) {
        if ($line -match '^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$') {
            $name = $Matches[1]
            $value = $Matches[2]
            if ($value.Length -ge 2 -and (($value[0] -eq '"' -and $value[$value.Length - 1] -eq '"') -or ($value[0] -eq "'" -and $value[$value.Length - 1] -eq "'"))) { $value = $value.Substring(1, $value.Length - 2) }
            if ($result.ContainsKey($name)) { throw "Duplicate setting in environment profile: $name" }
            $result[$name] = $value
        }
    }
    return $result
}
function Assert-Value($Profile, [string]$Name, [string]$Expected) {
    if (-not $Profile.ContainsKey($Name) -or $Profile[$Name] -cne $Expected) { throw "Environment profile validation failed for $Name." }
}

$frontend = Read-EnvProfile $frontendFile
$defaultFrontend = Read-EnvProfile $defaultFrontendFile
$backend = Read-EnvProfile $backendFile
foreach ($profile in @($frontend, $defaultFrontend)) {
    Assert-Value $profile 'NEXT_PUBLIC_PROGEAR_ENV' 'staging'
    Assert-Value $profile 'NEXT_PUBLIC_SUPABASE_URL' "https://$expectedRef.supabase.co"
    Assert-Value $profile 'NEXT_PUBLIC_API_URL' $apiOrigin
    if ([string]::IsNullOrWhiteSpace($profile['NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY'])) { throw 'Frontend publishable key is missing.' }
}
Assert-Value $backend 'PROGEAR_ENV' 'staging'
Assert-Value $backend 'SUPABASE_PROJECT_REF' $expectedRef
Assert-Value $backend 'SUPABASE_URL' "https://$expectedRef.supabase.co"
Assert-Value $backend 'PROGEAR_ENABLE_PAYMENT_SCHEDULER' 'false'
Assert-Value $backend 'FRONTEND_URL' $frontendOrigin
foreach ($name in @('SUPABASE_SECRET_KEY', 'SUPABASE_PUBLISHABLE_KEY')) { if ([string]::IsNullOrWhiteSpace($backend[$name])) { throw "Backend profile is missing $name." } }

foreach ($relative in @('.env.local', '.env.staging-v2.local', 'omnispace-operations/.env.staging-v2')) {
    & git -C $root check-ignore --quiet -- $relative
    if ($LASTEXITCODE -ne 0) { throw "Required environment file is not Git-ignored: $relative" }
}
foreach ($port in @(3004, 8000)) {
    $listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, $port)
    try { $listener.Start() } catch { throw "Port $port is occupied. Stop the current local preview owner before rebuilding." } finally { if ($listener.Server.IsBound) { $listener.Stop() } }
}

# Set explicit process values: Next.js prefers process.env over .env.local and inlines NEXT_PUBLIC_* at build time.
$env:NEXT_PUBLIC_PROGEAR_ENV = $frontend['NEXT_PUBLIC_PROGEAR_ENV']
$env:NEXT_PUBLIC_SUPABASE_URL = $frontend['NEXT_PUBLIC_SUPABASE_URL']
$env:NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = $frontend['NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY']
$env:NEXT_PUBLIC_API_URL = $frontend['NEXT_PUBLIC_API_URL']
$env:PROGEAR_ENV = 'staging'
$env:PROGEAR_ENV_FILE = $backendFile
$env:PROGEAR_ENABLE_PAYMENT_SCHEDULER = 'false'
$env:NO_PROXY = '127.0.0.1,localhost'
$env:no_proxy = '127.0.0.1,localhost'

$previousBuildIdPath = Join-Path $root '.next\BUILD_ID'
$previousBuildId = if (Test-Path -LiteralPath $previousBuildIdPath) { [System.IO.File]::ReadAllText($previousBuildIdPath).Trim() } else { '' }
Push-Location $root
try { & npm.cmd run build; if ($LASTEXITCODE -ne 0) { throw 'Next.js build failed.' } } finally { Pop-Location }
$buildId = [System.IO.File]::ReadAllText($previousBuildIdPath).Trim()
if ([string]::IsNullOrWhiteSpace($buildId) -or $buildId -eq $previousBuildId) { throw 'The staging-v2 frontend build ID did not change.' }
$staticRoot = Join-Path $root '.next\static'
$targetUrlFound = $false
$oldRefFound = $false
foreach ($file in (Get-ChildItem -LiteralPath $staticRoot -Filter '*.js' -File -Recurse)) {
    $content = [System.IO.File]::ReadAllText($file.FullName)
    if ($content.Contains("https://$expectedRef.supabase.co")) { $targetUrlFound = $true }
    if ($content.Contains($oldRef)) { $oldRefFound = $true }
}
if (-not $targetUrlFound -or $oldRefFound) { throw 'Compiled frontend failed the v2-only endpoint reference check.' }

$backendDir = Join-Path $root 'omnispace-operations'
$python = Join-Path $backendDir '.venv\Scripts\python.exe'
if (-not (Test-Path -LiteralPath $python -PathType Leaf)) { throw 'Backend Python virtual environment is missing.' }
Push-Location $backendDir
try { $backendAttestation = & $python -c "from backend.supabase_client import PROFILE, PROJECT_REF; print(f'{PROFILE}:{PROJECT_REF}')" } finally { Pop-Location }
if ($LASTEXITCODE -ne 0 -or $backendAttestation.Trim() -cne "staging:$expectedRef") { throw 'Backend explicit profile validation failed.' }

$logDir = Join-Path $env:TEMP 'progear-staging-v2'
New-Item -ItemType Directory -Path $logDir -Force | Out-Null
$apiProcess = $null
$webProcess = $null
try {
    $apiProcess = Start-Process -FilePath $python -ArgumentList @('-m','uvicorn','backend.main:app','--host','127.0.0.1','--port','8000','--lifespan','off') -WorkingDirectory $backendDir -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $logDir 'api.stdout.log') -RedirectStandardError (Join-Path $logDir 'api.stderr.log')
    $apiReady = $false
    for ($i = 0; $i -lt 40; $i++) { try { $null = Invoke-RestMethod -Uri "$apiOrigin/health" -TimeoutSec 2; $apiReady = $true; break } catch { Start-Sleep -Milliseconds 500 } }
    if (-not $apiReady -or $apiProcess.HasExited) { throw 'FastAPI did not become healthy.' }

    $webProcess = Start-Process -FilePath 'npm.cmd' -ArgumentList 'run start -- --hostname 127.0.0.1 --port 3004' -WorkingDirectory $root -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $logDir 'web.stdout.log') -RedirectStandardError (Join-Path $logDir 'web.stderr.log')
    $webReady = $false
    for ($i = 0; $i -lt 60; $i++) { try { $null = Invoke-WebRequest -Uri "$frontendOrigin/managerial" -TimeoutSec 2 -UseBasicParsing; $webReady = $true; break } catch { Start-Sleep -Milliseconds 500 } }
    if (-not $webReady) { throw 'Next.js frontend did not become reachable.' }

    $invitation = Invoke-WebRequest -Uri "$frontendOrigin/staff/accept-invitation" -TimeoutSec 10 -UseBasicParsing
    $managerial = Invoke-WebRequest -Uri "$frontendOrigin/managerial" -TimeoutSec 10 -UseBasicParsing
    if ($invitation.StatusCode -ne 200 -or $managerial.StatusCode -ne 200) { throw 'Required frontend routes did not return HTTP 200.' }
    $catalog = Invoke-WebRequest -Uri "$apiOrigin/products/?offset=0&page_size=1" -TimeoutSec 15 -UseBasicParsing
    if ($catalog.StatusCode -ne 200) { throw 'Read-only catalog request failed.' }
    $corsHeaders = @{ Origin = $frontendOrigin; 'Access-Control-Request-Method' = 'GET'; 'Access-Control-Request-Headers' = 'authorization' }
    $cors = Invoke-WebRequest -Uri "$apiOrigin/products/" -Method Options -Headers $corsHeaders -TimeoutSec 10 -UseBasicParsing
    if ($cors.Headers['Access-Control-Allow-Origin'] -cne $frontendOrigin) { throw 'CORS origin verification failed.' }

    Write-Output "target_project=$expectedRef"
    Write-Output 'frontend_profile=staging-v2;backend_profile=staging-v2'
    Write-Output "frontend_build_id=$buildId"
    Write-Output 'frontend_routes=managerial:200,invitation:200'
    Write-Output 'backend_health=200;catalog=200;cors=pass;scheduler=disabled'
    Write-Output "frontend_pid=$($webProcess.Id);backend_pid=$($apiProcess.Id)"
    Write-Output "logs=$logDir"
} catch {
    foreach ($process in @($webProcess, $apiProcess)) { if ($null -ne $process -and -not $process.HasExited) { Stop-Process -Id $process.Id -Force -ErrorAction SilentlyContinue } }
    throw
}
