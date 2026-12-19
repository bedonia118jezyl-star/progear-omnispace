[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$projectId = 'progear-clean-reconstruction'
$projectRoot = 'C:\Users\aidas\AppData\Local\Temp\progear-clean-reconstruction'
$container = "supabase_db_$projectId"
$dbPort = 55422
$sqlPath = Join-Path (Join-Path $PSScriptRoot '..') 'supabase\tests\financial_workflow_local_acceptance.sql'

if (-not (Test-Path -LiteralPath (Join-Path $projectRoot 'supabase\config.jsonc'))) {
    throw 'Verified local clean-reconstruction configuration is missing.'
}
$config = Get-Content -Raw -LiteralPath (Join-Path $projectRoot 'supabase\config.jsonc')
if ($config -notmatch '"project_id"\s*:\s*"progear-clean-reconstruction"') {
    throw 'Refusing financial acceptance: local project ID mismatch.'
}
$labels = ((& docker inspect --format '{{json .Config.Labels}}' $container 2>&1 | Out-String) | ConvertFrom-Json)
if ($labels.'com.supabase.cli.project' -cne $projectId -or
    [IO.Path]::GetFullPath($labels.'com.supabase.cli.workdir').TrimEnd('\') -ine $projectRoot.TrimEnd('\')) {
    throw 'Refusing financial acceptance: Docker project/workdir identity mismatch.'
}
$published = (& docker port $container '5432/tcp' 2>&1 | Out-String)
if ($LASTEXITCODE -ne 0 -or $published -notmatch ":$dbPort\s*(\r?\n|$)") {
    throw 'Refusing financial acceptance: expected local database port is not published.'
}
if (-not (Test-Path -LiteralPath $sqlPath)) { throw 'Rollback-only financial acceptance SQL is missing.' }
$sql = Get-Content -Raw -LiteralPath $sqlPath
if ($sql -notmatch '(?im)^BEGIN;\s*$' -or $sql -notmatch '(?im)^ROLLBACK;\s*$') {
    throw 'Refusing financial acceptance without explicit transaction rollback.'
}
Write-Output 'Verified target: isolated local clean reconstruction, database=postgres, no hosted connection.'
$sql | & docker exec -i -e 'PGPASSWORD=postgres' -e 'PGAPPNAME=progear-financial-acceptance' $container psql -X -v ON_ERROR_STOP=1 -U postgres -d postgres
if ($LASTEXITCODE -ne 0) { throw 'Local financial workflow acceptance failed.' }
Write-Output 'Financial workflow acceptance completed; all test fixtures rolled back.'
