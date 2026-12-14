# Dec 14 ProGear schema snapshot

`progear_latest_schema.sql` is the schema-only export supplied for the Dec 14, 2026 onboarding review. It contains database definitions, policies, grants, functions, and triggers; it does not contain table rows.

SHA-256: `C2450EF068828FA5480CE4DDB50B939F678C347639A9E127E82CA772CA112B90`

The migration history now includes the exported `omnispace_set_updated_at()` trigger function and its seven triggers in `supabase/migrations/20261215001_restore_omnispace_updated_at_triggers.sql`. The migration records the existing live definitions; it has not been applied to production.
