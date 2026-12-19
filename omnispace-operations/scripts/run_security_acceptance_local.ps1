[CmdletBinding()]
param(
    [ValidateSet('progear-local-reconstruction', 'progear-clean-reconstruction')]
    [string]$ProjectId = 'progear-local-reconstruction',
    [switch]$IncludeBehavioral
)

$ErrorActionPreference = 'Stop'
$env:PROGEAR_ENV = 'local'
$env:SUPABASE_PROJECT_REF = $ProjectId
$env:PROGEAR_ENV_FILE = ''
$operationsRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$expectedProjectId = $ProjectId
$projectRoots = @{
    'progear-local-reconstruction' = (Join-Path $operationsRoot 'supabase')
    'progear-clean-reconstruction' = (Join-Path (Join-Path $env:TEMP 'progear-clean-reconstruction') 'supabase')
}
$hostPorts = @{
    'progear-local-reconstruction' = '54322'
    'progear-clean-reconstruction' = '55422'
}
$projectRoot = $projectRoots[$expectedProjectId]
$expectedHostPort = $hostPorts[$expectedProjectId]
$applicationName = 'progear-local-reconstruction-acceptance'
$configPath = Join-Path $projectRoot 'config.jsonc'
$acceptancePath = Join-Path $operationsRoot 'supabase/tests/security_access_acceptance.sql'
$behavioralPath = Join-Path $operationsRoot 'supabase/tests/security_behavior_acceptance.sql'
$migrationPath = Join-Path $projectRoot 'migrations'

if (-not (Test-Path -LiteralPath $configPath) -or -not (Test-Path -LiteralPath $acceptancePath)) {
    throw 'Expected local Supabase configuration or acceptance SQL is missing.'
}

$configText = Get-Content -Raw -LiteralPath $configPath
if ($configText -notmatch '"project_id"\s*:\s*"([^"]+)"') {
    throw 'Unable to verify the project_id in config.jsonc.'
}
if ($Matches[1] -cne $expectedProjectId) {
    throw "Refusing to run: expected project_id $expectedProjectId."
}

$containerName = "supabase_db_$expectedProjectId"
$inspectOutput = & docker inspect --format '{{json .Config.Labels}}' $containerName 2>&1
if ($LASTEXITCODE -ne 0) { throw 'Expected local database container is unavailable.' }
$labels = ($inspectOutput | Out-String | ConvertFrom-Json)
if ($labels.'com.supabase.cli.project' -cne $expectedProjectId) {
    throw 'Refusing to run: Docker project label does not match the expected local project.'
}
if ([IO.Path]::GetFullPath($labels.'com.supabase.cli.workdir').TrimEnd('\') -ine (Split-Path -Parent $projectRoot).TrimEnd('\')) {
    throw 'Refusing to run: local database container belongs to a different project directory.'
}

$publishedPort = (& docker port $containerName '5432/tcp' 2>&1 | Out-String)
if ($LASTEXITCODE -ne 0 -or $publishedPort -notmatch ":$expectedHostPort\s*(\r?\n|$)") {
    throw "Refusing to run: expected local database port $expectedHostPort is not published by the verified container."
}

$identitySql = "SELECT json_build_object('database', current_database(), 'role', current_user, 'port', current_setting('port')::integer, 'application_name', current_setting('application_name'))::text;"
$identityOutput = & docker exec -e "PGAPPNAME=$applicationName" -e 'PGPASSWORD=postgres' $containerName psql -X -h host.docker.internal -p $expectedHostPort -U postgres -d postgres -tA -c $identitySql 2>&1
if ($LASTEXITCODE -ne 0) { throw 'Could not verify identity from the local database connection.' }
$identity = ($identityOutput | Out-String | ConvertFrom-Json)
if ($identity.database -cne 'postgres' -or $identity.role -cne 'postgres' -or
    [int]$identity.port -ne 5432 -or $identity.application_name -cne $applicationName) {
    throw 'Refusing to run: connected database identity does not match the verified local target.'
}

$activeMigrations = @(Get-ChildItem -LiteralPath $migrationPath -File -Filter '*.sql')
if ($activeMigrations.Count -ne 64) {
    throw "Refusing to run: expected 64 active SQL migrations, found $($activeMigrations.Count). Review migration discovery."
}
if ($activeMigrations.Name -notcontains '20261216003_scoped_operational_and_rpc_access.sql' -or
    $activeMigrations.Name -notcontains '20261216004_require_aal2_for_privileged_staff_rls.sql' -or
    $activeMigrations.Name -notcontains '20261216006_revoke_staff_refresh_sessions.sql' -or
    $activeMigrations.Name -notcontains '20261216007_fix_refresh_session_trigger_search_path.sql' -or
    $activeMigrations.Name -notcontains '20261216008_align_sales_channels_with_omnispace.sql' -or
    $activeMigrations.Name -notcontains '20261216009_attribute_inventory_and_purchase_actors.sql' -or
    $activeMigrations.Name -notcontains '20261216010_capture_pos_fifo_cost_allocations.sql' -or
    $activeMigrations.Name -notcontains '20261216011_transfer_fifo_cost_layers.sql' -or
    $activeMigrations.Name -notcontains '20261216012_allow_partial_pos_cost_coverage.sql' -or
    $activeMigrations.Name -notcontains '20261216013_add_purchase_updated_at.sql' -or
    $activeMigrations.Name -notcontains '20261216014_fix_cancellation_reservation_release.sql') {
    throw 'Refusing to run: required corrective migrations 16003/16004 and 16006–16014 are absent from active discovery.'
}
if ($activeMigrations.Name -contains '20261216001_restrict_operational_table_client_access.sql' -or
    $activeMigrations.Name -contains '20261216002_restrict_privileged_function_client_execution.sql') {
    throw 'Refusing to run: superseded draft migrations are still discoverable as active .sql files.'
}

Write-Output "Verified local target: project=$expectedProjectId host=127.0.0.1 port=$expectedHostPort database=postgres role=postgres"
Write-Output 'Running read-only security acceptance SQL.'
$sqlText = Get-Content -Raw -LiteralPath $acceptancePath
$sqlText | & docker exec -i -e "PGAPPNAME=$applicationName" -e 'PGPASSWORD=postgres' $containerName psql -X -h host.docker.internal -p $expectedHostPort -v ON_ERROR_STOP=1 -U postgres -d postgres
if ($LASTEXITCODE -ne 0) { throw 'Security acceptance SQL failed.' }
Write-Output 'Security acceptance SQL completed successfully.'

if ($IncludeBehavioral) {
    if (-not (Test-Path -LiteralPath $behavioralPath)) {
        throw 'Behavioral acceptance SQL is missing.'
    }
    $behavioralSql = Get-Content -Raw -LiteralPath $behavioralPath
    if ($behavioralSql -notmatch '(?im)^BEGIN;\s*$' -or $behavioralSql -notmatch '(?im)^ROLLBACK;\s*$') {
        throw 'Refusing to run behavioral fixtures without an explicit transaction and rollback.'
    }
    Write-Output 'Running transaction-scoped, simulated-claims behavioral security checks.'
    $behavioralSql | & docker exec -i -e "PGAPPNAME=$applicationName" -e 'PGPASSWORD=postgres' $containerName psql -X -h host.docker.internal -p $expectedHostPort -v ON_ERROR_STOP=1 -U postgres -d postgres
    if ($LASTEXITCODE -ne 0) { throw 'Behavioral security acceptance SQL failed.' }
    Write-Output 'Behavioral security acceptance SQL completed successfully; fixtures rolled back.'
}
