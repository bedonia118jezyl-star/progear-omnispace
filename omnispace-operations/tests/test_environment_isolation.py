"""Regression checks proving invalid local configuration fails before client creation."""

import os
import subprocess
import sys
from pathlib import Path


OPS_ROOT = Path(__file__).resolve().parents[1]


def _import_with_environment(overrides: dict[str, str | None]) -> subprocess.CompletedProcess[str]:
    script = r"""
import os
import supabase
def forbidden_client(*_args, **_kwargs):
    raise AssertionError('Supabase client creation must not be reached')
supabase.create_client = forbidden_client
import backend.supabase_client
"""
    env = os.environ.copy()
    for name in ("PROGEAR_ENV", "PROGEAR_ENV_FILE", "SUPABASE_URL", "SUPABASE_SECRET_KEY", "SUPABASE_PUBLISHABLE_KEY", "SUPABASE_PROJECT_REF"):
        env.pop(name, None)
    env.update({name: value for name, value in overrides.items() if value is not None})
    env["PYTHONPATH"] = str(OPS_ROOT)
    return subprocess.run([sys.executable, "-c", script], cwd=OPS_ROOT, env=env, text=True, capture_output=True)


def test_missing_profile_cannot_create_a_supabase_client():
    result = _import_with_environment({
        "SUPABASE_URL": "https://chirlzxkhscwfjhkwqug.supabase.co",
        "SUPABASE_SECRET_KEY": "irrelevant",
        "SUPABASE_PUBLISHABLE_KEY": "irrelevant",
    })
    assert result.returncode != 0
    assert "Set PROGEAR_ENV explicitly" in result.stderr
    assert "client creation must not be reached" not in result.stderr


def test_local_profile_rejects_production_target_before_client_creation():
    result = _import_with_environment({
        "PROGEAR_ENV": "local",
        "SUPABASE_PROJECT_REF": "chirlzxkhscwfjhkwqug",
        "SUPABASE_URL": "https://chirlzxkhscwfjhkwqug.supabase.co",
        "SUPABASE_SECRET_KEY": "irrelevant",
        "SUPABASE_PUBLISHABLE_KEY": "irrelevant",
    })
    assert result.returncode != 0
    assert "does not match the explicitly selected local environment" in result.stderr
    assert "client creation must not be reached" not in result.stderr


def test_new_catalog_object_fails_the_reviewed_manifest_comparison():
    from scripts.check_database_object_access import assert_catalog_match

    baseline = {"project_id": "progear-clean-reconstruction", "relations": [], "routines": []}
    changed = {"project_id": "progear-clean-reconstruction", "relations": [{"schema": "public", "name": "unreviewed"}], "routines": []}
    try:
        assert_catalog_match(baseline, changed)
    except ValueError:
        pass
    else:
        raise AssertionError("New application objects must fail until the reviewed manifest changes.")


def test_rev2_disposable_target_is_bound_to_its_loopback_port(monkeypatch):
    from backend.environment import validate_supabase_target

    monkeypatch.setenv("PROGEAR_ENV", "local")
    monkeypatch.setenv("SUPABASE_PROJECT_REF", "progear-disposable-rev2-auth-v11")
    assert validate_supabase_target("http://127.0.0.1:59851", "local") == "progear-disposable-rev2-auth-v11"


def test_rev2_disposable_target_rejects_wrong_project_reference(monkeypatch):
    from backend.environment import validate_supabase_target

    monkeypatch.setenv("PROGEAR_ENV", "local")
    monkeypatch.setenv("SUPABASE_PROJECT_REF", "chirlzxkhscwfjhkwqug")
    try:
        validate_supabase_target("http://127.0.0.1:59851", "local")
    except RuntimeError as error:
        assert "does not match" in str(error)
    else:
        raise AssertionError("Disposable local URL must reject an incorrect declared project reference.")
