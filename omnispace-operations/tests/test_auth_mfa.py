import base64
import json
from types import SimpleNamespace

from fastapi.security import HTTPAuthorizationCredentials

import backend.auth as auth


def _jwt(payload):
    encoded = base64.urlsafe_b64encode(json.dumps(payload).encode()).decode().rstrip("=")
    return f"header.{encoded}.signature"


def test_verified_auth_token_assurance_is_preserved_for_permissions(monkeypatch):
    user = SimpleNamespace(id="staff-1")
    monkeypatch.setattr(auth.supabase.auth, "get_user", lambda token: SimpleNamespace(user=user))
    token = _jwt({"sub": "staff-1", "iat": 100, "aal": "aal2"})

    result = auth.get_current_user(
        HTTPAuthorizationCredentials(scheme="Bearer", credentials=token)
    )

    assert result.token_assurance_level == "aal2"
    assert result.token_issued_at == 100


def test_missing_or_unrecognized_assurance_is_not_promoted(monkeypatch):
    user = SimpleNamespace(id="staff-1")
    monkeypatch.setattr(auth.supabase.auth, "get_user", lambda token: SimpleNamespace(user=user))
    token = _jwt({"sub": "staff-1", "iat": 100, "aal": "aal1"})

    result = auth.get_current_user(
        HTTPAuthorizationCredentials(scheme="Bearer", credentials=token)
    )

    assert result.token_assurance_level == "aal1"
