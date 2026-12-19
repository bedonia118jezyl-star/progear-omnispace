[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$projectId = 'progear-clean-reconstruction'
$projectRoot = Join-Path (Join-Path $env:TEMP $projectId) 'supabase'
$containerName = "supabase_db_$projectId"
$apiRoot = 'http://127.0.0.1:55421'
$env:PROGEAR_ENV = 'local'
$env:SUPABASE_PROJECT_REF = 'progear-clean-reconstruction'
$env:PROGEAR_ENV_FILE = ''

# Pin this check to the disposable local project; never accept a URL or key as input.
if (-not (Test-Path -LiteralPath (Join-Path $projectRoot 'config.jsonc'))) {
    throw 'Clean local project configuration is missing.'
}
$configText = Get-Content -Raw -LiteralPath (Join-Path $projectRoot 'config.jsonc')
if ($configText -notmatch '"project_id"\s*:\s*"progear-clean-reconstruction"') {
    throw 'Clean local project_id verification failed.'
}
$labels = ((& docker inspect --format '{{json .Config.Labels}}' $containerName 2>&1 | Out-String) | ConvertFrom-Json)
if ($labels.'com.supabase.cli.project' -cne $projectId -or
    [IO.Path]::GetFullPath($labels.'com.supabase.cli.workdir').TrimEnd('\') -ine (Split-Path -Parent $projectRoot).TrimEnd('\')) {
    throw 'Refusing API checks: Docker project label or workdir does not match the clean local project.'
}
$published = & docker port $containerName '5432/tcp' 2>&1 | Out-String
if ($LASTEXITCODE -ne 0 -or $published -notmatch ':55422\s*(\r?\n|$)') {
    throw 'Refusing API checks: clean local database is not published on port 55422.'
}

# Supabase prints local-only keys in machine output. Keep them in process memory
# and never emit or persist them; all checks are limited to loopback.
$oldErrorPreference = $ErrorActionPreference
$ErrorActionPreference = 'Continue'
$statusLines = @(& npx supabase status --workdir (Split-Path -Parent $projectRoot) -o json 2>&1)
$statusExitCode = $LASTEXITCODE
$ErrorActionPreference = $oldErrorPreference
if ($statusExitCode -ne 0) { throw 'Could not read local Supabase status for the clean reconstruction.' }
$statusText = (($statusLines | ForEach-Object { [string]$_ }) -join "`n")
$statusStart = $statusText.IndexOf('{')
if ($statusStart -lt 0) { throw 'Local Supabase status did not return its JSON object.' }
$statusJson = $statusText.Substring($statusStart).Trim()
$status = $statusJson | ConvertFrom-Json
if (-not $status.ANON_KEY -or -not $status.SERVICE_ROLE_KEY -or -not $status.JWT_SECRET) {
    throw 'Local API keys were not available from the isolated project status.'
}

function Invoke-LocalRequest {
    param(
        [Parameter(Mandatory)][string]$Method,
        [Parameter(Mandatory)][string]$Path,
        [Parameter(Mandatory)][hashtable]$Headers,
        [hashtable]$AdditionalHeaders = @{}
    )
    try {
        $response = Invoke-WebRequest -Method $Method -Uri "$apiRoot$Path" -Headers ($Headers + $AdditionalHeaders) -TimeoutSec 10 -UseBasicParsing
        return [int]$response.StatusCode
    } catch {
        if ($_.Exception.Response -and $_.Exception.Response.StatusCode) {
            return [int]$_.Exception.Response.StatusCode
        }
        throw
    }
}

function ConvertTo-Base64Url {
    param([byte[]]$Bytes)
    return [Convert]::ToBase64String($Bytes).TrimEnd('=').Replace('+','-').Replace('/','_')
}

$hmac = [System.Security.Cryptography.HMACSHA256]::new([Text.Encoding]::UTF8.GetBytes([string]$status.JWT_SECRET))
try {
    $jwtHeader = ConvertTo-Base64Url ([Text.Encoding]::UTF8.GetBytes('{"alg":"HS256","typ":"JWT"}'))
    $claims = @{
        iss = 'supabase'
        aud = 'authenticated'
        role = 'authenticated'
        sub = [Guid]::NewGuid().ToString()
        aal = 'aal1'
        exp = [DateTimeOffset]::UtcNow.AddMinutes(2).ToUnixTimeSeconds()
    } | ConvertTo-Json -Compress
    $jwtPayload = ConvertTo-Base64Url ([Text.Encoding]::UTF8.GetBytes($claims))
    $unsigned = "$jwtHeader.$jwtPayload"
    $jwtSignature = ConvertTo-Base64Url ($hmac.ComputeHash([Text.Encoding]::UTF8.GetBytes($unsigned)))
    $authenticatedToken = "$unsigned.$jwtSignature"
} finally {
    $hmac.Dispose()
}

$anonHeaders = @{ apikey = [string]$status.ANON_KEY; Authorization = "Bearer $($status.ANON_KEY)" }
$authenticatedHeaders = @{ apikey = [string]$status.ANON_KEY; Authorization = "Bearer $authenticatedToken" }
$serviceHeaders = @{ apikey = [string]$status.SERVICE_ROLE_KEY; Authorization = "Bearer $($status.SERVICE_ROLE_KEY)" }

$anonProtected = Invoke-LocalRequest -Method GET -Path '/rest/v1/refund_transactions?select=id&limit=0' -Headers $anonHeaders
$aal1Protected = Invoke-LocalRequest -Method GET -Path '/rest/v1/refund_transactions?select=id&limit=0' -Headers $authenticatedHeaders
$serviceAllowedRead = Invoke-LocalRequest -Method GET -Path '/rest/v1/refund_transactions?select=id&limit=0' -Headers $serviceHeaders
$serviceDeniedRead = Invoke-LocalRequest -Method GET -Path '/rest/v1/courier_damage_claims?select=id&limit=0' -Headers $serviceHeaders
$corsStatus = Invoke-LocalRequest -Method OPTIONS -Path '/rest/v1/refund_transactions' -Headers @{} -AdditionalHeaders @{
    Origin = 'http://127.0.0.1:3004'
    'Access-Control-Request-Method' = 'GET'
    'Access-Control-Request-Headers' = 'apikey, authorization'
}

if ($anonProtected -eq 200 -or $aal1Protected -eq 200 -or $serviceDeniedRead -eq 200 -or $serviceAllowedRead -ne 200 -or $corsStatus -notin @(200,204)) {
    throw "Local API grant/CORS acceptance failed: anon=$anonProtected aal1=$aal1Protected service_read=$serviceAllowedRead service_denied=$serviceDeniedRead cors=$corsStatus"
}

Write-Output "PASS: anon denied protected-table read (HTTP $anonProtected)."
Write-Output "PASS: simulated signed local AAL1 authenticated claim denied protected-table read (HTTP $aal1Protected); this is not a Supabase Auth session."
Write-Output "PASS: service_role can read its approved table (HTTP $serviceAllowedRead) and is denied the unapproved table (HTTP $serviceDeniedRead)."
Write-Output "PASS: local CORS preflight from http://127.0.0.1:3004 completed (HTTP $corsStatus)."
