"""Explicit, fail-closed environment selection for backend processes."""

from __future__ import annotations

import os
from pathlib import Path
from urllib.parse import urlparse

from dotenv import load_dotenv


PROJECTS = {
    "local": {
        "progear-local-reconstruction": {"127.0.0.1", "localhost"},
        "progear-clean-reconstruction": {"127.0.0.1", "localhost"},
        "progear-disposable-acceptance": {"127.0.0.1", "localhost"},
        "progear-disposable-acceptance-v2": {"127.0.0.1", "localhost"},
        "progear-disposable-acceptance-v3": {"127.0.0.1", "localhost"},
        "progear-disposable-acceptance-v4": {"127.0.0.1", "localhost"},
        "progear-disposable-acceptance-v6": {"127.0.0.1", "localhost"},
        "progear-disposable-acceptance-v7": {"127.0.0.1", "localhost"},
        "progear-disposable-rev2-auth-v11": {"127.0.0.1", "localhost"},
    },
    "test": {
        "progear-local-reconstruction": {"127.0.0.1", "localhost"},
        "progear-clean-reconstruction": {"127.0.0.1", "localhost"},
        "progear-disposable-acceptance": {"127.0.0.1", "localhost"},
        "progear-disposable-acceptance-v2": {"127.0.0.1", "localhost"},
        "progear-disposable-acceptance-v3": {"127.0.0.1", "localhost"},
        "progear-disposable-acceptance-v4": {"127.0.0.1", "localhost"},
        "progear-disposable-acceptance-v6": {"127.0.0.1", "localhost"},
        "progear-disposable-acceptance-v7": {"127.0.0.1", "localhost"},
        "progear-disposable-rev2-auth-v11": {"127.0.0.1", "localhost"},
    },
    "staging": {"wdhtqcsfprttjfidvyzq": {"wdhtqcsfprttjfidvyzq.supabase.co"}},
    "production": {"chirlzxkhscwfjhkwqug": {"chirlzxkhscwfjhkwqug.supabase.co"}},
}


def expected_environment() -> str:
    value = os.getenv("PROGEAR_ENV", "").strip().lower()
    if value not in PROJECTS:
        raise RuntimeError("Set PROGEAR_ENV explicitly to local, test, staging, or production.")
    return value


def load_explicit_environment() -> str:
    """Load only the explicitly selected file; never search for a default .env."""
    env_file = os.getenv("PROGEAR_ENV_FILE", "").strip()
    if env_file:
        path = Path(env_file).expanduser().resolve()
        if not path.is_file():
            raise RuntimeError("PROGEAR_ENV_FILE does not point to a readable environment file.")
        load_dotenv(dotenv_path=path, override=True)
    return expected_environment()


def validate_supabase_target(url: str, profile: str | None = None) -> str:
    profile = profile or expected_environment()
    parsed = urlparse(url)
    if parsed.scheme != "https" and not (
        parsed.scheme == "http" and parsed.hostname in {"localhost", "127.0.0.1"}
    ):
        raise RuntimeError("Supabase URL must use HTTPS, except for loopback local projects.")
    if parsed.username or parsed.password or parsed.query or parsed.fragment:
        raise RuntimeError("Supabase URL contains disallowed credentials or parameters.")

    host = (parsed.hostname or "").lower()
    matches = [project for project, hosts in PROJECTS[profile].items() if host in hosts]
    if profile in {"local", "test"}:
        # Port is part of the local project identity and keeps the two local stacks distinct.
        expected_port = {
            "54321": "progear-local-reconstruction",
            "55421": "progear-clean-reconstruction",
            "56421": "progear-disposable-acceptance",
            "57421": "progear-disposable-acceptance-v2",
            "58421": "progear-disposable-acceptance-v3",
            "59421": "progear-disposable-acceptance-v4",
            "59441": "progear-disposable-acceptance-v6",
            "59451": "progear-disposable-acceptance-v7",
            "59851": "progear-disposable-rev2-auth-v11",
        }
        matches = [project for port, project in expected_port.items() if parsed.port == int(port)] if host in {"localhost", "127.0.0.1"} else []
    if len(matches) != 1:
        raise RuntimeError(f"Supabase target does not match the explicitly selected {profile} environment.")
    project = matches[0]
    declared = os.getenv("SUPABASE_PROJECT_REF", "").strip()
    if declared and declared != project:
        raise RuntimeError("SUPABASE_PROJECT_REF does not match the Supabase URL and environment.")
    return project


def require_supabase_configuration() -> tuple[str, str, str, str, str]:
    profile = load_explicit_environment()
    url = os.getenv("SUPABASE_URL", "").strip()
    secret = os.getenv("SUPABASE_SECRET_KEY", "").strip()
    publishable = os.getenv("SUPABASE_PUBLISHABLE_KEY", "").strip()
    if not url or not secret or not publishable:
        raise RuntimeError("SUPABASE_URL, SUPABASE_SECRET_KEY, and SUPABASE_PUBLISHABLE_KEY are required.")
    project = validate_supabase_target(url, profile)
    return profile, project, url, secret, publishable
