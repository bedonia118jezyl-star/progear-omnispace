"""Isolate every pytest collection/import from inherited workstation credentials."""

import os


os.environ["PROGEAR_ENV"] = "test"
os.environ.pop("PROGEAR_ENV_FILE", None)
os.environ["SUPABASE_PROJECT_REF"] = "progear-clean-reconstruction"
os.environ["SUPABASE_URL"] = "http://127.0.0.1:55421"
os.environ["SUPABASE_SECRET_KEY"] = "local-test-secret-key"
os.environ["SUPABASE_PUBLISHABLE_KEY"] = "local-test-publishable-key"
os.environ.pop("PROGEAR_ENABLE_PAYMENT_SCHEDULER", None)
