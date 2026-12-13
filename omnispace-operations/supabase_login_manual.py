
import os
from getpass import getpass
from dotenv import load_dotenv
from supabase import create_client

load_dotenv()

url = os.getenv("SUPABASE_URL")
key = os.getenv("SUPABASE_PUBLISHABLE_KEY")

if not url or not key:
    raise ValueError(
        "Missing SUPABASE_URL or SUPABASE_PUBLISHABLE_KEY in .env"
    )

client = create_client(url, key)

email = input("Test account email: ").strip()
password = getpass("Test account password: ")

try:
    result = client.auth.sign_in_with_password({
        "email": email,
        "password": password
    })

    session = result.session
    user = result.user

    if not session or not user:
        raise RuntimeError("Login succeeded but no session was returned.")

    print("\n" + "=" * 60)
    print("LOGIN SUCCESSFUL")
    print("=" * 60)

    print(f"\nEmail: {user.email}")
    print(f"User ID: {user.id}")

    print("\nACCESS TOKEN:")
    print(session.access_token)

    print("\nREFRESH TOKEN:")
    print(session.refresh_token)

    print("\n" + "=" * 60)

except Exception as error:
    print("\nLOGIN FAILED:")
    print(error)
