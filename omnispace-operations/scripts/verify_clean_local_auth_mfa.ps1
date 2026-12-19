[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$projectId = 'progear-clean-reconstruction'
$cleanRoot = Join-Path $env:TEMP $projectId
$projectRoot = Join-Path $cleanRoot 'supabase'
$container = "supabase_db_$projectId"
$api = 'http://127.0.0.1:55421'
$opsRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$python = Join-Path $opsRoot '.venv\Scripts\python.exe'
$emails = @(
    "local-mfa-admin-$([guid]::NewGuid().ToString('N'))@example.invalid",
    "local-mfa-sales-$([guid]::NewGuid().ToString('N'))@example.invalid"
)
$weakEmail = "local-mfa-weak-$([guid]::NewGuid().ToString('N'))@example.invalid"
$userIds = [System.Collections.Generic.List[string]]::new()
$password = 'LocalMfa-' + [guid]::NewGuid().ToString('N')
$status = $null

function Invoke-AuthApi {
    param(
        [Parameter(Mandatory)][string]$Method,
        [Parameter(Mandatory)][string]$Path,
        [Parameter(Mandatory)][string]$ApiKey,
        [Parameter(Mandatory)][string]$Bearer,
        [object]$Body
    )
    $headers = @{ apikey = $ApiKey; Authorization = "Bearer $Bearer" }
    try {
        if ($null -eq $Body) {
            return Invoke-RestMethod -Method $Method -Uri "$api$Path" -Headers $headers -TimeoutSec 15
        }
        return Invoke-RestMethod -Method $Method -Uri "$api$Path" -Headers $headers -ContentType 'application/json' -Body ($Body | ConvertTo-Json -Compress -Depth 8) -TimeoutSec 15
    } catch {
        throw "Local Auth API request failed for $Method $Path. HTTP response details were withheld."
    }
}

function ConvertFrom-LocalJwt {
    param([Parameter(Mandatory)][string]$Token)
    $part = $Token.Split('.')[1].Replace('-', '+').Replace('_', '/')
    $part += '=' * ((4 - ($part.Length % 4)) % 4)
    return [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($part)) | ConvertFrom-Json
}

function Get-TotpCode {
    param([Parameter(Mandatory)][string]$Secret)
    $alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
    $bytes = [System.Collections.Generic.List[byte]]::new()
    $buffer = 0
    $bits = 0
    foreach ($character in $Secret.ToUpperInvariant().ToCharArray()) {
        if ($character -eq '=') { continue }
        $value = $alphabet.IndexOf($character)
        if ($value -lt 0) { throw 'Unexpected TOTP secret encoding.' }
        $buffer = ($buffer -shl 5) -bor $value
        $bits += 5
        if ($bits -ge 8) {
            $bits -= 8
            $bytes.Add([byte](($buffer -shr $bits) -band 255))
            $buffer = $buffer -band ((1 -shl $bits) - 1)
        }
    }
    $counter = [BitConverter]::GetBytes([int64][Math]::Floor([DateTimeOffset]::UtcNow.ToUnixTimeSeconds() / 30))
    [Array]::Reverse($counter)
    $hmac = [Security.Cryptography.HMACSHA1]::new($bytes.ToArray())
    try { $digest = $hmac.ComputeHash($counter) } finally { $hmac.Dispose() }
    $offset = $digest[19] -band 15
    $value = (($digest[$offset] -band 127) -shl 24) -bor (($digest[$offset + 1] -band 255) -shl 16) -bor (($digest[$offset + 2] -band 255) -shl 8) -bor ($digest[$offset + 3] -band 255)
    return ($value % 1000000).ToString('D6')
}

function Invoke-LocalRestRows {
    param([Parameter(Mandatory)][string]$Token)
    $headers = @{ apikey = [string]$status.ANON_KEY; Authorization = "Bearer $Token" }
    return @(Invoke-RestMethod -Method GET -Uri "$api/rest/v1/staff?select=id&order=id.asc" -Headers $headers -TimeoutSec 15)
}

if (-not (Test-Path -LiteralPath (Join-Path $projectRoot 'config.jsonc'))) { throw 'Clean local project is missing.' }
$config = Get-Content -Raw -LiteralPath (Join-Path $projectRoot 'config.jsonc')
if ($config -notmatch '"project_id"\s*:\s*"progear-clean-reconstruction"' -or
    $config -notmatch '"minimum_password_length"\s*:\s*12') {
    throw 'Clean local Auth policy or project identity does not match the expected target.'
}
$labels = ((& docker inspect --format '{{json .Config.Labels}}' $container 2>&1 | Out-String) | ConvertFrom-Json)
if ($labels.'com.supabase.cli.project' -cne $projectId -or
    [IO.Path]::GetFullPath($labels.'com.supabase.cli.workdir').TrimEnd('\') -ine $cleanRoot.TrimEnd('\')) {
    throw 'Refusing Auth checks: local database container project or workdir mismatch.'
}
$published = (& docker port $container '5432/tcp' 2>&1 | Out-String)
if ($LASTEXITCODE -ne 0 -or $published -notmatch ':55422\s*(\r?\n|$)') { throw 'Clean local database is not mapped to the expected host port.' }
$volume = ((& docker volume ls --format '{{.Name}}' 2>&1) | Where-Object { $_ -eq 'supabase_db_progear-clean-reconstruction' } | Select-Object -First 1)
if (-not $volume) { throw 'Clean local project database volume is not present.' }
$priorFixtures = 'SELECT COUNT(*) FROM public.staff WHERE full_name=''Local MFA Fixture'';'
$priorCount = $priorFixtures | & docker exec -i $container psql -X -tA -U postgres -d postgres
if ($LASTEXITCODE -ne 0) { throw 'Could not check whether a prior local Auth fixture was retained.' }
if ([int]($priorCount | Out-String).Trim() -gt 0) {
    throw 'A prior genuine Auth probe left retained local staff rows. Do not rerun this helper on this database; use a fresh isolated local reconstruction.'
}

try {
    $statusLines = @(& npx supabase status --workdir $cleanRoot -o json 2>&1)
    if ($LASTEXITCODE -ne 0) { throw 'Could not inspect the local-only Supabase status.' }
    $statusText = (($statusLines | ForEach-Object { [string]$_ }) -join "`n")
    $jsonStart = $statusText.IndexOf('{')
    if ($jsonStart -lt 0) { throw 'Local Supabase status did not contain JSON.' }
    $status = $statusText.Substring($jsonStart).Trim() | ConvertFrom-Json
    if (-not $status.ANON_KEY -or -not $status.SERVICE_ROLE_KEY) { throw 'Local-only API keys are unavailable.' }

    # Auth must reject passwords below the configured global minimum.
    $weakPassword = 'short-pass'
    $weakStatus = 0
    $weakBody = $null
    try {
        $weakResponse = Invoke-WebRequest -Method POST -Uri "$api/auth/v1/admin/users" -Headers @{ apikey = [string]$status.SERVICE_ROLE_KEY; Authorization = "Bearer $($status.SERVICE_ROLE_KEY)" } -ContentType 'application/json' -Body (@{ email = $weakEmail; password = $weakPassword; email_confirm = $true } | ConvertTo-Json -Compress) -TimeoutSec 15
        $weakStatus = [int]$weakResponse.StatusCode
        $weakBody = $weakResponse.Content | ConvertFrom-Json
    } catch {
        if ($_.Exception.Response -and $_.Exception.Response.StatusCode) { $weakStatus = [int]$_.Exception.Response.StatusCode }
        else { throw 'Could not verify rejection of a short local password.' }
    }
    if ($weakStatus -ge 200 -and $weakStatus -lt 300) {
        if ($weakBody.id) { $userIds.Add([string]$weakBody.id) }
        throw 'Local Auth accepted a password below the configured minimum.'
    }
    if ($weakStatus -notin @(400, 422)) { throw "Unexpected local password-policy response: HTTP $weakStatus." }

    for ($index = 0; $index -lt 2; $index++) {
        $created = Invoke-AuthApi -Method POST -Path '/auth/v1/admin/users' -ApiKey $status.SERVICE_ROLE_KEY -Bearer $status.SERVICE_ROLE_KEY -Body @{ email = $emails[$index]; password = $password; email_confirm = $true }
        $id = [string]$created.id
        if (-not $id) { throw 'Local Auth did not return a user id for the temporary fixture.' }
        $userIds.Add($id)
        $role = if ($index -eq 0) { 'Admin' } else { 'Sales Staff' }
        $insert = "INSERT INTO public.staff(auth_user_id,full_name,email,role,is_active,provisioning_status,access_status,employment_start_date) VALUES (:'auth_id'::uuid,'Local MFA Fixture',:'email','$role',true,'active','active',CURRENT_DATE);"
        $insert | & docker exec -i $container psql -X -v ON_ERROR_STOP=1 -U postgres -d postgres -v "auth_id=$id" -v "email=$($emails[$index])"
        if ($LASTEXITCODE -ne 0) { throw 'Could not add the temporary local staff authorization fixtures.' }
    }

    $session = Invoke-AuthApi -Method POST -Path '/auth/v1/token?grant_type=password' -ApiKey $status.ANON_KEY -Bearer $status.ANON_KEY -Body @{ email = $emails[0]; password = $password }
    $aal1Token = [string]$session.access_token
    if (-not $aal1Token -or (ConvertFrom-LocalJwt $aal1Token).aal -ne 'aal1') { throw 'Local password sign-in did not produce an AAL1 session.' }
    $aal1Rows = Invoke-LocalRestRows -Token $aal1Token
    if ($aal1Rows.Count -ne 1) { throw "Expected an Admin AAL1 session to see only its own staff row; saw $($aal1Rows.Count)." }

    $headers = @{ apikey = [string]$status.ANON_KEY; Authorization = "Bearer $aal1Token" }
    $factor = Invoke-AuthApi -Method POST -Path '/auth/v1/factors' -ApiKey $status.ANON_KEY -Bearer $aal1Token -Body @{ factor_type = 'totp'; friendly_name = 'Local acceptance fixture' }
    $challenge = Invoke-AuthApi -Method POST -Path "/auth/v1/factors/$($factor.id)/challenge" -ApiKey $status.ANON_KEY -Bearer $aal1Token -Body @{}
    $code = Get-TotpCode -Secret ([string]$factor.totp.secret)
    $verified = Invoke-AuthApi -Method POST -Path "/auth/v1/factors/$($factor.id)/verify" -ApiKey $status.ANON_KEY -Bearer $aal1Token -Body @{ challenge_id = $challenge.id; code = $code }
    $aal2Token = [string]$verified.access_token
    if (-not $aal2Token -or (ConvertFrom-LocalJwt $aal2Token).aal -ne 'aal2') { throw 'TOTP verification did not produce an AAL2 session.' }
    $aal2Rows = Invoke-LocalRestRows -Token $aal2Token
    if ($aal2Rows.Count -ne 2) { throw "Expected an Admin AAL2 session to see both staff rows; saw $($aal2Rows.Count)." }

    # Exercise actual GoTrue tokens through FastAPI while avoiding application
    # lifespan startup; the payment expiration scheduler stays disabled.
    $env:SUPABASE_URL = $api
    $env:SUPABASE_SECRET_KEY = [string]$status.SERVICE_ROLE_KEY
    $env:SUPABASE_PUBLISHABLE_KEY = [string]$status.PUBLISHABLE_KEY
    $env:PG_LOCAL_TEST_AAL1 = $aal1Token
    $env:PG_LOCAL_TEST_AAL2 = $aal2Token
    $pythonCode = @'
from fastapi.testclient import TestClient
from backend.main import app
client = TestClient(app)
aal1 = client.get('/staff/', headers={'Authorization': 'Bearer ' + __import__('os').environ['PG_LOCAL_TEST_AAL1']})
aal2 = client.get('/staff/', headers={'Authorization': 'Bearer ' + __import__('os').environ['PG_LOCAL_TEST_AAL2']})
if aal1.status_code != 403:
    raise SystemExit(f'Admin AAL1 backend staff request expected 403, got {aal1.status_code}')
if aal2.status_code != 200 or len(aal2.json()) != 2:
    raise SystemExit(f'Admin AAL2 backend staff request expected 200 with two rows, got {aal2.status_code}')
print('PASS: FastAPI rejected genuine Admin AAL1 token (403) and accepted genuine TOTP-verified AAL2 token (200).')
'@
    Push-Location $opsRoot
    try {
        $pythonOutput = $pythonCode | & $python -
        if ($LASTEXITCODE -ne 0) { throw 'FastAPI did not enforce the actual local Auth MFA session.' }
        $pythonOutput | ForEach-Object { Write-Output $_ }
    } finally { Pop-Location }

    Write-Output 'PASS: local Auth rejected a short password below 12 characters.'
    Write-Output 'PASS: genuine GoTrue password sign-in produced AAL1; TOTP challenge/verification upgraded the session to AAL2.'
    Write-Output 'PASS: authenticated RLS limited Admin AAL1 to own staff row and allowed AAL2 organization-wide staff visibility.'
} finally {
    Remove-Item Env:SUPABASE_URL,Env:SUPABASE_SECRET_KEY,Env:SUPABASE_PUBLISHABLE_KEY,Env:PG_LOCAL_TEST_AAL1,Env:PG_LOCAL_TEST_AAL2 -ErrorAction SilentlyContinue
    foreach ($id in $userIds) {
        try {
            Invoke-RestMethod -Method DELETE -Uri "$api/auth/v1/admin/users/$id" -Headers @{ apikey = [string]$status.SERVICE_ROLE_KEY; Authorization = "Bearer $($status.SERVICE_ROLE_KEY)" } -TimeoutSec 15 | Out-Null
        } catch { Write-Warning 'A temporary local Auth fixture could not be removed through GoTrue; verify local Auth cleanup manually before reusing this database.' }
    }
    if ($status -and $status.SERVICE_ROLE_KEY) {
        $countSql = "SELECT COUNT(*) FROM auth.users WHERE email IN (:'admin_email', :'sales_email', :'weak_email');"
        $remaining = $countSql | & docker exec -i $container psql -X -tA -U postgres -d postgres -v "admin_email=$($emails[0])" -v "sales_email=$($emails[1])" -v "weak_email=$weakEmail"
        if ($LASTEXITCODE -eq 0 -and [int]($remaining | Out-String).Trim() -eq 0) {
            Write-Output 'Local Auth fixtures removed. Staff and customer rows created by the fixtures are retained under the database retention/signup-trigger safeguards.'
        } else {
            Write-Warning 'One or more temporary local Auth fixtures remain; do not continue using the test database until verified.'
        }
    }
}
