#!/usr/bin/env bash
# Runs the rev2 test suite against a disposable local PostgreSQL 16 server. Never point it at a real database.
# Usage: SCHEMA=<prepared export> STUBS=<supabase_stubs.sql> BASE=<approved_baseline dir> PGHOST=<socket dir> PGPORT=<port> ./run_rev2.sh
set -euo pipefail
D="$(cd "$(dirname "$0")/.." && pwd)"
python3 -I "$D/tests/run_rev2_tests.py" --schema "$SCHEMA" --stubs "$STUBS" \
  --s010 "$D/sql/010_progear_change_tracking.sql" --r010 "$D/sql/010_progear_change_tracking_rollback.sql" \
  --s020 "$D/sql/020_omnispace_api_adapter.sql" --r020 "$D/sql/020_omnispace_api_adapter_rollback.sql" \
  --s030 "$D/sql/030_omnispace_sync_access.sql" --r030 "$D/sql/030_omnispace_sync_access_rollback.sql" \
  --preflight "$D/sql/preflight_checks_rev2.sql" --acceptance "$D/sql/acceptance_checks_rev2.sql" \
  --old010 "$BASE/task2_progear_v1.3/sql/010_progear_change_tracking.sql" --old020 "$BASE/task2_progear_v1.3/sql/020_omnispace_api_adapter.sql" \
  --contract-dir "$BASE/contract_v1.3" --host "$PGHOST" --port "$PGPORT" "$@"
