"""Supabase clients bound to an explicitly validated environment."""

from supabase import create_client, Client

from backend.environment import require_supabase_configuration


PROFILE, PROJECT_REF, SUPABASE_URL, SUPABASE_SECRET_KEY, SUPABASE_PUBLISHABLE_KEY = (
    require_supabase_configuration()
)

# Privileged server-side client. Creation happens only after the environment
# selector and exact Supabase project target have been validated.
admin_supabase: Client = create_client(SUPABASE_URL, SUPABASE_SECRET_KEY)


def create_user_client(access_token: str) -> Client:
    client = create_client(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY)
    client.postgrest.auth(access_token)
    return client


# Temporary compatibility alias used by existing trusted backend operations.
supabase = admin_supabase
