
import os
from dotenv import load_dotenv
from supabase import create_client, Client

load_dotenv()

SUPABASE_URL = os.getenv("SUPABASE_URL")
SUPABASE_SECRET_KEY = os.getenv("SUPABASE_SECRET_KEY")
SUPABASE_PUBLISHABLE_KEY = os.getenv("SUPABASE_PUBLISHABLE_KEY")

if not SUPABASE_URL:
    raise ValueError("SUPABASE_URL is missing.")

if not SUPABASE_SECRET_KEY:
    raise ValueError("SUPABASE_SECRET_KEY is missing.")

if not SUPABASE_PUBLISHABLE_KEY:
    raise ValueError("SUPABASE_PUBLISHABLE_KEY is missing.")

# Privileged server-side client.
# Bypasses RLS. Use only for trusted administrative operations.
admin_supabase: Client = create_client(
    SUPABASE_URL,
    SUPABASE_SECRET_KEY
)


# Creates a client operating under an authenticated user's identity.
def create_user_client(access_token: str) -> Client:
    client = create_client(
        SUPABASE_URL,
        SUPABASE_PUBLISHABLE_KEY
    )

    # Attach the user's JWT to database requests.
    client.postgrest.auth(access_token)

    return client


# Temporary compatibility alias.
# Existing code using `supabase` still uses the privileged client.
supabase = admin_supabase
