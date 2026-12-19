[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$projectId = 'progear-disposable-rev2-auth-v11'
$projectRoot = 'C:\Users\aidas\AppData\Local\Temp\progear-disposable-rev2-auth-v11'
$container = "supabase_db_$projectId"
$dbPort = 59852
$opsRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$configPath = Join-Path $projectRoot 'supabase\config.jsonc'
$candidatePath = Join-Path $opsRoot 'supabase\optional_migrations\20261216003_largest_remainder_from_reservation_snapshot.sql.txt'
$acceptancePath = Join-Path $opsRoot 'supabase\tests\optional_discount_allocator_local_acceptance.sql'

if (-not (Test-Path -LiteralPath $configPath -PathType Leaf) -or
    -not (Test-Path -LiteralPath $candidatePath -PathType Leaf) -or
    -not (Test-Path -LiteralPath $acceptancePath -PathType Leaf)) {
    throw 'Pinned disposable project configuration or optional acceptance artifact is missing.'
}
$config = Get-Content -Raw -LiteralPath $configPath
if ($config -notmatch '"project_id"\s*:\s*"progear-disposable-rev2-auth-v11"') {
    throw 'Refusing optional allocator test: disposable project ID mismatch.'
}
$labels = ((& docker inspect --format '{{json .Config.Labels}}' $container 2>&1 | Out-String) | ConvertFrom-Json)
if ($labels.'com.supabase.cli.project' -cne $projectId -or
    [IO.Path]::GetFullPath($labels.'com.supabase.cli.workdir').TrimEnd('\') -ine $projectRoot.TrimEnd('\')) {
    throw 'Refusing optional allocator test: Docker project/workdir identity mismatch.'
}
$published = (& docker port $container '5432/tcp' 2>&1 | Out-String)
if ($LASTEXITCODE -ne 0 -or $published -notmatch ":$dbPort\s*(\r?\n|$)") {
    throw 'Refusing optional allocator test: loopback database port mismatch.'
}

$candidate = Get-Content -Raw -LiteralPath $candidatePath
$testSql = Get-Content -Raw -LiteralPath $acceptancePath
if ($candidate -notmatch '(?im)^BEGIN;\s*$' -or $candidate -notmatch '(?im)^COMMIT;\s*$' -or
    $candidate -notmatch 'CANDIDATE ONLY' -or
    $testSql -notmatch '(?im)^BEGIN;\s*$' -or $testSql -notmatch '(?im)^ROLLBACK;\s*$') {
    throw 'Refusing optional allocator replay without the reviewed candidate and rollback-only test markers.'
}
Write-Output 'Verified target: disposable local rev2 project only; hosted environments are not used.'
Write-Output 'Applying the unapproved candidate only to this disposable test database.'
$candidate | & docker exec -i $container psql -X -v ON_ERROR_STOP=1 -U postgres -d postgres
if ($LASTEXITCODE -ne 0) { throw 'Optional candidate failed to install in the isolated test database.' }
Write-Output 'Running reservation, scope, and discount allocation acceptance inside a rollback-only transaction.'
$testSql | & docker exec -i $container psql -X -v ON_ERROR_STOP=1 -U postgres -d postgres
if ($LASTEXITCODE -ne 0) { throw 'Optional discount allocator acceptance failed.' }
Write-Output 'All allocator fixtures rolled back. Candidate remains excluded from the active migration sequence.'
