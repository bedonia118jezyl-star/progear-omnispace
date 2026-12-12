
import os
from getpass import getpass
from dotenv import load_dotenv
from supabase import create_client

load_dotenv()

url = os.getenv("SUPABASE_URL")
key = os.getenv("SUPABASE_PUBLISHABLE_KEY")

client = create_client(url, key)

email = input("Test customer email: ")
password = getpass("Test customer password: ")

try:
    result = client.auth.sign_in_with_password({
        "email": email,
        "password": password
    })

    print("\nLogin successful!")


except Exception as error:
    print("\nLogin failed:")
    print(error)
