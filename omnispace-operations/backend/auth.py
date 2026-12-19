
import base64
import json

from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials

from backend.supabase_client import supabase

security = HTTPBearer(auto_error=False)


def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(security)
):
    # Reject requests without an access token.
    if credentials is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required",
            headers={"WWW-Authenticate": "Bearer"},
        )

    # Verify the access token through Supabase Auth.
    try:
        response = supabase.auth.get_user(credentials.credentials)
        user = response.user
        # Supabase Auth has validated the signature. Preserve only the signed
        # token's issued-at time so our backend can reject pre-suspension JWTs
        # even after an account has been restored.
        payload = credentials.credentials.split(".")[1]
        payload += "=" * (-len(payload) % 4)
        claims = json.loads(base64.urlsafe_b64decode(payload.encode("ascii")))
        token_issued_at = claims.get("iat")
        if isinstance(token_issued_at, int):
            object.__setattr__(user, "token_issued_at", token_issued_at)
        # The token's assurance claim is used only after Supabase Auth has
        # validated this exact access token above. Never accept it from a
        # request body or an unsigned client field.
        token_assurance_level = claims.get("aal")
        if isinstance(token_assurance_level, str):
            object.__setattr__(user, "token_assurance_level", token_assurance_level)

    except Exception:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired access token",
            headers={"WWW-Authenticate": "Bearer"},
        )

    if user is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired access token",
            headers={"WWW-Authenticate": "Bearer"},
        )

    return user
